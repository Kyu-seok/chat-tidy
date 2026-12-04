import type { Chat, Project } from '../platforms/adapter';

/**
 * Filters over the loaded Chat list. They decide only what is visible; the
 * Selection is untouched by them.
 */
export interface ChatFilter {
  /** Case-insensitive substring of the title. */
  title: string;
  /** `YYYY-MM-DD` (UTC, as the list shows it): only Chats last updated strictly after this day. */
  updatedAfter: string;
  /** `YYYY-MM-DD` (UTC): only Chats last updated strictly before this day. */
  updatedBefore: string;
  /** `include`: only Chats in a chosen Project; `exclude`: every Chat not in one. */
  projectMode: 'any' | 'include' | 'exclude';
  /** IDs of the chosen Projects. */
  projectIds: readonly string[];
}

export const noFilter: ChatFilter = {
  title: '',
  updatedAfter: '',
  updatedBefore: '',
  projectMode: 'any',
  projectIds: [],
};

export function visibleChats(chats: readonly Chat[], filter: ChatFilter): Chat[] {
  const title = filter.title.trim().toLowerCase();
  const { updatedAfter: after, updatedBefore: before, projectMode } = filter;
  const chosen = new Set(filter.projectIds);
  return chats.filter((c) => {
    if (title && !c.title.toLowerCase().includes(title)) return false;
    const day = c.updatedAt.slice(0, 10);
    if (after && !(day > after)) return false;
    if (before && !(day < before)) return false;
    const inChosen = c.project !== null && chosen.has(c.project.id);
    if (projectMode === 'include' && !inChosen) return false;
    if (projectMode === 'exclude' && inChosen) return false;
    return true;
  });
}

/** The Projects the Chats belong to, each once, by name. */
export function projectsOf(chats: readonly Chat[]): Project[] {
  const byId = new Map<string, Project>();
  for (const c of chats) if (c.project) byId.set(c.project.id, c.project);
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}
