import type { Chat } from '../platforms/adapter';
import type { SendCommand } from './use-engine-view';

/** The confirmation screen: the selected titles and the total, before anything is deleted. */

const count = new Intl.NumberFormat('en-US');

export function chatsLabel(n: number) {
  return `${count.format(n)} ${n === 1 ? 'chat' : 'chats'}`;
}

export function ConfirmView({
  chats,
  ids,
  openChatId,
  send,
}: {
  chats: Chat[];
  ids: string[];
  /** The Chat open in the Platform tab, if any. */
  openChatId: string | null;
  send: SendCommand;
}) {
  const byId = new Map(chats.map((c) => [c.id, c]));
  const protectedCount = ids.filter((id) => byId.get(id)?.isProtected).length;
  return (
    <section role="dialog" aria-labelledby="confirm-title" className="confirm">
      <h2 id="confirm-title">Delete {chatsLabel(ids.length)}?</h2>
      {openChatId !== null && ids.includes(openChatId) && (
        <p className="warning">Includes the chat you have open</p>
      )}
      {protectedCount > 0 && (
        <p className="warning">
          Includes {count.format(protectedCount)} Protected {protectedCount === 1 ? 'Chat' : 'Chats'}
        </p>
      )}
      <ul className="confirm-titles">
        {ids.map((id) => (
          <li key={id}>{byId.get(id)?.title || 'Untitled'}</li>
        ))}
      </ul>
      <div className="actions">
        <button type="button" onClick={() => send({ type: 'chattidy/cancelPurge' })}>
          Cancel
        </button>
        <button type="button" className="danger" onClick={() => send({ type: 'chattidy/confirmPurge' })}>
          Delete {chatsLabel(ids.length)}
        </button>
      </div>
    </section>
  );
}

/** After confirming: the seconds left before the first delete request, with Undo. */
export function CountdownView({ ids, secondsLeft, send }: { ids: string[]; secondsLeft: number; send: SendCommand }) {
  return (
    <section className="confirm" aria-label="Undo countdown">
      <p role="timer" aria-live="polite">
        Deleting {chatsLabel(ids.length)} in {secondsLeft}…
      </p>
      <div className="actions">
        <button type="button" onClick={() => send({ type: 'chattidy/undoPurge' })}>
          Undo
        </button>
      </div>
    </section>
  );
}
