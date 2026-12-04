import type { ChromeLike } from '../chrome/chrome-like';
import type { Chat } from '../platforms/adapter';
import { useEngineView, type PanelState } from './use-engine-view';

const count = new Intl.NumberFormat('en-US');

export function Panel({ chrome }: { chrome: ChromeLike }) {
  const state = useEngineView(chrome);
  return <main className="panel">{body(state)}</main>;
}

function body(state: PanelState) {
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
      return <p role="alert">{view.message}</p>;
    case 'ready':
      return (
        <>
          <h1>{view.workspace.name}</h1>
          {view.chats.length === 0 ? (
            <p>No Chats in this Workspace.</p>
          ) : (
            <>
              <p>{count.format(view.chats.length)} Chats</p>
              <ul className="chats">
                {view.chats.map((c) => (
                  <ChatRow key={c.id} chat={c} />
                ))}
              </ul>
            </>
          )}
        </>
      );
  }
}

function OpenPlatform() {
  return <p>Open chatgpt.com or claude.ai to use ChatTidy.</p>;
}

function ChatRow({ chat }: { chat: Chat }) {
  return (
    <li className="chat">
      <span className="title">{chat.title || 'Untitled'}</span>
      <time dateTime={chat.updatedAt}>{chat.updatedAt.slice(0, 10)}</time>
      {chat.project && <span className="project">{chat.project.name}</span>}
    </li>
  );
}
