import {
  apiOnlyOrganizationTemplate,
  conversationTemplate,
  notFoundBody,
  optionalConversationFields,
  organizationTemplate,
  sessionInvalidBody,
} from './fixtures/claude';
import { createFakePlatform, json, type FakePlatform, type FakeRequest, type RequestMatcher } from './fake-platform';

/**
 * A stateful fake claude.ai: it holds organizations and their Chats, serves
 * listing pages built from recorded response templates, and forgets Chats once
 * deleted. Scriptable via `script`/`hold` (429, partial 500, 404, changed shape).
 */

export const CLAUDE_ORIGIN = 'https://claude.ai';

/** Claude's listing request (one page of Chats). */
export const listRequest: RequestMatcher = { method: 'GET', path: /\/chat_conversations_v2$/ };
/** Claude's batch delete request. */
export const deleteManyRequest: RequestMatcher = { method: 'POST', path: /\/chat_conversations\/delete_many$/ };
/** The `endpoint` the Claude Adapter reports for a batch delete in Workspace `org`. */
export const deleteManyEndpoint = (org: string) => `POST /api/organizations/${org}/chat_conversations/delete_many`;
/** Matches the `endpoint` the Claude Adapter reports for a listing request. */
export const listEndpointPattern = /^GET \/api\/organizations\/.+\/chat_conversations_v2$/;

export interface FakeClaudeChat {
  uuid: string;
  name: string;
  /** ISO time; the list is served newest first. */
  updated_at: string;
  is_starred?: boolean;
  project?: { uuid: string; name: string } | null;
  is_archived?: boolean;
}

export interface FakeClaudeOrg {
  uuid: string;
  name: string;
  /** Defaults to a chat-capable org. */
  capabilities?: string[];
  chats?: FakeClaudeChat[];
}

export interface FakeClaudeOptions {
  orgs?: FakeClaudeOrg[];
  /** Value of the `lastActiveOrg` cookie; defaults to the first org. `null` = no cookie. */
  activeOrg?: string | null;
  /** Logged out: `/api/*` answers 401, or 403 `account_session_invalid`. */
  loggedOut?: false | 401 | 403;
}

export interface FakeClaude extends FakePlatform {
  /** `document.cookie` the tab would see. */
  cookie(): string;
  /** The Chats the org currently holds (what the Platform "really" has). */
  chats(orgUuid?: string): FakeClaudeChat[];
  addChats(orgUuid: string, chats: FakeClaudeChat[]): void;
  /** Deletes Chats on "claude.ai itself", outside ChatTidy. */
  removeChats(orgUuid: string, uuids: string[]): void;
  /** The Chat ids each `delete_many` request carried, in order. */
  deleteManyBatches(): string[][];
  setActiveOrg(uuid: string | null): void;
  setLoggedOut(value: false | 401 | 403): void;
  /**
   * The next `delete_many` deletes only the first `deleteCount` Chats of its
   * batch, then answers `status` (default 500), as Claude has been seen to do.
   */
  failNextDeleteMany(deleteCount: number, status?: number): void;
}

export const DEFAULT_ORG_UUID = organizationTemplate.uuid;

/** A fake claude.ai with one org (`org-1`, "Personal") holding `count` Chats named "Chat 1"… */
export function claudeWith(count: number): FakeClaude {
  return createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(count) }] });
}

/** `count` Chats, newest first, with deterministic ids/titles/dates. */
export function makeClaudeChats(count: number, prefix = 'Chat'): FakeClaudeChat[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    const updated = new Date(Date.UTC(2026, 10, 30) - i * 3_600_000);
    return {
      uuid: `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`,
      name: `${prefix} ${n}`,
      updated_at: updated.toISOString().replace('Z', '000Z'),
    };
  });
}

function toItem(chat: FakeClaudeChat, index: number) {
  const item: Record<string, unknown> = {
    ...conversationTemplate,
    uuid: chat.uuid,
    name: chat.name,
    created_at: chat.updated_at,
    updated_at: chat.updated_at,
    is_starred: chat.is_starred ?? false,
    is_archived: chat.is_archived ?? false,
    project_uuid: chat.project?.uuid ?? null,
    project: chat.project ?? null,
  };
  // Real responses omit these fields on some Chats; make the Adapter cope.
  if (index % 3 === 1) for (const f of optionalConversationFields) delete item[f];
  return item;
}

