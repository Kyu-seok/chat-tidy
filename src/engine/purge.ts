import {
  isAdapterFailure,
  type AdapterFailure,
  type AdapterFailureKind,
  type FailureDetails,
  type PlatformAdapter,
  type Workspace,
} from '../platforms/adapter';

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
 *   summary → confirming               (Retry failed: a new Purge of the failed Chats)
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
  | { state: 'running'; statuses: PurgeStatuses }
  /** Re-listing the Platform to learn which Chats really went. */
  | { state: 'reconciling'; statuses: PurgeStatuses }
  | { state: 'summary'; statuses: PurgeStatuses }
  /** Stopped on a failure that makes going on unsafe (ApiChanged). */
  | { state: 'halted'; statuses: PurgeStatuses; failure: HaltFailure };

/** Plain data (it crosses extension messaging): never holds Chat titles. */
export interface HaltFailure {
  kind: AdapterFailureKind;
  details: FailureDetails;
}

/** Failures after which no further request is sent. */
const halts = (f: AdapterFailure) => f.kind === 'ApiChanged';

export interface PurgeHooks {
  /** Every transition and progress step (send it to the panel and background). */
  onChange(state: PurgeState): void;
  /** Once deleting is over, just before the summary: the Chats now gone. */
  onFinished(deletedIds: string[]): void;
}

export interface PurgeMachine {
  readonly state: PurgeState;
  /**
   * idle → confirming. `openChatId` is the Chat open in the Platform tab: it is
   * deleted last, since deleting it makes the Platform close it and maybe reload.
   */
  request(workspace: Workspace, ids: string[], openChatId?: string | null): void;
  /** confirming → idle; nothing is deleted. */
  cancel(): void;
  /** confirming → countdown → running → summary. Resolves at the summary, or on undo. */
  confirm(): Promise<void>;
  /** countdown → idle; nothing is deleted. */
  undo(): void;
  /** summary or halted → idle. */
  dismiss(): void;
  /** summary → confirming, for a new Purge of only the failed Chats. */
  retryFailed(): void;
}

export function createPurge(adapter: PlatformAdapter, hooks: PurgeHooks): PurgeMachine {
  let state: PurgeState = { state: 'idle' };
  let workspace: Workspace | null = null;
  let openChat: string | null = null;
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

  async function run(ws: Workspace, ids: string[]) {
    const statuses: PurgeStatuses = Object.fromEntries(ids.map((id) => [id, 'waiting' as const]));
    go({ state: 'running', statuses: { ...statuses } });
    const { batchSize } = adapter.purgeProfile;
    let anyFailed = false;
    let halt: AdapterFailure | null = null;
    // Fixed pacing (ADR-0003): batches back to back, no artificial delay.
    for (let i = 0; i < ids.length && !halt; i += batchSize) {
      const batch = ids.slice(i, i + batchSize);
      try {
        for (const outcome of await adapter.deleteChats(ws, batch)) {
          if (!outcome.ok && halts(outcome.failure)) halt ??= outcome.failure;
          // NotFound counts as already deleted.
          const gone = outcome.ok || outcome.failure.kind === 'NotFound';
          if (outcome.id in statuses) statuses[outcome.id] = gone ? 'deleted' : 'failed';
        }
      } catch (e) {
        if (!isAdapterFailure(e)) throw e;
        if (halts(e)) halt = e;
        for (const id of batch) statuses[id] = 'failed';
      }
      for (const id of batch) if (statuses[id] === 'waiting') statuses[id] = 'failed';
      if (batch.some((id) => statuses[id] === 'failed')) anyFailed = true;
      if (!halt) go({ state: 'running', statuses: { ...statuses } });
    }
    if (halt) {
      // Chats never sent stay undeleted.
      for (const id of ids) if (statuses[id] === 'waiting') statuses[id] = 'failed';
      hooks.onFinished(ids.filter((id) => statuses[id] === 'deleted'));
      return go({ state: 'halted', statuses: { ...statuses }, failure: { kind: halt.kind, details: { ...halt.details } } });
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
    request(ws, ids, openChatId = null) {
      if (state.state !== 'idle' || ids.length === 0) return;
      workspace = ws;
      openChat = openChatId;
      go({ state: 'confirming', ids: [...ids] });
    },
    cancel() {
      if (state.state !== 'confirming') return;
      workspace = null;
      go({ state: 'idle' });
    },
    async confirm() {
      if (state.state !== 'confirming' || !workspace) return;
      const ws = workspace;
      const { ids } = state;
      // The open Chat goes last, so it is in the final delete request.
      const order = [...ids.filter((id) => id !== openChat), ...ids.filter((id) => id === openChat)];
      if (await countDown(ids)) await run(ws, order);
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
    retryFailed() {
      if (state.state !== 'summary' || !workspace) return;
      const { statuses } = state;
      const failed = Object.keys(statuses).filter((id) => statuses[id] === 'failed');
      if (failed.length > 0) go({ state: 'confirming', ids: failed });
    },
  };
}
