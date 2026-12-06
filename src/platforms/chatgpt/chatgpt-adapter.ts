import {
  AdapterFailure,
  isAdapterFailure,
  type Chat,
  type ChatList,
  type DeleteOutcome,
  type DetectResult,
  type PacingPolicy,
  type PageContext,
  type PlatformAdapter,
  type RequestFn,
  type Workspace,
} from '../adapter';
import { apiChanged, endpointOf, failureFor, isRecord, send, type JsonResponse } from '../http';

/**
 * ChatGPT Adapter. Endpoints and shapes: docs/research/platform-apis.md and the
 * spec's research notes. Every `/backend-api` call carries the session's bearer
 * token plus the `chatgpt-account-id` and `oai-device-id` headers.
 */

const HOST = 'chatgpt.com';
const PAGE_SIZE = 100;
const SHARES_PAGE_SIZE = 50;
const PROJECT_PAGE_SIZE = 50;
/** `/c/{id}`, also under a custom GPT or Project: `/g/{gizmo-slug}/c/{id}`. Ids are UUID-shaped but not v4. */
const OPEN_CHAT = /^(?:\/g\/[^/]+)?\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

/**
 * How a ChatGPT Purge paces its deletes (ADR-0003), tuned by the live test of
 * 2026-12-05 (docs/research/platform-apis.md): 75 deletes, no 429 at up to 8
 * in flight. A delete takes about 3 s to answer, so requests in flight set the
 * speed; 8 in flight drew two 500s, so the ceiling stays below that. A Purge
 * starts at that ceiling (#13): 30 Chats take about 15 s, where ramping up
 * from fewer cost most of the time; the ramp only climbs back after a 429.
 * The 200 ms gap is the one the 8-in-flight run used. With no
 * 429 seen, the back-off keeps qcrao/bulk-delete-chatGPT's: 60 s wait without
 * Retry-After, the gap doubled on each 429, stop after 3.
 */
export const CHATGPT_PACING = {
  kind: 'adaptive',
  initialInFlight: 6,
  maxInFlight: 6,
  successesPerStep: 10,
  initialGapMs: 200,
  gapBackoffFactor: 2,
  maxGapMs: 30_000,
  defaultRetryAfterMs: 60_000,
  maxConsecutiveRateLimited: 3,
} as const satisfies PacingPolicy;

interface Session {
  accessToken: string;
  accountId: string;
  structure: string;
}

