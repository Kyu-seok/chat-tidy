import { useId } from 'react';
import type { ChatPurgeStatus, PurgeStatuses } from '../engine/purge';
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
      <button
        type="button"
        className="danger"
        onClick={() => send({ type: 'chattidy/requestPurge' })}
        disabled={selected === 0}
      >
        Delete
      </button>
    </div>
  );
}

export interface ChatListProps {
  chats: Chat[];
  selected: ReadonlySet<string>;
  send: SendCommand;
  /** Each purged Chat's status while a Purge runs or is summarised; ticking is locked then. */
  statuses?: PurgeStatuses;
}

export function ChatList({ chats, selected, send, statuses }: ChatListProps) {
  return (
    <ul className="chats">
      {chats.map((c) => (
        <ChatRow
          key={c.id}
          chat={c}
          checked={selected.has(c.id)}
          locked={statuses !== undefined}
          status={statuses?.[c.id]}
          send={send}
        />
      ))}
    </ul>
  );
}

const STATUS_LABEL: Record<ChatPurgeStatus, string> = { waiting: 'Waiting', deleted: 'Deleted', failed: 'Failed' };

function ChatRow({
  chat,
  checked,
  locked,
  status,
  send,
}: {
  chat: Chat;
  checked: boolean;
  locked: boolean;
  status: ChatPurgeStatus | undefined;
  send: SendCommand;
}) {
  const titleId = useId();
  const title = chat.title || 'Untitled';
  return (
    <li className="chat" aria-labelledby={titleId}>
      <label className="title">
        <input
          type="checkbox"
          checked={checked}
          disabled={locked}
          onChange={() => send({ type: 'chattidy/toggleChat', id: chat.id })}
        />
        <span id={titleId}>{title}</span>
      </label>
      <time dateTime={chat.updatedAt}>{chat.updatedAt.slice(0, 10)}</time>
      {chat.project && <span className="project">{chat.project.name}</span>}
      {status && <span className={`status status-${status}`}>{STATUS_LABEL[status]}</span>}
    </li>
  );
}
