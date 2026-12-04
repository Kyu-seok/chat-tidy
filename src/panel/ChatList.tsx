import type { Chat } from '../platforms/adapter';
import type { SendCommand } from './use-engine-view';

/** The Chat list with its tick boxes, and the bar showing the Selection. */

const count = new Intl.NumberFormat('en-US');

export function SelectionBar({ selected, send }: { selected: number; send: SendCommand }) {
  return (
    <div className="selection-bar">
      <span>{count.format(selected)} selected</span>
      <button type="button" onClick={() => send({ type: 'chattidy/clearSelection' })} disabled={selected === 0}>
        Clear
      </button>
    </div>
  );
}

export function ChatList({
  chats,
  selected,
  send,
}: {
  chats: Chat[];
  selected: ReadonlySet<string>;
  send: SendCommand;
}) {
  return (
    <ul className="chats">
      {chats.map((c) => (
        <ChatRow key={c.id} chat={c} checked={selected.has(c.id)} send={send} />
      ))}
    </ul>
  );
}

function ChatRow({ chat, checked, send }: { chat: Chat; checked: boolean; send: SendCommand }) {
  const title = chat.title || 'Untitled';
  return (
    <li className="chat">
      <label className="title">
        <input
          type="checkbox"
          checked={checked}
          onChange={() => send({ type: 'chattidy/toggleChat', id: chat.id })}
        />
        <span>{title}</span>
      </label>
      <time dateTime={chat.updatedAt}>{chat.updatedAt.slice(0, 10)}</time>
      {chat.project && <span className="project">{chat.project.name}</span>}
    </li>
  );
}