export function createFakeClaude(options: FakeClaudeOptions = {}): FakeClaude {
  const orgs = options.orgs ?? [{ uuid: DEFAULT_ORG_UUID, name: organizationTemplate.name, chats: [] }];
  const state = new Map(orgs.map((o) => [o.uuid, [...(o.chats ?? [])]]));
  let activeOrg = options.activeOrg === undefined ? (orgs[0]?.uuid ?? null) : options.activeOrg;
  let loggedOut = options.loggedOut ?? false;

  const orgOf = (uuid: string) => {
    const chats = state.get(uuid);
    if (!chats) throw new Error(`fake claude: unknown org ${uuid}`);
    return chats;
  };

  const remove = (orgUuid: string, uuids: string[]) => {
    const chats = orgOf(orgUuid);
    for (const id of uuids) {
      const i = chats.findIndex((c) => c.uuid === id);
      if (i >= 0) chats.splice(i, 1);
    }
  };

  const route = (req: FakeRequest): Response => {
    if (loggedOut === 401) return json(401, sessionInvalidBody);
    if (loggedOut === 403) return json(403, sessionInvalidBody);

    const p = req.url.pathname;
    if (req.method === 'GET' && p === '/api/organizations') {
      return json(
        200,
        orgs.map((o, i) => ({
          ...(o.capabilities?.includes('chat') === false ? apiOnlyOrganizationTemplate : organizationTemplate),
          id: i + 1,
          uuid: o.uuid,
          name: o.name,
          ...(o.capabilities ? { capabilities: o.capabilities } : {}),
        })),
      );
    }

    let m = p.match(/^\/api\/organizations\/([^/]+)\/chat_conversations_v2$/);
    if (req.method === 'GET' && m) {
      if (!state.has(m[1]!)) return json(404, notFoundBody);
      const limit = Number(req.url.searchParams.get('limit') ?? 30);
      const offset = Number(req.url.searchParams.get('offset') ?? 0);
      const archived = req.url.searchParams.get('archived');
      const all = orgOf(m[1]!)
        .filter((c) => (archived === null ? true : (c.is_archived ?? false) === (archived === 'true')))
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      const page = all.slice(offset, offset + limit);
      return json(200, {
        data: page.map((c, i) => toItem(c, offset + i)),
        has_more: offset + limit < all.length,
        search_incomplete: false,
      });
    }

    m = p.match(/^\/api\/organizations\/([^/]+)\/chat_conversations\/delete_many$/);
    if (req.method === 'POST' && m) {
      const chats = orgOf(m[1]!);
      const ids = uuidsOf(req);
      const deleted: string[] = [];
      for (const id of ids) {
        const i = chats.findIndex((c) => c.uuid === id);
        if (i >= 0) {
          chats.splice(i, 1);
          deleted.push(id);
        }
      }
      return json(200, { deleted, failed: [], failed_error_codes: null });
    }

    m = p.match(/^\/api\/organizations\/([^/]+)\/chat_conversations\/([^/]+)$/);
    if (m) {
      const chats = orgOf(m[1]!);
      const i = chats.findIndex((c) => c.uuid === m![2]);
      if (i < 0) return json(404, notFoundBody);
      if (req.method === 'DELETE') {
        chats.splice(i, 1);
        return new Response(null, { status: 204 });
      }
      return json(200, toItem(chats[i]!, 0));
    }

    return json(404, notFoundBody);
  };

  const platform = createFakePlatform(CLAUDE_ORIGIN, route);
  return {
    ...platform,
    cookie: () => (activeOrg ? `anthropic-device-id=dev-synthetic; lastActiveOrg=${encodeURIComponent(activeOrg)}` : ''),
    chats: (orgUuid = orgs[0]!.uuid) => [...orgOf(orgUuid)],
    addChats: (orgUuid, chats) => orgOf(orgUuid).push(...chats),
    removeChats: remove,
    deleteManyBatches: () => platform.requestsMatching(deleteManyRequest).map(uuidsOf),
    setActiveOrg: (uuid) => (activeOrg = uuid),
    setLoggedOut: (v) => (loggedOut = v),
    failNextDeleteMany(deleteCount, status = 500) {
      platform.script(deleteManyRequest, (req) => {
        const m = req.url.pathname.match(/^\/api\/organizations\/([^/]+)\//)!;
        remove(m[1]!, uuidsOf(req).slice(0, deleteCount));
        return json(status, { type: 'error', error: { type: 'api_error', message: 'Internal server error' }, request_id: 'req_synthetic' }, { 'x-should-retry': 'true' });
      });
    },
  };
}

const uuidsOf = (req: FakeRequest) =>
  (req.body as { conversation_uuids?: string[] } | undefined)?.conversation_uuids ?? [];
