import {
  isAdapterFailure,
  type AdapterFailure,
  type AdapterFailureKind,
  type FailureDetails,
  type PacingPolicy,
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

type AdaptivePacing = Extract<PacingPolicy, { kind: 'adaptive' }>;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Failures after which no further request is sent. */
const halts = (f: AdapterFailure) => f.kind === 'ApiChanged';

/** Chats answered so far (deleted or failed), of all in the Purge. */
export function tally(statuses: PurgeStatuses) {
  const all = Object.values(statuses);
  const deleted = all.filter((s) => s === 'deleted').length;
  const failed = all.filter((s) => s === 'failed').length;
  return { total: all.length, deleted, failed, done: deleted + failed };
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
    const { pacing } = adapter.purgeProfile;
    go(pacing.kind === 'adaptive' ? { state: 'running', statuses: { ...statuses }, etaMs: null } : { state: 'running', statuses: { ...statuses } });
    const { halt, anyFailed } =
      pacing.kind === 'adaptive'
        ? await deleteAdaptively(ws, ids, statuses, pacing)
        : await deleteInBatches(ws, ids, statuses);
    // Chats never sent stay undeleted.
    for (const id of ids) if (statuses[id] === 'waiting') statuses[id] = 'failed';
    if (halt) {
      // After ApiChanged nothing more is sent, not even a re-list.
      if (halt.kind !== 'ApiChanged') await reconcile(ws, ids, statuses);
      hooks.onFinished(ids.filter((id) => statuses[id] === 'deleted'));
      return go({ state: 'halted', statuses: { ...statuses }, failure: { kind: halt.kind, details: { ...halt.details } } });
    }
    if (anyFailed) await reconcile(ws, ids, statuses);
    hooks.onFinished(ids.filter((id) => statuses[id] === 'deleted'));
    go({ state: 'summary', statuses: { ...statuses } });
  }

  interface Outcome {
    halt: AdapterFailure | null;
    anyFailed: boolean;
  }

  /** Fixed pacing (ADR-0003): batches back to back, no artificial delay. */
  async function deleteInBatches(ws: Workspace, ids: string[], statuses: PurgeStatuses): Promise<Outcome> {
    const { batchSize } = adapter.purgeProfile;
    let anyFailed = false;
    let halt: AdapterFailure | null = null;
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
    return { halt, anyFailed };
  }

  /**
   * Adaptive pacing (ADR-0003): one Chat per request, a few in flight. While
   * answers succeed, one more may be in flight after every `successesPerStep`
   * successes. A RateLimited answer drops back to 1 in flight, sends nothing
   * until the Platform's wait has passed, widens the gap between requests and
   * puts the Chat back in line; enough of them in a row halt the Purge.
   */
  async function deleteAdaptively(
    ws: Workspace,
    ids: string[],
    statuses: PurgeStatuses,
    policy: AdaptivePacing,
  ): Promise<Outcome> {
    const queue = [...ids];
    const pending = new Set<Promise<void>>();
    let inFlightLimit = policy.initialInFlight;
    let gapMs = policy.initialGapMs;
    let successesInARow = 0;
    let rateLimitedInARow = 0;
    /** Bumped on each back-off; a 429 for a request sent before it doesn't count again. */
    let backoffs = 0;
    let notBefore = 0;
    let lastStart = -Infinity;
    let anyFailed = false;
    let halt: AdapterFailure | null = null;
    const startedAt = Date.now();
    let answered = 0;

    const progress = () => {
      const left = ids.filter((id) => statuses[id] === 'waiting').length;
      const etaMs = answered === 0 ? null : Math.round(((Date.now() - startedAt) / answered) * left);
      go({ state: 'running', statuses: { ...statuses }, etaMs });
    };

    const settle = (id: string, failure: AdapterFailure | null, sentAfter: number) => {
      if (failure?.kind === 'RateLimited') {
        successesInARow = 0;
        if (sentAfter < backoffs) return void queue.unshift(id);
        backoffs += 1;
        rateLimitedInARow += 1;
        if (rateLimitedInARow >= policy.maxConsecutiveRateLimited) {
          halt ??= failure;
          statuses[id] = 'failed';
          return;
        }
        inFlightLimit = 1;
        gapMs = Math.min(gapMs * policy.gapBackoffFactor, policy.maxGapMs);
        notBefore = Date.now() + (failure.retryAfterMs ?? policy.defaultRetryAfterMs);
        return void queue.unshift(id);
      }
      answered += 1;
      if (failure && halts(failure)) halt ??= failure;
      // NotFound counts as already deleted.
      const gone = !failure || failure.kind === 'NotFound';
      statuses[id] = gone ? 'deleted' : 'failed';
      if (!gone) {
        anyFailed = true;
        successesInARow = 0;
        return;
      }
      rateLimitedInARow = 0;
      successesInARow += 1;
      if (successesInARow >= policy.successesPerStep) {
        successesInARow = 0;
        inFlightLimit = Math.min(inFlightLimit + 1, policy.maxInFlight);
      }
    };

    const send = async (id: string) => {
      const sentAfter = backoffs;
      let failure: AdapterFailure | null = null;
      try {
        const [outcome] = await adapter.deleteChats(ws, [id]);
        if (outcome && !outcome.ok) failure = outcome.failure;
      } catch (e) {
        if (!isAdapterFailure(e)) throw e;
        failure = e;
      }
      settle(id, failure, sentAfter);
      if (!halt) progress();
    };

    while (!halt && (queue.length > 0 || pending.size > 0)) {
      if (queue.length === 0 || pending.size >= inFlightLimit) {
        await Promise.race(pending);
        continue;
      }
      const waitMs = Math.max(notBefore, lastStart + gapMs) - Date.now();
      if (waitMs > 0) {
        // An answer arriving meanwhile can change the wait (a 429), so look again after either.
        await Promise.race([sleep(waitMs), ...pending]);
        continue;
      }
      lastStart = Date.now();
      const p: Promise<void> = send(queue.shift()!).finally(() => pending.delete(p));
      pending.add(p);
    }
    // Requests already sent are still answered; nothing more goes out.
    await Promise.all(pending);
    return { halt, anyFailed };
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
