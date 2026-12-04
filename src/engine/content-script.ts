import type { ChromeLike } from '../chrome/chrome-like';
import { isAdapterFailure, type PageContext, type PlatformAdapter, type RequestFn } from '../platforms/adapter';
import { adapterForPage, CONTENT_SCRIPT_HOSTS } from '../platforms/registry';
import { isPanelCommand, type EngineView, type SequencedView } from './protocol';

/**
 * The engine hosted by the content script in the Platform tab. All Platform
 * requests go out from here (ADR-0001); it keeps running with the panel closed.
 */

export function contentScriptRunsOn(url: string): boolean {
  return CONTENT_SCRIPT_HOSTS.includes(new URL(url).hostname);
}

export interface ContentScriptDeps {
  chrome: ChromeLike;
  page: PageContext;
  request: RequestFn;
}

export function startContentScript({ chrome, page, request }: ContentScriptDeps): { stop(): void } {
  const adapter = adapterForPage(page, request);
  let view: EngineView = adapter ? { phase: 'detecting' } : { phase: 'unsupported' };
  let generation = 0;
  let seq = 0;

  const publish = (next: EngineView) => {
    view = next;
    seq += 1;
    // Nobody listening (panel closed) is normal.
    chrome.runtime.sendMessage({ type: 'chattidy/view', seq, view }).catch(() => {});
  };

  async function load(a: PlatformAdapter) {
    const gen = ++generation;
    const stale = () => gen !== generation;
    const platformName = a.platformName;
    publish({ phase: 'detecting' });
    try {
      const detected = await a.detect();
      if (stale()) return;
      if (detected.kind === 'notThisPlatform') return publish({ phase: 'unsupported' });
      if (detected.kind === 'loggedOut') return publish({ phase: 'loggedOut', platformName });
      const workspace = await a.getWorkspace();
      if (stale()) return;
      publish({ phase: 'loading', platformName, workspace, loaded: 0 });
      const list = await a.listChats(workspace, (loaded) => {
        if (!stale()) publish({ phase: 'loading', platformName, workspace, loaded });
      });
      if (stale()) return;
      publish({ phase: 'ready', platformName, workspace, chats: list.chats, openChatId: list.openChatId });
    } catch (e) {
      if (stale()) return;
      publish({
        phase: 'error',
        platformName,
        message: isAdapterFailure(e) && e.kind === 'ApiChanged'
          ? `${platformName} changed something ChatTidy relies on. Nothing was deleted. Check for an update.`
          : `ChatTidy couldn't load your Chats from ${platformName}. Try again in a moment.`,
        details: isAdapterFailure(e) ? e.details : undefined,
      });
    }
  }

  const listener = (message: unknown, _sender: unknown, sendResponse: (r?: unknown) => void) => {
    if (!isPanelCommand(message)) return;
    if (message.type === 'chattidy/load' && adapter) void load(adapter);
    sendResponse({ seq, view } satisfies SequencedView);
  };
  chrome.runtime.onMessage.addListener(listener);
  return { stop: () => chrome.runtime.onMessage.removeListener(listener) };
}
