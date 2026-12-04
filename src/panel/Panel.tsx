import type { ChromeLike } from '../chrome/chrome-like';
import { ChatBrowser } from './ChatList';
import { ConfirmView, CountdownView } from './ConfirmView';
import { CopyErrorDetails, PurgeHalted, PurgeProgress, PurgeReconciling, PurgeSummary } from './PurgeView';
import { useEngineView, type PanelState, type SendCommand } from './use-engine-view';

const count = new Intl.NumberFormat('en-US');

export function Panel({ chrome }: { chrome: ChromeLike }) {
  const { state, send } = useEngineView(chrome);
  return <main className="panel">{body(state, send)}</main>;
}

function body(state: PanelState, send: SendCommand) {
  if (state.kind === 'connecting') return <p role="status">Connecting…</p>;
  if (state.kind === 'noPlatformTab') return <OpenPlatform />;
  if (state.kind === 'reloadTab') return <p>Reload this tab to start ChatTidy.</p>;

  const { view } = state;
  switch (view.phase) {
    case 'detecting':
      return <p role="status">Connecting…</p>;
    case 'unsupported':
      return <OpenPlatform />;
    case 'loggedOut':
      return <p>Log in to {view.platformName} first, then reopen ChatTidy.</p>;
    case 'loading':
      return (
        <>
          {view.workspace && <h1>{view.workspace.name}</h1>}
          <p role="status">Loading… {count.format(view.loaded)} Chats</p>
        </>
      );
    case 'error':
      return (
        <>
          <p role="alert">{view.message}</p>
          {view.failure && (
            <div className="actions">
              <CopyErrorDetails platformName={view.platformName} failure={view.failure} />
            </div>
          )}
        </>
      );
    case 'ready': {
      const { purge } = view;
      if (purge.state === 'confirming')
        return <ConfirmView chats={view.chats} ids={purge.ids} openChatId={view.openChatId} send={send} />;
      if (purge.state === 'countdown')
        return <CountdownView ids={purge.ids} secondsLeft={purge.secondsLeft} send={send} />;
      const statuses = 'statuses' in purge ? purge.statuses : undefined;
      return (
        <>
          <h1>{view.workspace.name}</h1>
          {view.selectionUnsaved && <p className="hint">Couldn&apos;t save your Selection.</p>}
          {purge.state === 'running' && <PurgeProgress statuses={purge.statuses} etaMs={purge.etaMs} />}
          {purge.state === 'reconciling' && <PurgeReconciling />}
          {purge.state === 'halted' && (
            <PurgeHalted platformName={view.platformName} failure={purge.failure} send={send} />
          )}
          {purge.state === 'summary' && (
            <PurgeSummary platformName={view.platformName} statuses={purge.statuses} send={send} />
          )}
          {view.chats.length === 0 ? (
            <p>No Chats in this Workspace.</p>
          ) : (
            <ChatBrowser chats={view.chats} selectedIds={view.selectedIds} send={send} statuses={statuses} />
          )}
        </>
      );
    }
  }
}

function OpenPlatform() {
  return <p>Open chatgpt.com or claude.ai to use ChatTidy.</p>;
}
