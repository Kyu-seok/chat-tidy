import type { ChromeLike } from '../chrome/chrome-like';
import type { PlatformId } from '../platforms/adapter';
import { emptySelection, type Selection } from './selection';

/**
 * Saved Selections, one per (Platform, Workspace), in extension local storage.
 * They outlive the panel and the Platform tab, so a reload or an interrupted
 * Purge picks up where it left off. An empty Selection is not kept.
 */
export interface SelectionStore {
  load(platform: PlatformId, workspaceId: string): Promise<Selection>;
  save(platform: PlatformId, workspaceId: string, selection: Selection): Promise<void>;
}

const keyFor = (platform: PlatformId, workspaceId: string) => `selection:${platform}:${workspaceId}`;

export function createSelectionStore(storage: ChromeLike['storage']['local']): SelectionStore {
  return {
    async load(platform, workspaceId) {
      const key = keyFor(platform, workspaceId);
      const saved = (await storage.get(key))[key];
      return Array.isArray(saved) ? new Set(saved.filter((id): id is string => typeof id === 'string')) : emptySelection;
    },
    async save(platform, workspaceId, selection) {
      const key = keyFor(platform, workspaceId);
      await (selection.size === 0 ? storage.remove(key) : storage.set({ [key]: [...selection] }));
    },
  };
}
