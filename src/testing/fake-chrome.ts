import type { ChromeLike, MessageListener, MessageSender, TabInfo } from '../chrome/chrome-like';

/**
 * In-memory Chrome: one fake browser holding tabs, extension contexts (side
 * panel, background), storage, the icon badge and notifications. Messaging
 * mirrors Chrome: async delivery, JSON-serialised payloads, "Receiving end
 * does not exist" when nobody listens, and tab URLs hidden for hosts without
 * permission.
 */

export const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

const PERMITTED_HOSTS = ['claude.ai', 'chatgpt.com'];

export interface FakeTab {
  readonly id: number;
  url: string;
  /** The `chrome` object a content script in this tab sees. */
  readonly chrome: ChromeLike;
  /** Simulates the user closing the tab: its content script stops listening. */
  close(): void;
  /**
   * Reloads the page in place (same tab id): the old content script goes dead,
   * and the returned `chrome` is the one a fresh content script sees.
   */
  reload(): ChromeLike;
}

export interface FakeNotification {
  id: string;
  title: string;
  message: string;
}

export interface FakeChrome {
  /** A new extension context (side panel, background worker). */
  extensionContext(): ChromeLike;
  openTab(url: string, options?: { active?: boolean }): FakeTab;
  activateTab(tabId: number): void;
  readonly storage: Map<string, unknown>;
  /** Badge text for a tab (falls back to the global text). */
  badgeText(tabId?: number): string;
  readonly notifications: FakeNotification[];
  /** While on, `storage.local.set`/`remove` reject (e.g. quota exceeded). */
  failStorageWrites(on: boolean): void;
  /** While on, `notifications.create` rejects (e.g. the user turned notifications off). */
  failNotifications(on: boolean): void;
  /** While on, the badge calls (`action.setBadge…`) reject. */
  failBadge(on: boolean): void;
}

type Listeners = Set<MessageListener>;

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const tick = () => new Promise<void>((r) => queueMicrotask(r));

/** Delivers like Chrome: first `sendResponse` wins; no listeners → reject. */
async function deliver(targets: Listeners[], message: unknown, sender: MessageSender): Promise<unknown> {
  await tick();
  const listeners = targets.flatMap((t) => [...t]);
  if (listeners.length === 0) throw new Error(NO_RECEIVER);
  return new Promise((resolve) => {
    let answered = false;
    let waiting = 0;
    const respond = (r?: unknown) => {
      if (answered) return;
      answered = true;
      resolve(clone(r));
    };
    for (const l of listeners) {
      if (l(clone(message), clone(sender), respond) === true) waiting += 1;
    }
    if (!answered && waiting === 0) respond(undefined);
  });
}

export function createFakeChrome(): FakeChrome {
  const extensionListeners: Listeners[] = [];
  const tabs = new Map<number, { tab: FakeTab; listeners: Listeners; open: boolean }>();
  let activeTabId: number | null = null;
  let nextTabId = 1;
  const storage = new Map<string, unknown>();
  const badges = new Map<number | 'global', string>();
  const notifications: FakeNotification[] = [];
  let storageWritesFail = false;
  let notificationsFail = false;
  let badgeFails = false;
  const refuse = (on: boolean, api: string) => {
    if (on) throw new Error(`${api}: refused by the fake browser`);
  };
  const write = async () => {
    await tick();
    if (storageWritesFail) throw new Error('QUOTA_BYTES quota exceeded');
  };

  const visibleUrl = (url: string) => {
    const host = new URL(url).hostname;
    return PERMITTED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) ? url : undefined;
  };

  const shared = (
    listeners: Listeners,
    sender: () => MessageSender,
    isTab: boolean,
    alive: () => boolean = () => true,
  ): ChromeLike => ({
    runtime: {
      getURL: (path) => `chrome-extension://chattidy/${path.replace(/^\//, '')}`,
      // To extension contexts (panel, background), never to content scripts.
      // A content script whose page reloaded is gone: it sends nothing.
      sendMessage: async (message) => {
        if (!alive()) throw new Error('Extension context invalidated.');
        return deliver(
          extensionListeners.filter((l) => l !== listeners),
          message,
          sender(),
        );
      },
      onMessage: {
        addListener: (l) => void listeners.add(l),
        removeListener: (l) => void listeners.delete(l),
      },
    },
    tabs: {
      async query(q) {
        if (isTab) throw new Error('chrome.tabs is not available in content scripts');
        const result: TabInfo[] = [];
        for (const { tab, open } of tabs.values()) {
          if (!open || (q.active && tab.id !== activeTabId)) continue;
          result.push({ id: tab.id, url: visibleUrl(tab.url) });
        }
        return result;
      },
      async sendMessage(tabId, message) {
        if (isTab) throw new Error('chrome.tabs is not available in content scripts');
        const entry = tabs.get(tabId);
        return deliver(entry?.open ? [entry.listeners] : [], message, {});
      },
    },
    storage: {
      local: {
        async get(keys) {
          await tick();
          const wanted = keys == null ? [...storage.keys()] : typeof keys === 'string' ? [keys] : keys;
          return Object.fromEntries(wanted.filter((k) => storage.has(k)).map((k) => [k, clone(storage.get(k))]));
        },
        async set(items) {
          await write();
          for (const [k, v] of Object.entries(items)) storage.set(k, clone(v));
        },
        async remove(keys) {
          await write();
          for (const k of typeof keys === 'string' ? [keys] : keys) storage.delete(k);
        },
      },
    },
    action: {
      async setBadgeText({ text, tabId }) {
        refuse(badgeFails, 'action.setBadgeText');
        badges.set(tabId ?? 'global', text);
      },
      async setBadgeBackgroundColor() {
        refuse(badgeFails, 'action.setBadgeBackgroundColor');
      },
    },
    notifications: {
      async create(id, options) {
        refuse(notificationsFail, 'notifications.create');
        notifications.push({ id, title: options.title, message: options.message });
        return id;
      },
    },
  });

  return {
    extensionContext() {
      const listeners: Listeners = new Set();
      extensionListeners.push(listeners);
      return shared(listeners, () => ({}), false);
    },
    openTab(url, options = {}) {
      const id = nextTabId++;
      const listeners: Listeners = new Set();
      const sender = () => ({ tab: { id, url: visibleUrl(tab.url) } });
      /** A content script lives while its page does: the tab open, not reloaded since. */
      const isCurrent = (set: Listeners) => () => entry.open && entry.listeners === set;
      const tab: FakeTab = {
        id,
        url,
        chrome: shared(listeners, sender, true, isCurrent(listeners)),
        close() {
          entry.open = false;
          entry.listeners.clear();
          if (activeTabId === id) activeTabId = null;
        },
        reload() {
          entry.listeners.clear();
          const fresh: Listeners = new Set();
          entry.listeners = fresh;
          return shared(fresh, sender, true, isCurrent(fresh));
        },
      };
      const entry = { tab, listeners, open: true };
      tabs.set(id, entry);
      if (options.active ?? true) activeTabId = id;
      return tab;
    },
    activateTab(tabId) {
      activeTabId = tabId;
    },
    storage,
    badgeText: (tabId) => (tabId !== undefined ? badges.get(tabId) : undefined) ?? badges.get('global') ?? '',
    notifications,
    failStorageWrites: (on) => (storageWritesFail = on),
    failNotifications: (on) => (notificationsFail = on),
    failBadge: (on) => (badgeFails = on),
  };
}
