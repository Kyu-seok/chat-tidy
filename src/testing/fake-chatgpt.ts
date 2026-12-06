import {
  accountEntryTemplate,
  conversationDeletedBody,
  conversationNotFoundBody,
  conversationTemplate,
  projectConversationTemplate,
  sessionTemplate,
  sharedConversationTemplate,
  sidebarItemTemplate,
  unauthorizedBody,
} from './fixtures/chatgpt';
import { createFakePlatform, json, type FakePlatform, type FakeRequest, type RequestMatcher } from './fake-platform';

/**
 * A stateful fake chatgpt.com: accounts (personal or Team Workspaces) holding
 * Chats, Projects and Share Links, served from recorded response templates.
 * It models the live quirks from the research notes: `total` is not a count,
 * Chats of pinned Projects are missing from the main list, share links
 * outlive their Chat, and every `/backend-api` call needs the bearer token
 * and account header (shares also the device id). Scriptable via
 * `script`/`hold` (429, 500, changed shape).
 */

export const CHATGPT_ORIGIN = 'https://chatgpt.com';
export const DEVICE_ID = 'dev-synthetic';

/** ChatGPT's delete request for one Chat. */
export const deleteRequest: RequestMatcher = { method: 'DELETE', path: /^\/backend-api\/conversation\/id\// };
/** The Chat ID a ChatGPT delete request targets. */
export const deleteTarget = (req: FakeRequest): string => req.url.pathname.split('/').at(-1)!;

export interface FakeChatGptChat {
  id: string;
  title: string;
  /** ISO time; the main list is served most recently updated first. */
  update_time: string;
  /** Pinned in the sidebar (ISO time), or null. */
  pinned_time?: string | null;
  /** The `g-p-…` id of the Project holding it. */
  project?: string | null;
}

export interface FakeChatGptProject {
  /** `g-p-<32 hex>`. */
  id: string;
  name: string;
  /** Pinned Projects' Chats are left out of the main list. */
  pinned?: boolean;
}

export interface FakeChatGptShare {
  id: string;
  conversation_id: string;
}

export interface FakeChatGptAccount {
  id: string;
  /** Team Workspace name; personal accounts have none. */
  name?: string | null;
  structure?: 'personal' | 'workspace';
  chats?: FakeChatGptChat[];
  projects?: FakeChatGptProject[];
  shares?: FakeChatGptShare[];
}

export interface FakeChatGptOptions {
  accounts?: FakeChatGptAccount[];
  /** The account the session is on; defaults to the first. */
  activeAccount?: string;
  loggedOut?: boolean;
  /** Projects per sidebar page (default 2, to exercise its cursor). */
  sidebarPageSize?: number;
}

export interface FakeChatGpt extends FakePlatform {
  cookie(): string;
  /** The Chats the account currently holds. */
  chats(accountId?: string): FakeChatGptChat[];
  /** The Share Links the account currently holds. */
  shares(accountId?: string): FakeChatGptShare[];
  /** The access token stops working; the session endpoint hands out a new one. */
  expireToken(): void;
  setLoggedOut(value: boolean): void;
}

export const PERSONAL_ACCOUNT_ID = 'acct-personal';

/** `count` Chats, newest first, with deterministic UUID-shaped (non-v4) ids. */
export function makeChatGptChats(count: number, prefix = 'Chat'): FakeChatGptChat[] {
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    return {
      id: `68800000-0000-8000-8000-${n.toString(16).padStart(12, '0')}`,
      title: `${prefix} ${n}`,
      update_time: new Date(Date.UTC(2026, 10, 30) - i * 3_600_000).toISOString().replace('Z', '000Z'),
    };
  });
}

