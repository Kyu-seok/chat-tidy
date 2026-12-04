import type { ChromeLike } from '../chrome/chrome-like';
import {
  isAdapterFailure,
  type Chat,
  type PageContext,
  type PlatformAdapter,
  type RequestFn,
  type Workspace,
} from '../platforms/adapter';
import { adapterForPage, CONTENT_SCRIPT_HOSTS } from '../platforms/registry';
import { emptySelection, keepListed, toggle, type Selection } from '../selection/selection';
import { isPanelCommand, type EngineView, type PanelCommand, type SequencedView } from './protocol';

/**
 * The engine hosted by the content script in the Platform tab. All Platform
 * requests go out from here (ADR-0001); it keeps running with the panel closed.
 * It owns the loaded Chat list and the Selection; the side panel is a view of
 * it and sends commands.
 */

export function contentScriptRunsOn(url: string): boolean {
  return CONTENT_SCRIPT_HOSTS.includes(new URL(url).hostname);
}

export interface ContentScriptDeps {
  chrome: ChromeLike;
  page: PageContext;
  request: RequestFn;
}

/** The loaded Workspace: what the `ready` view shows. */
interface Loaded {
  platformName: string;
  workspace: Workspace;
  chats: Chat[];
  openChatId: string | null;
}

export function startContentScript({ chrome, page, request }: ContentScriptDeps): { stop(): void } {
  const adapter = adapterForPage(page, request);
  let view: EngineView = adapter ? { phase: 'detecting' } : { phase: 'unsupported' };
  let loaded: Loaded | null = null;
  let selection: Selection = emptySelection;
  let generation = 0;
  let seq = 0;

  const publish = (next: EngineView) => {
    view = next;
    seq += 1;
    // Nobody listening (panel closed) is normal.
    chrome.runtime.sendMessage({ type: 'chattidy/view', seq, view }).catch(() => {});
  };

  const publishReady = () => {
    if (!loaded) return;
    publish({ phase: 'ready', ...loaded, selectedIds: [...selection] });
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
      const list = await a.listChats(workspace, (n) => {
        if (!stale()) publish({ phase: 'loading', platformName, workspace, loaded: n });
      });
      if (stale()) return;
      // A Selection never crosses Workspaces, and drops Chats no longer listed.
      selection = loaded?.workspace.id === workspace.id ? keepListed(selection, list.chats) : emptySelection;
      loaded = { platformName, workspace, chats: list.chats, openChatId: list.openChatId };
      publishReady();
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

  function handle(command: PanelCommand) {
    switch (command.type) {
      case 'chattidy/load':
        if (adapter) void load(adapter);
        return;
      case 'chattidy/getView':
        return;
      case 'chattidy/toggleChat':
        if (!loaded?.chats.some((c) => c.id === command.id)) return;
        selection = toggle(selection, command.id);
        return publishReady();
      case 'chattidy/clearSelection':
        selection = emptySelection;
        return publishReady();
    }
  }

  const listener = (message: unknown, _sender: unknown, sendResponse: (r?: unknown) => void) => {
    if (!isPanelCommand(message)) return;
    handle(message);
    sendResponse({ seq, view } satisfies SequencedView);
  };
  chrome.runtime.onMessage.addListener(listener);
  return { stop: () => chrome.runtime.onMessage.removeListener(listener) };
}
