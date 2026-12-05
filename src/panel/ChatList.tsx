import { useId, useMemo, useRef, useState } from 'react';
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
  /**
   * Set while a Purge runs or is summarised: its Chats are locked and Delete
   * is hidden; the rest can be ticked into the next Selection.
   */
  statuses?: PurgeStatuses;
}

/** The filters, the Selection bar and the visible list. Filters only change what is visible. */
export function ChatBrowser({ chats, selectedIds, send, statuses }: ChatBrowserProps) {
  const [filter, setFilter] = useState<ChatFilter>(noFilter);
  // A Chat leaves the list once the Purge has deleted it.
  const listed = useMemo(
    () => (statuses ? chats.filter((c) => statuses[c.id] !== 'deleted') : chats),
    [chats, statuses],
  );
  const visible = useMemo(() => visibleChats(listed, filter), [listed, filter]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  // The last-clicked row: one end of a shift-click range.
  const anchor = useRef<string | null>(null);
  const tick = (id: string, shiftKey: boolean) => {
    const from = anchor.current === null ? -1 : visible.findIndex((c) => c.id === anchor.current);
    const to = visible.findIndex((c) => c.id === id);
    anchor.current = id;
    if (!shiftKey || from < 0 || to < 0 || from === to) return send({ type: 'chattidy/toggleChat', id });
    const range = visible.slice(Math.min(from, to), Math.max(from, to) + 1);
    send({ type: 'chattidy/selectMany', ids: range.map((c) => c.id) });
  };
  return (
    <>
      <FilterBar chats={listed} filter={filter} onChange={setFilter} />
      <p>
        {visible.length === listed.length
          ? `${count.format(listed.length)} Chats`
          : `Showing ${count.format(visible.length)} of ${count.format(listed.length)} Chats`}
      </p>
      <SelectionBar
        selected={selectedIds.length}
        visibleIds={visible.map((c) => c.id)}
        send={send}
        canDelete={statuses === undefined}
      />
      <ChatList chats={visible} selected={selected} onTick={tick} statuses={statuses} />
    </>
  );
}

export function SelectionBar({
  selected,
  visibleIds,
  send,
  canDelete,
}: {
  selected: number;
  /** The visible Chats, in list order: what "Select all visible" adds. */
  visibleIds: string[];
  send: SendCommand;
  /** False while a Purge is under way: one Purge at a time. */
  canDelete: boolean;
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
      {canDelete && (
        <button
          type="button"
          className="danger"
          onClick={() => send({ type: 'chattidy/requestPurge' })}
          disabled={selected === 0}
        >
          Delete
        </button>
      )}
    </div>
  );
}

export interface ChatListProps {
  chats: Chat[];
  selected: ReadonlySet<string>;
  /** A row's tick box was clicked, with or without Shift held. */
  onTick: (id: string, shiftKey: boolean) => void;
  /** Each purged Chat's status while a Purge runs or is summarised; those Chats can't be ticked. */
  statuses?: PurgeStatuses;
}

export function ChatList({ chats, selected, onTick, statuses }: ChatListProps) {
  return (
    <ul className="chats">
      {chats.map((c) => (
        <ChatRow
          key={c.id}
          chat={c}
          checked={selected.has(c.id)}
          locked={statuses?.[c.id] !== undefined}
          status={statuses?.[c.id]}
          onTick={onTick}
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
  onTick,
}: {
  chat: Chat;
  checked: boolean;
  locked: boolean;
  status: ChatPurgeStatus | undefined;
  onTick: ChatListProps['onTick'];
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
          onChange={(e) => onTick(chat.id, (e.nativeEvent as MouseEvent).shiftKey === true)}
        />
        <span id={titleId}>{title}</span>
      </label>
      {chat.isProtected && (
        <span className="badge protected" title="Starred or pinned on the Platform">
          Protected
        </span>
      )}
      <time dateTime={chat.updatedAt}>{chat.updatedAt.slice(0, 10)}</time>
      {chat.project && <span className="project">{chat.project.name}</span>}
      {status && <span className={`status status-${status}`}>{STATUS_LABEL[status]}</span>}
    </li>
  );
}