export function createFakeChatGpt(options: FakeChatGptOptions = {}): FakeChatGpt {
  const accounts = (options.accounts ?? [{ id: PERSONAL_ACCOUNT_ID }]).map((a) => ({
    id: a.id,
    name: a.name ?? null,
    structure: a.structure ?? (a.name ? 'workspace' : 'personal'),
    chats: [...(a.chats ?? [])],
    projects: [...(a.projects ?? [])],
    shares: [...(a.shares ?? [])],
  }));
  const active = options.activeAccount ?? accounts[0]!.id;
  let loggedOut = options.loggedOut ?? false;
  let tokenVersion = 1;
  const token = () => `eyJ.synthetic.${tokenVersion}`;
  const sidebarPageSize = options.sidebarPageSize ?? 2;
  /** Chats deleted so far: deleting one again answers 404 `conversation_deleted`, as live. */
  const deleted = new Set<string>();

  const accountOf = (id: string) => {
    const a = accounts.find((x) => x.id === id);
    if (!a) throw new Error(`fake chatgpt: no account ${id}`);
    return a;
  };
  const newestFirst = (chats: FakeChatGptChat[]) =>
    [...chats].sort((a, b) => Date.parse(b.update_time) - Date.parse(a.update_time));

  function listItem(chat: FakeChatGptChat) {
    return {
      ...conversationTemplate,
      id: chat.id,
      title: chat.title,
      create_time: chat.update_time,
      update_time: chat.update_time,
      pinned_time: chat.pinned_time ?? null,
      gizmo_id: chat.project ?? null,
      conversation_template_id: chat.project ?? null,
      workspace_id: chat.project ? active : null,
    };
  }

  /** Answers 401 unless the request carries what the live site requires. */
  function authError(req: FakeRequest): Response | null {
    if (loggedOut) return json(401, unauthorizedBody);
    if (req.headers.get('authorization') !== `Bearer ${token()}`) return json(401, unauthorizedBody);
    if (!accounts.some((a) => a.id === req.headers.get('chatgpt-account-id'))) return json(401, unauthorizedBody);
    if (req.url.pathname === '/backend-api/shared_conversations' && req.headers.get('oai-device-id') !== DEVICE_ID)
      return json(401, unauthorizedBody);
    return null;
  }

  const route = (req: FakeRequest): Response => {
    const p = req.url.pathname;
    const q = req.url.searchParams;

    if (p === '/api/auth/session') {
      if (loggedOut) return json(200, {});
      const a = accountOf(active);
      return json(200, {
        ...sessionTemplate,
        account: { ...sessionTemplate.account, id: a.id, structure: a.structure, planType: a.structure === 'workspace' ? 'team' : 'plus' },
        accessToken: token(),
      });
    }

    if (!p.startsWith('/backend-api/')) return json(404, { detail: 'Not Found' });
    const denied = authError(req);
    if (denied) return denied;
    const account = accountOf(req.headers.get('chatgpt-account-id')!);

    if (p === '/backend-api/accounts/check/v4-2023-04-27') {
      const entries = Object.fromEntries(
        accounts.map((a) => [
          a.structure === 'personal' ? 'default' : a.id,
          {
            ...accountEntryTemplate,
            account: {
              ...accountEntryTemplate.account,
              account_id: a.id,
              name: a.name,
              structure: a.structure,
              plan_type: a.structure === 'workspace' ? 'team' : 'plus',
            },
          },
        ]),
      );
      return json(200, { accounts: entries, account_ordering: accounts.map((a) => a.id) });
    }

    if (req.method === 'GET' && p === '/backend-api/conversations') {
      const offset = Number(q.get('offset') ?? 0);
      const limit = Math.min(Number(q.get('limit') ?? 28), 100);
      const pinnedProjects = new Set(account.projects.filter((x) => x.pinned).map((x) => x.id));
      const all = newestFirst(account.chats.filter((c) => !(c.project && pinnedProjects.has(c.project))));
      const items = all.slice(offset, offset + limit);
      const more = offset + items.length < all.length;
      // Live quirk: `total` is offset + page length (+1 while more remain), not a count.
      return json(200, {
        items: items.map(listItem),
        total: offset + items.length + (more ? 1 : 0),
        limit,
        offset,
        has_missing_conversations: false,
      });
    }

    if (p === '/backend-api/gizmos/snorlax/sidebar') {
      const start = q.get('cursor') ? Number(q.get('cursor')!.replace('cur-', '')) : 0;
      const page = account.projects.slice(start, start + sidebarPageSize);
      const next = start + page.length < account.projects.length ? `cur-${start + page.length}` : null;
      return json(200, {
        items: page.map((proj) => ({
          gizmo: {
            ...sidebarItemTemplate.gizmo,
            gizmo: {
              ...sidebarItemTemplate.gizmo.gizmo,
              id: proj.id,
              display: { name: proj.name, description: '' },
              workspace_id: account.id,
            },
          },
        })),
        cursor: next,
      });
    }

    let m = p.match(/^\/backend-api\/gizmos\/(g-p-[^/]+)\/conversations$/);
    if (m) {
      const start = Number(q.get('cursor') ?? 0);
      const limit = Number(q.get('limit') ?? 50);
      const all = newestFirst(account.chats.filter((c) => c.project === m![1]));
      const page = all.slice(start, start + limit);
      const next = start + page.length < all.length ? String(start + page.length) : null;
      return json(200, {
        items: page.map((c) => ({
          ...projectConversationTemplate,
          id: c.id,
          title: c.title,
          create_time: c.update_time,
          update_time: c.update_time,
          gizmo_id: c.project,
          conversation_template_id: c.project,
          workspace_id: account.id,
        })),
        cursor: next,
      });
    }

    if (p === '/backend-api/shared_conversations') {
      const offset = Number(q.get('offset') ?? 0);
      const limit = Number(q.get('limit') ?? 50);
      const items = account.shares.slice(offset, offset + limit);
      return json(200, {
        items: items.map((s) => ({ ...sharedConversationTemplate, id: s.id, conversation_id: s.conversation_id })),
        total: account.shares.length,
        limit,
        offset,
      });
    }

    m = p.match(/^\/backend-api\/share\/([^/]+)$/);
    if (m && req.method === 'DELETE') {
      const i = account.shares.findIndex((s) => s.id === m![1]);
      // Live (2026-12-06): revoking a Share Link that is already gone answers 200 `null`.
      if (i < 0) return json(200, null);
      account.shares.splice(i, 1);
      return json(200, { success: true });
    }

    m = p.match(/^\/backend-api\/conversation\/id\/([^/]+)$/);
    if (m && req.method === 'DELETE') {
      const i = account.chats.findIndex((c) => c.id === m![1]);
      if (i < 0) return json(404, deleted.has(m[1]!) ? conversationDeletedBody : conversationNotFoundBody(m[1]!));
      // Live (2026-12-06): a Chat's Share Links die with it.
      account.chats.splice(i, 1);
      account.shares = account.shares.filter((s) => s.conversation_id !== m![1]);
      deleted.add(m[1]!);
      return json(200, { success: true });
    }

    return json(404, { detail: 'Not Found' });
  };

  const platform = createFakePlatform(CHATGPT_ORIGIN, route);
  return {
    ...platform,
    cookie: () => (loggedOut ? '' : `oai-did=${DEVICE_ID}; _account=${active}`),
    chats: (accountId = active) => newestFirst(accountOf(accountId).chats),
    shares: (accountId = active) => [...accountOf(accountId).shares],
    expireToken: () => (tokenVersion += 1),
    setLoggedOut: (v) => (loggedOut = v),
  };
}