export function createChatGptAdapter(page: PageContext, request: RequestFn): PlatformAdapter {
  let session: Session | null = null;
  /**
   * Share Links (Chat id → share ids) from the last listing, kept for the
   * Purge that follows. A promise, so deletes sent side by side share one fetch.
   */
  let shareCache: { accountId: string; shares: Promise<Map<string, string[]>> } | null = null;

  /** Returns null when logged out. */
  async function fetchSession(): Promise<Session | null> {
    const path = '/api/auth/session';
    const endpoint = endpointOf('GET', path);
    const res = await send(request, path, { credentials: 'include' });
    if (res.status === 401 || res.status === 403) return null;
    if (res.status !== 200) throw failureFor(res, endpoint);
    const body = res.body;
    if (!isRecord(body) || typeof body.accessToken !== 'string') return null;
    const account = body.account;
    if (!isRecord(account) || typeof account.id !== 'string')
      throw apiChanged(endpoint, res, 'session has no account id');
    session = {
      accessToken: body.accessToken,
      accountId: account.id,
      structure: typeof account.structure === 'string' ? account.structure : 'personal',
    };
    return session;
  }

  async function currentSession(): Promise<Session> {
    const s = session ?? (await fetchSession());
    if (!s) throw AdapterFailure.loggedOut({ endpoint: 'GET /api/auth/session' });
    return s;
  }

  function cookieValue(name: string): string | null {
    for (const part of page.cookie().split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === name) return v.join('=');
    }
    return null;
  }

  /** A `/backend-api` request for `accountId`; on 401 refreshes the token once and retries. */
  async function api(accountId: string, path: string, init: RequestInit = {}): Promise<JsonResponse> {
    const attempt = async (s: Session) => {
      const headers: Record<string, string> = {
        authorization: `Bearer ${s.accessToken}`,
        'chatgpt-account-id': accountId,
      };
      const deviceId = cookieValue('oai-did');
      if (deviceId) headers['oai-device-id'] = deviceId;
      return send(request, path, { ...init, credentials: 'include', headers });
    };
    const res = await attempt(await currentSession());
    if (res.status !== 401) return res;
    session = null;
    const fresh = await fetchSession();
    return fresh ? attempt(fresh) : res;
  }

  /** Main list, offset-paged. `total` is not a count on the live site: page until a short page. */
  async function listMain(accountId: string, add: (chats: RawChat[]) => void) {
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const path = `/backend-api/conversations?offset=${offset}&limit=${PAGE_SIZE}&order=updated&is_archived=false`;
      const endpoint = endpointOf('GET', path);
      const res = await api(accountId, path);
      if (res.status !== 200) throw failureFor(res, endpoint);
      if (!isRecord(res.body) || !Array.isArray(res.body.items))
        throw apiChanged(endpoint, res, 'unexpected conversation list shape');
      const items = res.body.items;
      add(items.map((item) => toChat(item, endpoint, res)));
      if (items.length < PAGE_SIZE) return;
    }
  }

  /** Every Project (`g-p-…` id → name), following the sidebar's cursor. */
  async function listProjects(accountId: string): Promise<Map<string, string>> {
    const projects = new Map<string, string>();
    let cursor: string | null = null;
    do {
      const path =
        '/backend-api/gizmos/snorlax/sidebar?conversations_per_gizmo=0' +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
      const endpoint = endpointOf('GET', path);
      const res = await api(accountId, path);
      if (res.status !== 200) throw failureFor(res, endpoint);
      if (!isRecord(res.body) || !Array.isArray(res.body.items))
        throw apiChanged(endpoint, res, 'unexpected project sidebar shape');
      for (const item of res.body.items) {
        const gizmo = isRecord(item) && isRecord(item.gizmo) ? item.gizmo.gizmo : undefined;
        if (!isRecord(gizmo) || typeof gizmo.id !== 'string')
          throw apiChanged(endpoint, res, 'unexpected project shape');
        const name = isRecord(gizmo.display) ? gizmo.display.name : undefined;
        projects.set(gizmo.id, typeof name === 'string' && name ? name : 'Project');
      }
      cursor = nextCursor(res.body.cursor, endpoint, res);
    } while (cursor);
    return projects;
  }

  /** A Project's Chats, following its cursor (starts at 0). */
  async function listProject(accountId: string, projectId: string, add: (chats: RawChat[]) => void) {
    let cursor: string | null = '0';
    while (cursor) {
      const path = `/backend-api/gizmos/${encodeURIComponent(projectId)}/conversations?cursor=${encodeURIComponent(cursor)}&limit=${PROJECT_PAGE_SIZE}`;
      const endpoint = endpointOf('GET', path).replace(projectId, '{project}');
      const res = await api(accountId, path);
      if (res.status !== 200) throw failureFor(res, endpoint);
      if (!isRecord(res.body) || !Array.isArray(res.body.items))
        throw apiChanged(endpoint, res, 'unexpected project conversation list shape');
      add(res.body.items.map((item) => toChat(item, endpoint, res)));
      cursor = nextCursor(res.body.cursor, endpoint, res);
    }
  }

  async function revokeShare(accountId: string, shareId: string) {
    const path = `/backend-api/share/${encodeURIComponent(shareId)}`;
    const endpoint = endpointOf('DELETE', path).replace(shareId, '{share}');
    const res = await api(accountId, path, { method: 'DELETE' });
    // Live, a Share Link already gone answers 200 `null`; 404 is kept as gone too.
    if (res.status !== 200 && res.status !== 204 && res.status !== 404) throw failureFor(res, endpoint);
  }

  async function deleteChat(accountId: string, id: string) {
    const path = `/backend-api/conversation/id/${encodeURIComponent(id)}?delete_generated_artifacts=true&delete_uploaded_artifacts=true`;
    const endpoint = endpointOf('DELETE', path).replace(id, '{id}');
    const attempt = async () => {
      const res = await api(accountId, path, { method: 'DELETE' });
      if (res.status !== 200) throw failureFor(res, endpoint);
      return res;
    };
    // A 5xx can come back after the Chat was deleted, and the list keeps
    // showing it for a while: ask once more, where a 404 means it is gone.
    // A network error (no status) is not asked again.
    const res = await attempt().catch((e: unknown) => {
      if (isAdapterFailure(e) && e.kind === 'Transient' && (e.details.status ?? 0) >= 500) return attempt();
      throw e;
    });
    if (!isRecord(res.body) || res.body.success !== true) throw apiChanged(endpoint, res, 'unexpected delete answer');
  }

  /** Every Share Link, as Chat id → share ids. */
  async function listShares(accountId: string): Promise<Map<string, string[]>> {
    const shares = new Map<string, string[]>();
    for (let offset = 0; ; offset += SHARES_PAGE_SIZE) {
      const path = `/backend-api/shared_conversations?order=created&offset=${offset}&limit=${SHARES_PAGE_SIZE}`;
      const endpoint = endpointOf('GET', path);
      const res = await api(accountId, path);
      if (res.status !== 200) throw failureFor(res, endpoint);
      if (!isRecord(res.body) || !Array.isArray(res.body.items))
        throw apiChanged(endpoint, res, 'unexpected shared conversation list shape');
      for (const item of res.body.items) {
        if (!isRecord(item) || typeof item.id !== 'string' || typeof item.conversation_id !== 'string')
          throw apiChanged(endpoint, res, 'unexpected shared conversation shape');
        shares.set(item.conversation_id, [...(shares.get(item.conversation_id) ?? []), item.id]);
      }
      if (res.body.items.length < SHARES_PAGE_SIZE) return shares;
    }
  }

  return {
    platform: 'chatgpt',
    platformName: 'ChatGPT',
    // One Chat per delete request; the engine paces how many are in flight.
    purgeProfile: { batchSize: 1, pacing: CHATGPT_PACING },

    async detect(): Promise<DetectResult> {
      if (new URL(page.url()).hostname !== HOST) return { kind: 'notThisPlatform' };
      return (await fetchSession()) === null ? { kind: 'loggedOut' } : { kind: 'loggedIn' };
    },

    async getWorkspace(): Promise<Workspace> {
      const s = await fetchSession();
      if (!s) throw AdapterFailure.loggedOut({ endpoint: 'GET /api/auth/session' });
      const path = '/backend-api/accounts/check/v4-2023-04-27';
      const endpoint = endpointOf('GET', path);
      const res = await api(s.accountId, path);
      if (res.status !== 200) throw failureFor(res, endpoint);
      if (!isRecord(res.body) || !isRecord(res.body.accounts))
        throw apiChanged(endpoint, res, 'unexpected accounts shape');
      const entry = Object.values(res.body.accounts).find(
        (e) => isRecord(e) && isRecord(e.account) && e.account.account_id === s.accountId,
      );
      const name = isRecord(entry) && isRecord(entry.account) ? entry.account.name : undefined;
      // Personal accounts have no name.
      const fallback = s.structure === 'personal' ? 'Personal' : 'Workspace';
      return { id: s.accountId, name: typeof name === 'string' && name ? name : fallback };
    },

    currentOpenChatId() {
      return new URL(page.url()).pathname.match(OPEN_CHAT)?.[1] ?? null;
    },

    async listChats(workspace, onProgress): Promise<ChatList> {
      // Paging can overlap and the main list leaves out pinned Projects' Chats,
      // so every Project is walked too and Chats are deduped by id. A Chat seen
      // in the main list keeps that entry (it carries `pinned_time`).
      const byId = new Map<string, RawChat>();
      const add = (chats: RawChat[]) => {
        for (const c of chats) if (!byId.has(c.id)) byId.set(c.id, c);
        onProgress?.(byId.size);
      };
      const projects = await listProjects(workspace.id);
      await listMain(workspace.id, add);
      for (const id of projects.keys()) await listProject(workspace.id, id, add);
      const shares = await listShares(workspace.id);
      shareCache = { accountId: workspace.id, shares: Promise.resolve(shares) };
      const chats: Chat[] = [...byId.values()]
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .map(({ projectId, ...c }) => ({
          ...c,
          project: projectId ? { id: projectId, name: projects.get(projectId) ?? 'Project' } : null,
          hasShareLink: shares.has(c.id),
        }));
      return { chats };
    },

    async deleteChats(workspace, ids): Promise<DeleteOutcome[]> {
      if (shareCache?.accountId !== workspace.id) {
        const fetching = listShares(workspace.id);
        shareCache = { accountId: workspace.id, shares: fetching };
        // A failed fetch is tried again by the next delete.
        fetching.catch(() => {
          if (shareCache?.shares === fetching) shareCache = null;
        });
      }
      const shares = await shareCache.shares;
      const outcomes: DeleteOutcome[] = [];
      // One request at a time within a call; the engine runs calls side by side.
      for (const id of ids) {
        try {
          // Revoke Share Links first; if that fails, the Chat is left alone.
          // Live (2026-12-06) a Share Link died with its Chat anyway, so this
          // may be dropped: see docs/research/platform-apis.md.
          for (const shareId of shares.get(id) ?? []) await revokeShare(workspace.id, shareId);
          shares.delete(id);
          await deleteChat(workspace.id, id);
          outcomes.push({ id, ok: true });
        } catch (e) {
          if (!isAdapterFailure(e)) throw e;
          outcomes.push({ id, ok: false, failure: e });
        }
      }
      return outcomes;
    },
  };
}

