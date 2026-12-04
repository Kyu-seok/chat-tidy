import type { AdapterFailure, PacingPolicy } from '../platforms/adapter';
import type { PurgeStatuses } from './purge';

/**
 * How a Purge sends its deletes (ADR-0003): fixed batches back to back
 * (Claude), or adaptively paced single deletes (ChatGPT). Both fill in
 * `statuses` as answers arrive and stop sending on a halting failure.
 */

/**
 * One Chat's answer to a delete call: null when deleted, its failure, or
 * undefined when the answer left it out.
 */
export type DeleteAnswer = AdapterFailure | null | undefined;

/** NotFound counts as already deleted. */
export const isGone = (answer: DeleteAnswer) => answer === null || answer?.kind === 'NotFound';

/** Failures after which no further request is sent. */
const halts = (answer: DeleteAnswer): answer is AdapterFailure => answer?.kind === 'ApiChanged';

export interface DeleteRun {
  /** In sending order. */
  ids: string[];
  /** Filled in place as answers arrive. */
  statuses: PurgeStatuses;
  /** One delete call for at most the Platform's batch size; every id gets an answer. */
  deleteBatch(ids: string[]): Promise<Map<string, DeleteAnswer>>;
  /** Called on every progress step; `etaMs` (time left) under adaptive pacing only. */
  progress(etaMs?: number | null): void;
}

export interface RunOutcome {
  /** The failure that stopped the Purge, if any. */
  halt: AdapterFailure | null;
  anyFailed: boolean;
}

type AdaptivePacing = Extract<PacingPolicy, { kind: 'adaptive' }>;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Fixed pacing: batches back to back, no artificial delay. */
export async function deleteInBatches(run: DeleteRun, batchSize: number): Promise<RunOutcome> {
  const { ids, statuses } = run;
  let anyFailed = false;
  let halt: AdapterFailure | null = null;
  run.progress();
  for (let i = 0; i < ids.length && !halt; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const answers = await run.deleteBatch(batch);
    for (const id of batch) {
      const answer = answers.get(id);
      if (halts(answer)) halt ??= answer;
      statuses[id] = isGone(answer) ? 'deleted' : 'failed';
      if (!isGone(answer)) anyFailed = true;
    }
    if (!halt) run.progress();
  }
  return { halt, anyFailed };
}

/**
 * Adaptive pacing: one Chat per request, a few in flight. While answers
 * succeed, one more may be in flight after every `successesPerStep`
 * successes. A RateLimited answer drops back to 1 in flight, sends nothing
 * until the Platform's wait has passed, widens the gap between requests and
 * puts the Chat back in line; enough of them in a row halt the Purge.
 */
export async function deleteAdaptively(run: DeleteRun, policy: AdaptivePacing): Promise<RunOutcome> {
  const { ids, statuses } = run;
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
    run.progress(answered === 0 ? null : Math.round(((Date.now() - startedAt) / answered) * left));
  };

  const settle = (id: string, answer: DeleteAnswer, sentAfter: number) => {
    if (answer?.kind === 'RateLimited') {
      successesInARow = 0;
      if (sentAfter < backoffs) return void queue.unshift(id);
      backoffs += 1;
      rateLimitedInARow += 1;
      if (rateLimitedInARow >= policy.maxConsecutiveRateLimited) {
        halt ??= answer;
        statuses[id] = 'failed';
        return;
      }
      inFlightLimit = 1;
      gapMs = Math.min(gapMs * policy.gapBackoffFactor, policy.maxGapMs);
      notBefore = Date.now() + (answer.retryAfterMs ?? policy.defaultRetryAfterMs);
      return void queue.unshift(id);
    }
    answered += 1;
    if (halts(answer)) halt ??= answer;
    const gone = isGone(answer);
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
    const answers = await run.deleteBatch([id]);
    settle(id, answers.get(id), sentAfter);
    if (!halt) progress();
  };

  progress();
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
