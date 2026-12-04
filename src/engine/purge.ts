import { isAdapterFailure, type PlatformAdapter, type Workspace } from '../platforms/adapter';

/**
 * The Purge engine: a state machine for one confirmed run that deletes a
 * Selection.
 *
 *   idle → confirming → running → summary → idle
 *              ↓
 *            idle (cancel)
 *
 *   running → reconciling → summary   (after any failure: re-list the Platform)
 *
 * The spec adds `countdown` between confirming and running, and `halted`;
 * each is one more PurgeState variant and transition here.
 */

export type ChatPurgeStatus = 'waiting' | 'deleted' | 'failed';

export type PurgeStatuses = Record<string, ChatPurgeStatus>;

export type PurgeState =
  | { state: 'idle' }
  /** Waiting for the user to confirm deleting `ids`. */
  | { state: 'confirming'; ids: string[] }
  | { state: 'running'; statuses: PurgeStatuses }
  /** Re-listing the Platform to learn which Chats really went. */
  | { state: 'reconciling'; statuses: PurgeStatuses }
  | { state: 'summary'; statuses: PurgeStatuses };

export interface PurgeHooks {
  /** Every transition and progress step (send it to the panel and background). */
  onChange(state: PurgeState): void;
  /** Once deleting is over, just before the summary: the Chats now gone. */
  onFinished(deletedIds: string[]): void;
}

export interface PurgeMachine {
  readonly state: PurgeState;
  /** idle → confirming. */
  request(workspace: Workspace, ids: string[]): void;
  /** confirming → idle; nothing is deleted. */
  cancel(): void;
  /** confirming → running → summary. Resolves once the summary is reached. */
  confirm(): Promise<void>;
  /** summary → idle. */
  dismiss(): void;
}

export function createPurge(adapter: PlatformAdapter, hooks: PurgeHooks): PurgeMachine {
  let state: PurgeState = { state: 'idle' };
  let workspace: Workspace | null = null;

  const go = (next: PurgeState) => {
    state = next;
    hooks.onChange(state);
  };

  async function run(ws: Workspace, ids: string[]) {
    const statuses: PurgeStatuses = Object.fromEntries(ids.map((id) => [id, 'waiting' as const]));
    go({ state: 'running', statuses: { ...statuses } });
    const { batchSize } = adapter.purgeProfile;
    let anyFailed = false;
    // Fixed pacing (ADR-0003): batches back to back, no artificial delay.
    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize);
      try {
        for (const outcome of await adapter.deleteChats(ws, batch)) {
          // NotFound counts as already deleted.
          const gone = outcome.ok || outcome.failure.kind === 'NotFound';
          if (outcome.id in statuses) statuses[outcome.id] = gone ? 'deleted' : 'failed';
        }
      } catch (e) {
        if (!isAdapterFailure(e)) throw e;
        for (const id of batch) statuses[id] = 'failed';
      }
      for (const id of batch) if (statuses[id] === 'waiting') statuses[id] = 'failed';
      if (batch.some((id) => statuses[id] === 'failed')) anyFailed = true;
      go({ state: 'running', statuses: { ...statuses } });
    }
    if (anyFailed) await reconcile(ws, ids, statuses);
    hooks.onFinished(ids.filter((id) => statuses[id] === 'deleted'));
    go({ state: 'summary', statuses: { ...statuses } });
  }

  /**
   * A failed request can still have deleted part of its batch (Claude's
   * delete_many has returned 500 after deleting some), so the Platform's own
   * list decides: a Chat still listed failed, a Chat gone was deleted.
   */
  async function reconcile(ws: Workspace, ids: string[], statuses: PurgeStatuses) {
    go({ state: 'reconciling', statuses: { ...statuses } });
    let listed: Set<string>;
    try {
      listed = new Set((await adapter.listChats(ws)).chats.map((c) => c.id));
    } catch (e) {
      if (!isAdapterFailure(e)) throw e;
      return; // Keep what the delete answers said.
    }
    for (const id of ids) statuses[id] = listed.has(id) ? 'failed' : 'deleted';
  }

  return {
    get state() {
      return state;
    },
    request(ws, ids) {
      if (state.state !== 'idle' || ids.length === 0) return;
      workspace = ws;
      go({ state: 'confirming', ids: [...ids] });
    },
    cancel() {
      if (state.state !== 'confirming') return;
      workspace = null;
      go({ state: 'idle' });
    },
    async confirm() {
      if (state.state !== 'confirming' || !workspace) return;
      await run(workspace, state.ids);
    },
    dismiss() {
      if (state.state !== 'summary') return;
      workspace = null;
      go({ state: 'idle' });
    },
  };
}
