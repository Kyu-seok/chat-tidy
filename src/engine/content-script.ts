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
import { logRequests, type DevLog } from '../dev-log';
import { isPanelCommand, type EngineStarted, type EngineView, type PanelCommand, type SequencedView } from './protocol';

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
  /** The live build's log (src/dev-log.ts): each Platform request is logged. */
  devLog?: DevLog;
}

/** The loaded Workspace: what the `ready` view shows. */
interface Loaded {
  platformName: string;
  workspace: Workspace;
  chats: Chat[];
  openChatId: string | null;
}

export function startContentScript({ chrome, page, request, reloadPage, devLog }: ContentScriptDeps): { stop(): void } {
  const adapter = adapterForPage(page, devLog ? logRequests(request, devLog) : request);
  let view: EngineView = adapter ? { phase: 'detecting' } : { phase: 'unsupported' };
  let loaded: Loaded | null = null;
  let selection: Selection = emptySelection;
  /** The Chats the current Purge owns, from confirming until it ends or is undone. */
  let owned: Selection = emptySelection;
  const store = createSelectionStore(chrome.storage.local);
  /** The last save failed (e.g. storage full): the panel says so. */
  let selectionUnsaved = false;
  let saves = 0;
  /**
   * Saves the Selection plus the owned Chats not yet deleted, so a Purge cut
   * short (the tab closes or reloads) leaves exactly its undeleted Chats selected.
   */
  const save = () => {
    if (!adapter || !loaded) return;
    const n = ++saves;
    const current = purge?.state;
    const gone = current && 'statuses' in current ? deletedIds(current.statuses) : [];
    const saving = new Set([...selection, ...without(owned, gone)]);
    void store.save(adapter.platform, loaded.workspace.id, saving).then(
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
    save();
  };
  /** The Purge takes `ids` out of the Selection. */
  const own = (ids: Iterable<string>) => {
    owned = new Set(ids);
    setSelection(without(selection, owned));
  };
  /** The Purge lets go of its Chats; the ones in `back` return to the Selection. */
  const release = (back: Iterable<string>) => {
    owned = emptySelection;
    setSelection(new Set([...selection, ...back]));
  };
  const purge: PurgeMachine | null =
    adapter &&
    createPurge(adapter, {
      onChange: (state) => {
        // Saved as each batch lands.
        if (state.state === 'running') save();
        publishReady();
      },
      // Failed Chats return to the Selection (the panel keeps them locked until dismissed).
      onFinished: (gone) => release(without(owned, gone)),
    });
  let generation = 0;
  /** This start of the content script; a reload is a new engine. */
  const engine = crypto.randomUUID();
  let seq = 0;

  const publish = (next: EngineView) => {
    view = next;
    seq += 1;
    // Nobody listening (panel closed) is normal.
    chrome.runtime.sendMessage({ type: 'chattidy/view', engine, seq, view }).catch(() => {});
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

  /** Commands that reload the list or start a Purge: never while a Purge is under way (the panel just rejoins it). */
  const ONLY_WHEN_IDLE: ReadonlySet<PanelCommand['type']> = new Set(['chattidy/load', 'chattidy/requestPurge']);
  /** Commands that change the Selection: not while a Purge waits to be confirmed or counts down. */
  const SELECTING: ReadonlySet<PanelCommand['type']> = new Set([
    'chattidy/toggleChat',
    'chattidy/selectMany',
    'chattidy/clearSelection',
  ]);

  function handle(command: PanelCommand) {
    // Off a Platform there is nothing to do; the answer still carries the view.
    if (!adapter || !purge) return;
    const purgeState = purge.state;
    if (ONLY_WHEN_IDLE.has(command.type) && purgeState.state !== 'idle') return;
    if (SELECTING.has(command.type) && (purgeState.state === 'confirming' || purgeState.state === 'countdown')) return;
    switch (command.type) {
      case 'chattidy/load':
        void load(adapter);
        return;
      case 'chattidy/getView':
        return;
      case 'chattidy/toggleChat':
        if (!loaded?.chats.some((c) => c.id === command.id) || owned.has(command.id)) return;
        setSelection(toggle(selection, command.id));
        return publishReady();
      case 'chattidy/selectMany':
        if (!loaded) return;
        setSelection(addListed(selection, without(new Set(command.ids), owned), loaded.chats));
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
        if (purgeState.state !== 'confirming') return;
        own(purgeState.ids);
        void purge.confirm();
        return;
      case 'chattidy/undoPurge':
        if (purgeState.state !== 'countdown') return;
        release(owned);
        return purge.undo();
      case 'chattidy/dismissSummary':
        if (!dropDeleted()) return;
        return purge.dismiss();
      case 'chattidy/retryFailed': {
        if (purgeState.state !== 'summary' || !dropDeleted()) return;
        own(Object.keys(purgeState.statuses).filter((id) => purgeState.statuses[id] === 'failed'));
        void purge.retryFailed();
        return;
      }
      case 'chattidy/reloadPage':
        return reloadPage();
    }
  }

  const listener = (message: unknown, _sender: unknown, sendResponse: (r?: unknown) => void) => {
    if (!isPanelCommand(message)) return;
    handle(message);
    sendResponse({ engine, seq, view } satisfies SequencedView);
  };
  chrome.runtime.onMessage.addListener(listener);
  // A panel already open on this tab (it reloaded) reconnects; nobody listening is normal.
  chrome.runtime.sendMessage({ type: 'chattidy/started', engine } satisfies EngineStarted).catch(() => {});
  return { stop: () => chrome.runtime.onMessage.removeListener(listener) };
}
