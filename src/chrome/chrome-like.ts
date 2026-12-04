/**
 * The slice of Chrome's extension API ChatTidy uses. Real code receives the
 * real `chrome`/`browser` object; tests receive in-memory fakes
 * (src/testing/fake-chrome.ts) with the same messaging semantics.
 */

export interface MessageSender {
  tab?: { id?: number; url?: string };
}

/**
 * Chrome's callback contract: call `sendResponse` (synchronously, or later
 * after returning `true`) to answer the sender.
 */
export type MessageListener = (
  message: unknown,
  sender: MessageSender,
  sendResponse: (response?: unknown) => void,
) => boolean | void;

export interface TabInfo {
  id?: number;
  /** Present only for hosts ChatTidy has permission for (no `tabs` permission). */
  url?: string;
}

export interface ChromeLike {
  runtime: {
    /** URL of a file packaged with the extension. */
    getURL(path: string): string;
    sendMessage(message: unknown): Promise<unknown>;
    onMessage: {
      addListener(listener: MessageListener): void;
      removeListener(listener: MessageListener): void;
    };
  };
  tabs: {
    query(query: { active: boolean; currentWindow: boolean }): Promise<TabInfo[]>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
  };
  storage: {
    local: {
      get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    };
  };
  action: {
    setBadgeText(details: { text: string; tabId?: number }): Promise<void>;
    setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>;
  };
  notifications: {
    create(
      notificationId: string,
      options: { type: 'basic'; iconUrl: string; title: string; message: string },
    ): Promise<string>;
  };
}
