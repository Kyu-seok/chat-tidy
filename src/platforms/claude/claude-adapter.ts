import {
  AdapterFailure,
  type Chat,
  type ChatList,
  type DeleteOutcome,
  type DetectResult,
  type PageContext,
  type PlatformAdapter,
  type Project,
  type RequestFn,
  type Workspace,
} from '../adapter';
import { apiChanged, endpointOf, failureFor as httpFailureFor, isRecord, send, shapeOf, type JsonResponse } from '../http';

/**
 * Claude Adapter. Endpoints and shapes: docs/research/platform-apis.md and the
 * spec's research notes. Auth is the session cookie (same-origin requests).
 */

const HOST = 'claude.ai';
const PAGE_SIZE = 100;
const OPEN_CHAT = /^\/chat\/([0-9a-f-]{36})/i;

interface ClaudeOrg {
  uuid: string;
  name: string;
  capabilities: string[];
}

export function createClaudeAdapter(page: PageContext, request: RequestFn): PlatformAdapter {
  const onClaude = () => new URL(page.url()).hostname === HOST;

  /** Returns null when logged out. */
  async function fetchOrgs(): Promise<ClaudeOrg[] | null> {
    const path = '/api/organizations';
    const endpoint = endpointOf('GET', path);
    const res = await send(request, path, { credentials: 'include' });
    if (isLoggedOut(res)) return null;
    if (res.status !== 200) throw failureFor(res, endpoint);
    if (!Array.isArray(res.body)) throw apiChanged(endpoint, res, 'organizations is not an array');
    return res.body.map((o) => {
      if (!isRecord(o) || typeof o.uuid !== 'string' || typeof o.name !== 'string' || !Array.isArray(o.capabilities))
        throw apiChanged(endpoint, res, 'unexpected organization shape');
      return { uuid: o.uuid, name: o.name, capabilities: o.capabilities.filter((c) => typeof c === 'string') };
    });
  }

  function activeOrgCookie(): string | null {
    for (const part of page.cookie().split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === 'lastActiveOrg') {
        try {
          return decodeURIComponent(v.join('='));
        } catch {
          return v.join('=');
        }
      }
    }
    return null;
  }

  async function listPage(workspace: Workspace, offset: number) {
    // Archived Chats are left out, as in claude.ai's own list (and ChatGPT's `is_archived=false`).
    const path = `/api/organizations/${encodeURIComponent(workspace.id)}/chat_conversations_v2?limit=${PAGE_SIZE}&offset=${offset}&archived=false`;
    const endpoint = endpointOf('GET', path);
    const res = await send(request, path, { credentials: 'include' });
    if (res.status !== 200) throw failureFor(res, endpoint);
    const body = res.body;
    if (!isRecord(body) || !Array.isArray(body.data) || typeof body.has_more !== 'boolean')
      throw apiChanged(endpoint, res, 'unexpected chat list shape');
    const chats = body.data.map((item) => toChat(item, endpoint, res));
    if (chats.length === 0 && body.has_more) throw apiChanged(endpoint, res, 'empty page with has_more');
    return { chats, hasMore: body.has_more };
  }

  return {
    platform: 'claude',
    platformName: 'Claude',
    purgeProfile: { batchSize: 50, pacing: { kind: 'fixed' } },

    async detect(): Promise<DetectResult> {
      if (!onClaude()) return { kind: 'notThisPlatform' };
      return (await fetchOrgs()) === null ? { kind: 'loggedOut' } : { kind: 'loggedIn' };
    },

    async getWorkspace(): Promise<Workspace> {
      const orgs = await fetchOrgs();
      if (orgs === null) throw AdapterFailure.loggedOut({ endpoint: 'GET /api/organizations' });
      const chatOrgs = orgs.filter((o) => o.capabilities.includes('chat'));
      const cookie = activeOrgCookie();
      // Trust the cookie only if it names a returned org; else a sole chat org.
      const active = orgs.find((o) => o.uuid === cookie) ?? (chatOrgs.length === 1 ? chatOrgs[0] : undefined);
      if (!active)
        throw AdapterFailure.apiChanged({
          endpoint: 'GET /api/organizations',
          message: 'cannot tell which Workspace is active',
        });
      return { id: active.uuid, name: active.name };
    },

    currentOpenChatId() {
      return new URL(page.url()).pathname.match(OPEN_CHAT)?.[1] ?? null;
    },

    async listChats(workspace, onProgress): Promise<ChatList> {
      // Order can shift while paging (activity in another tab): dedupe by id.
      const byId = new Map<string, Chat>();
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { chats, hasMore } = await listPage(workspace, offset);
        for (const c of chats) byId.set(c.id, c);
        onProgress?.(byId.size);
        if (!hasMore) break;
      }
      return { chats: [...byId.values()] };
    },

    async deleteChats(workspace, ids): Promise<DeleteOutcome[]> {
      const path = `/api/organizations/${encodeURIComponent(workspace.id)}/chat_conversations/delete_many`;
      const endpoint = endpointOf('POST', path);
      const res = await send(request, path, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ conversation_uuids: ids }),
      });
      if (res.status !== 200) throw failureFor(res, endpoint);
      const body = res.body;
      if (!isRecord(body) || !isStringArray(body.deleted) || !(body.failed === undefined || isStringArray(body.failed)))
        throw apiChanged(endpoint, res, 'unexpected delete_many shape');
      const deleted = new Set(body.deleted);
      const failed = new Set(body.failed);
      const codes = isRecord(body.failed_error_codes) ? body.failed_error_codes : {};
      // Claude's real failure codes are unrecorded: a not-found-looking code is
      // NotFound, anything else Transient. The engine re-lists to verify.
      return ids.map((id): DeleteOutcome => {
        if (deleted.has(id)) return { id, ok: true };
        const code = codes[id];
        const details = {
          endpoint,
          status: res.status,
          message: failed.has(id) ? `listed as failed${typeof code === 'string' ? ` (${code})` : ''}` : 'missing from the answer',
        };
        const failure =
          typeof code === 'string' && /not.?found/i.test(code)
            ? AdapterFailure.notFound(details)
            : AdapterFailure.transient(details);
        return { id, ok: false, failure };
      });
    },
  };
}

