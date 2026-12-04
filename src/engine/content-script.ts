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
import { addListed, emptySelection, keepListed, toggle, without, type Selection } from '../selection/selection';
import { createSelectionStore } from '../selection/selection-store';
import { loadErrorMessage } from './failure-messages';
import { createPurge, deletedIds, type PurgeMachine } from './purge';
import { isPanelCommand, type EngineView, type PanelCommand, type SequencedView } from './protocol';

/**
 * The engine hosted by the content script in the Platform tab. All Platform
 * requests go out from here (ADR-0001); it keeps running with the panel closed.
 * It owns the loaded Chat list and the Selection; the side panel is a view of
 * it and sends commands. The Selection is saved per (Platform, Workspace) on
 * every change, so it survives reloads and an interrupted Purge.
 */

export function contentScriptRunsOn(url: string): boolean {
  return CONTENT_SCRIPT_HOSTS.includes(new URL(url).hostname);
}

export interface ContentScriptDeps {
  chrome: ChromeLike;
  page: PageContext;
  request: RequestFn;
  /** Reloads the Platform tab (only on the user's request). */
  reloadPage(): void;
}

/** The loaded Workspace: what the `ready` view shows. */
interface Loaded {
  platformName: string;
  workspace: Workspace;
  chats: Chat[];
  openChatId: string | null;
}

export function startContentScript({ chrome, page, request, reloadPage }: ContentScriptDeps): { stop(): void } {
  const adapter = adapterForPage(page, request);
  let view: EngineView = adapter ? { phase: 'detecting' } : { phase: 'unsupported' };
  let loaded: Loaded | null = null;
  let selection: Selection = emptySelection;
  const store = createSelectionStore(chrome.storage.local);
  /** The last save failed (e.g. storage full): the panel says so. */
  let selectionUnsaved = false;
  let saves = 0;
  const save = (next: Selection) => {
    if (!adapter || !loaded) return;
    const n = ++saves;
    void store.save(adapter.platform, loaded.workspace.id, next).then(
      () => saved(n, true),
      () => saved(n, false),
    );
  };
  const saved = (n: number, ok: boolean) => {
    // Only the newest save counts; publish only on a change.
    if (n !== saves || selectionUnsaved === !ok) return;
    selectionUnsaved = !ok;
    publishReady();
  };
  const setSelection = (next: Selection) => {
    selection = next;
    save(next);
  };
  const purge: PurgeMachine | null =
    adapter &&
    createPurge(adapter, {
      onChange: (state) => {
        // Saved as each batch lands, so a Purge cut short leaves exactly the
        // undeleted Chats selected.
        if (state.state === 'running') {
          save(without(selection, deletedIds(state.statuses)));
        }
        publishReady();
      },
      // A fully successful Purge empties the Selection; failed Chats stay selected.
      onFinished: (deletedIds) => setSelection(without(selection, deletedIds)),
    });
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
    publish({ phase: 'ready', ...loaded, selectedIds: [...selection], selectionUnsaved, purge: purge!.state });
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
      // Each Workspace has its own saved Selection; IDs no longer listed are dropped.
      const current =
        loaded?.workspace.id === workspace.id
          ? selection
          : await store.load(a.platform, workspace.id).catch(() => emptySelection);
      if (stale()) return;
      loaded = { platformName, workspace, chats: list.chats, openChatId: a.currentOpenChatId() };
      setSelection(keepListed(current, list.chats));
      publishReady();
    } catch (e) {
      if (stale()) return;
      const failure = isAdapterFailure(e) ? e : undefined;
      if (failure?.details.loggedOut) return publish({ phase: 'loggedOut', platformName });
      publish({
        phase: 'error',
        platformName,
        message: loadErrorMessage(platformName, failure),
        failure: failure && { kind: failure.kind, details: failure.details },
      });
    }
  }

  /** Leaving a finished Purge: the deleted Chats leave the list. */
  function dropDeleted(): boolean {
    const p = purge?.state;
    if ((p?.state !== 'summary' && p?.state !== 'halted') || !loaded) return false;
    const gone = new Set(deletedIds(p.statuses));
    loaded = { ...loaded, chats: loaded.chats.filter((c) => !gone.has(c.id)) };
    return true;
  }

  /** Commands that change the list or the Selection: never under a Purge in progress (the panel just rejoins it). */
  const ONLY_WHEN_IDLE: ReadonlySet<PanelCommand['type']> = new Set([
    'chattidy/load',
    'chattidy/toggleChat',
    'chattidy/selectMany',
    'chattidy/clearSelection',
    'chattidy/requestPurge',
  ]);

  function handle(command: PanelCommand) {
    // Off a Platform there is nothing to do; the answer still carries the view.
    if (!adapter || !purge) return;
    if (ONLY_WHEN_IDLE.has(command.type) && purge.state.state !== 'idle') return;
    switch (command.type) {
      case 'chattidy/load':
        void load(adapter);
        return;
      case 'chattidy/getView':
        return;
      case 'chattidy/toggleChat':
        if (!loaded?.chats.some((c) => c.id === command.id)) return;
        setSelection(toggle(selection, command.id));
        return publishReady();
      case 'chattidy/selectMany':
        if (!loaded) return;
        setSelection(addListed(selection, command.ids, loaded.chats));
        return publishReady();
      case 'chattidy/clearSelection':
        setSelection(emptySelection);
        return publishReady();
      case 'chattidy/requestPurge':
        if (!loaded) return;
        // The user may have opened another Chat since listing: the warning reads the tab now.
        loaded = { ...loaded, openChatId: adapter.currentOpenChatId() };
        // In list order, so the confirmation reads like the list.
        purge.request(loaded.workspace, loaded.chats.filter((c) => selection.has(c.id)).map((c) => c.id));
        return;
      case 'chattidy/cancelPurge':
        return purge.cancel();
      case 'chattidy/confirmPurge':
        void purge.confirm();
        return;
      case 'chattidy/undoPurge':
        return purge.undo();
      case 'chattidy/dismissSummary':
        if (!dropDeleted()) return;
        return purge.dismiss();
      case 'chattidy/retryFailed':
        if (purge.state.state !== 'summary' || !dropDeleted()) return;
        void purge.retryFailed();
        return;
      case 'chattidy/reloadPage':
        return reloadPage();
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
