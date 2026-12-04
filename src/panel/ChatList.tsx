import { useId, useMemo, useState } from 'react';
import type { ChatPurgeStatus, PurgeStatuses } from '../engine/purge';
import type { Chat } from '../platforms/adapter';
import { noFilter, visibleChats, type ChatFilter } from '../selection/filter';
import { FilterBar } from './FilterBar';
import type { SendCommand } from './use-engine-view';

/** The Chat list with its tick boxes, its filters, and the bar showing the Selection. */

const count = new Intl.NumberFormat('en-US');

export interface ChatBrowserProps {
  chats: Chat[];
  selectedIds: string[];
  send: SendCommand;
  /** Set while a Purge runs or is summarised: ticking is locked and the Selection bar hidden. */
  statuses?: PurgeStatuses;
}

/** The filters, the Selection bar and the visible list. Filters only change what is visible. */
export function ChatBrowser({ chats, selectedIds, send, statuses }: ChatBrowserProps) {
  const [filter, setFilter] = useState<ChatFilter>(noFilter);
  const visible = useMemo(() => visibleChats(chats, filter), [chats, filter]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  return (
    <>
      <FilterBar chats={chats} filter={filter} onChange={setFilter} />
      <p>
        {visible.length === chats.length
          ? `${count.format(chats.length)} Chats`
          : `Showing ${count.format(visible.length)} of ${count.format(chats.length)} Chats`}
      </p>
      {statuses === undefined && <SelectionBar selected={selectedIds.length} visibleIds={visible.map((c) => c.id)} send={send} />}
      <ChatList chats={visible} selected={selected} send={send} statuses={statuses} />
    </>
  );
}

export function SelectionBar({
  selected,
  visibleIds,
  send,
}: {
  selected: number;
  /** The visible Chats, in list order: what "Select all visible" adds. */
  visibleIds: string[];
  send: SendCommand;
}) {
  return (
    <div className="selection-bar">
      <span>{count.format(selected)} selected</span>
      <button
        type="button"
        onClick={() => send({ type: 'chattidy/selectMany', ids: visibleIds })}
        disabled={visibleIds.length === 0}
      >
        Select all visible
      </button>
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