/** Like the shared rule, plus Claude's 403 for an ended session. */
function failureFor(res: JsonResponse, endpoint: string): AdapterFailure {
  return isLoggedOut(res)
    ? AdapterFailure.loggedOut({ endpoint, status: res.status, shape: shapeOf(res.body) })
    : httpFailureFor(res, endpoint);
}

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

function isLoggedOut(res: JsonResponse): boolean {
  if (res.status === 401) return true;
  if (res.status !== 403 || !isRecord(res.body) || !isRecord(res.body.error)) return false;
  const details = res.body.error.details;
  return (
    res.body.error.type === 'permission_error' ||
    (isRecord(details) && details.error_code === 'account_session_invalid')
  );
}

/** Only titles, dates and labels are read; `summary` (Chat content) is never kept. */
function toChat(item: unknown, endpoint: string, res: JsonResponse): Chat {
  if (
    !isRecord(item) ||
    typeof item.uuid !== 'string' ||
    typeof item.updated_at !== 'string' ||
    typeof item.is_starred !== 'boolean' ||
    !(typeof item.name === 'string' || item.name === null)
  )
    throw apiChanged(endpoint, res, 'unexpected chat shape');
  return {
    id: item.uuid,
    title: item.name ?? '',
    updatedAt: item.updated_at,
    isProtected: item.is_starred,
    project: toProject(item),
  };
}

function toProject(item: Record<string, unknown>): Project | null {
  const p = item.project;
  if (isRecord(p) && typeof p.uuid === 'string')
    return { id: p.uuid, name: typeof p.name === 'string' ? p.name : 'Project' };
  if (typeof item.project_uuid === 'string') return { id: item.project_uuid, name: 'Project' };
  return null;
}
