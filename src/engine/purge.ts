import {
  AdapterFailure,
  isAdapterFailure,
  type AdapterFailureKind,
  type FailureDetails,
  type PlatformAdapter,
  type Workspace,
} from '../platforms/adapter';
import { deleteAdaptively, deleteInBatches, type DeleteAnswer, type DeleteRun } from './pacing';

/**
 * The Purge engine: a state machine for one confirmed run that deletes a
 * Selection.
 *
 *   idle → confirming → countdown → running → summary → idle
 *              ↓            ↓
 *            idle (cancel)  idle (undo)
 *
 *   running → reconciling → summary   (after any failure: re-list the Platform)
 *   running → halted → idle            (ApiChanged: stop, no further request)
 *   running → reconciling → halted     (RateLimited too often in a row)
 *   summary → countdown → running …    (Retry failed: a new Purge of the failed Chats;
 *                                       the countdown's Undo is its safety net)
 */

/** Seconds between confirming and the first delete request; Undo is offered meanwhile. */
export const UNDO_SECONDS = 5;

export type ChatPurgeStatus = 'waiting' | 'deleted' | 'failed';

export type PurgeStatuses = Record<string, ChatPurgeStatus>;

export type PurgeState =
  | { state: 'idle' }
  /** Waiting for the user to confirm deleting `ids`. */
  | { state: 'confirming'; ids: string[] }
  /** Confirmed; deleting starts when `secondsLeft` reaches 0 unless undone. */
  | { state: 'countdown'; ids: string[]; secondsLeft: number }
  /**
   * `etaMs`: estimated time left, under adaptive pacing only (null until the
   * first answer); absent under fixed pacing.
   */
  | { state: 'running'; statuses: PurgeStatuses; etaMs?: number | null }
  /** Re-listing the Platform to learn which Chats really went. */
  | { state: 'reconciling'; statuses: PurgeStatuses }
  | { state: 'summary'; statuses: PurgeStatuses }
  /**
   * Stopped on a failure that makes going on unsafe: ApiChanged (nothing more
   * is sent), or RateLimited too often in a row (re-listed first, as after any failure).
   */
  | { state: 'halted'; statuses: PurgeStatuses; failure: HaltFailure };

/** Plain data (it crosses extension messaging): never holds Chat titles. */
export interface HaltFailure {
  kind: AdapterFailureKind;
  details: FailureDetails;
}

/** Chats answered so far (deleted or failed), of all in the Purge. */
export function tally(statuses: PurgeStatuses) {
  const all = Object.values(statuses);
  const deleted = all.filter((s) => s === 'deleted').length;
  const failed = all.filter((s) => s === 'failed').length;
  return { total: all.length, deleted, failed, done: deleted + failed };
}

/** The Chats a Purge has deleted so far. */
export function deletedIds(statuses: PurgeStatuses): string[] {
  return Object.keys(statuses).filter((id) => statuses[id] === 'deleted');
}

/** What a halted Purge tells the user (panel and notification). */
export function haltMessage(platformName: string, { kind, details }: HaltFailure): string {
  if (kind === 'RateLimited') return `${platformName} is limiting requests. Try again later.`;
  if (details.loggedOut) return `You've been logged out of ${platformName}. Log in and start the Purge again.`;
  return `${platformName} changed something ChatTidy relies on. Nothing else was deleted. Check for an update.`;
}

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
  /**
   * confirming → countdown → running → summary. Resolves at the summary, or on
   * undo. The Chat open in the Platform tab at this moment is deleted last,
   * since deleting it makes the Platform close it and maybe reload.
   */
  confirm(): Promise<void>;
  /** countdown → idle; nothing is deleted. */
  undo(): void;
  /** summary or halted → idle. */
  dismiss(): void;
  /**
   * summary → countdown → running → summary: a new Purge of only the failed
   * Chats, without asking again (Undo stays available). Resolves like `confirm`.
   */
  retryFailed(): Promise<void>;
}