/** A listed Chat before its Project id is resolved to a name. */
type RawChat = Omit<Chat, 'project' | 'hasShareLink'> & { projectId: string | null };

/** Only ids, titles, dates and labels are read; `snippet` (Chat content) is never kept. */
function toChat(item: unknown, endpoint: string, res: JsonResponse): RawChat {
  if (
    !isRecord(item) ||
    typeof item.id !== 'string' ||
    typeof item.update_time !== 'string' ||
    !(typeof item.title === 'string' || item.title === null || item.title === undefined)
  )
    throw apiChanged(endpoint, res, 'unexpected conversation shape');
  const gizmo = item.gizmo_id;
  return {
    id: item.id,
    title: item.title ?? '',
    updatedAt: item.update_time,
    // Pinning sets `pinned_time` (and, live, `is_starred: true` too).
    isProtected: typeof item.pinned_time === 'string',
    // Custom-GPT Chats carry `g-…`; only `g-p-…` is a Project.
    projectId: typeof gizmo === 'string' && gizmo.startsWith('g-p-') ? gizmo : null,
  };
}

function nextCursor(cursor: unknown, endpoint: string, res: JsonResponse): string | null {
  if (cursor === null || cursor === undefined || cursor === '') return null;
  if (typeof cursor === 'string') return cursor;
  if (typeof cursor === 'number') return String(cursor);
  throw apiChanged(endpoint, res, 'unexpected cursor');
}
