import type { Chat } from '../platforms/adapter';

/**
 * The Selection: the set of Chat IDs the user has marked for deletion.
 * Pure rules, no storage or messaging; the engine holds the current value.
 */
export type Selection = ReadonlySet<string>;

export const emptySelection: Selection = new Set();

/** Ticking one Chat works on any Chat, Protected or not. */
export function toggle(selection: Selection, id: string): Selection {
  const next = new Set(selection);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Drops IDs of Chats that are no longer listed. */
export function keepListed(selection: Selection, chats: readonly Chat[]): Selection {
  const listed = new Set(chats.map((c) => c.id));
  return new Set([...selection].filter((id) => listed.has(id)));
}

export function without(selection: Selection, ids: Iterable<string>): Selection {
  const next = new Set(selection);
  for (const id of ids) next.delete(id);
  return next;
}

/** Bulk selection: adds the IDs that belong to listed Chats, skipping Protected ones. */
export function addListed(selection: Selection, ids: Iterable<string>, chats: readonly Chat[]): Selection {
  const listed = new Set(chats.filter((c) => !c.isProtected).map((c) => c.id));
  const next = new Set(selection);
  for (const id of ids) if (listed.has(id)) next.add(id);
  return next;
}