export function createPurge(adapter: PlatformAdapter, hooks: PurgeHooks): PurgeMachine {
  let state: PurgeState = { state: 'idle' };
  let workspace: Workspace | null = null;
  let stopCountdown: (() => void) | null = null;

  const go = (next: PurgeState) => {
    state = next;
    hooks.onChange(state);
  };

  /** Ticks the countdown once a second; true when it ran out, false when undone. */
  function countDown(ids: string[]): Promise<boolean> {
    return new Promise((resolve) => {
      let secondsLeft = UNDO_SECONDS;
      go({ state: 'countdown', ids, secondsLeft });
      const timer = setInterval(() => {
        secondsLeft -= 1;
        if (secondsLeft > 0) return go({ state: 'countdown', ids, secondsLeft });
        clearInterval(timer);
        stopCountdown = null;
        resolve(true);
      }, 1000);
      stopCountdown = () => {
        clearInterval(timer);
        stopCountdown = null;
        resolve(false);
      };
    });
  }

  /** Counts down, then deletes `ids` unless undone. */
  async function start(ws: Workspace, ids: string[]) {
    // The open Chat goes last, so it is in the final delete request.
    const openChat = adapter.currentOpenChatId();
    const order = [...ids.filter((id) => id !== openChat), ...ids.filter((id) => id === openChat)];
    if (await countDown(ids)) await run(ws, order);
  }

  async function run(ws: Workspace, ids: string[]) {
    const statuses: PurgeStatuses = Object.fromEntries(ids.map((id) => [id, 'waiting' as const]));
    const deleting: DeleteRun = {
      ids,
      statuses,
      deleteBatch: (batch) => deleteBatch(ws, batch),
      progress: (etaMs) =>
        go({ state: 'running', statuses: { ...statuses }, ...(etaMs !== undefined ? { etaMs } : {}) }),
    };
    const { pacing, batchSize } = adapter.purgeProfile;
    const { halt, anyFailed } =
      pacing.kind === 'adaptive' ? await deleteAdaptively(deleting, pacing) : await deleteInBatches(deleting, batchSize);
    // Chats never sent stay undeleted.
    for (const id of ids) if (statuses[id] === 'waiting') statuses[id] = 'failed';
    // After a failure the Platform's own list decides; but after ApiChanged
    // nothing more is sent, not even a re-list.
    const relist = halt ? halt.kind !== 'ApiChanged' : anyFailed;
    if (relist) await reconcile(ws, ids, statuses);
    hooks.onFinished(deletedIds(statuses));
    go(
      halt
        ? { state: 'halted', statuses: { ...statuses }, failure: { kind: halt.kind, details: { ...halt.details } } }
        : { state: 'summary', statuses: { ...statuses } },
    );
  }

  /** One delete call, answered per Chat; a failure of the whole call answers each of its Chats. */
  async function deleteBatch(ws: Workspace, ids: string[]): Promise<Map<string, DeleteAnswer>> {
    try {
      const outcomes = await adapter.deleteChats(ws, ids);
      return new Map(outcomes.map((o) => [o.id, o.ok ? null : o.failure]));
    } catch (e) {
      if (!isAdapterFailure(e)) throw e;
      // A whole call answering 404 says nothing about each Chat, so it never counts as deleted.
      const failure = e.kind === 'NotFound' ? AdapterFailure.transient(e.details) : e;
      return new Map(ids.map((id) => [id, failure]));
    }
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
      await start(workspace, state.ids);
    },
    undo() {
      if (state.state !== 'countdown') return;
      stopCountdown?.();
      workspace = null;
      go({ state: 'idle' });
    },
    dismiss() {
      if (state.state !== 'summary' && state.state !== 'halted') return;
      workspace = null;
      go({ state: 'idle' });
    },
    async retryFailed() {
      if (state.state !== 'summary' || !workspace) return;
      const { statuses } = state;
      const failed = Object.keys(statuses).filter((id) => statuses[id] === 'failed');
      if (failed.length > 0) await start(workspace, failed);
    },
  };
}
