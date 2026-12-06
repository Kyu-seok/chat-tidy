import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPurge, type PurgeMachine, type PurgeState } from './purge';
import type { RequestFn } from '../platforms/adapter';
import { createChatGptAdapter } from '../platforms/chatgpt/chatgpt-adapter';
import { CHATGPT_ORIGIN, createFakeChatGpt, deleteRequest, makeChatGptChats } from '../testing/fake-chatgpt';
import { json, matchesRequest } from '../testing/fake-platform';

/**
 * Adaptive pacing (ADR-0003), driven through the Purge engine over the real
 * ChatGPT Adapter and a fake chatgpt.com whose deletes take `latencyMs` of
 * faked time each. The request function records how many deletes were in
 * flight when each one started, and when each was answered.
 */

const isDelete = (path: string, init?: RequestInit) =>
  matchesRequest(deleteRequest, { method: init?.method ?? 'GET', url: new URL(path, CHATGPT_ORIGIN) });

const tooMany = (retryAfter?: string) =>
  json(429, { detail: 'Too many requests' }, retryAfter ? { 'retry-after': retryAfter } : {});

interface Options {
  latencyMs?: number;
  /** The answer to the n-th delete request (1-based): a 429, or null to let the fake answer. */
  limit?: (n: number) => Response | null;
}

async function setup(chatCount: number, { latencyMs = 1_000, limit = () => null }: Options = {}) {
  const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(chatCount) }] });
  let inFlight = 0;
  const starts: { at: number; inFlight: number }[] = [];
  const answers: { at: number; status: number }[] = [];
  const request: RequestFn = async (path, init) => {
    if (!isDelete(path, init)) return fake.request(path, init);
    inFlight += 1;
    starts.push({ at: Date.now(), inFlight });
    const n = starts.length;
    try {
      await new Promise((r) => setTimeout(r, latencyMs));
      const res = limit(n) ?? (await fake.request(path, init));
      answers.push({ at: Date.now(), status: res.status });
      return res;
    } finally {
      inFlight -= 1;
    }
  };
  const adapter = createChatGptAdapter({ url: () => `${CHATGPT_ORIGIN}/`, cookie: fake.cookie }, request);
  const workspace = await adapter.getWorkspace();
  const states: PurgeState[] = [];
  const purge = createPurge(adapter, { onChange: (s) => states.push(s), onFinished: () => {} });
  const ids = fake.chats().map((c) => c.id);
  const pacing = adapter.purgeProfile.pacing;
  if (pacing.kind !== 'adaptive') throw new Error('ChatGPT should pace adaptively');
  return { fake, purge, workspace, ids, states, starts, answers, pacing };
}

/** Confirms and runs faked time until the Purge settles. */
async function confirmAndRun(purge: PurgeMachine) {
  let settled = false;
  const done = purge.confirm().then(() => (settled = true));
  for (let i = 0; i < 10_000 && !settled; i++) await vi.advanceTimersByTimeAsync(1_000);
  await done;
}

const gaps = (xs: { at: number }[]) => xs.slice(1).map((s, i) => s.at - xs[i]!.at);

describe('Adaptive pacing (ChatGPT)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  });

  it('starts at the most in flight, and deletes 30 Chats (3 s each) within the 16 s target of #13', async () => {
    const { fake, purge, workspace, ids, starts, answers, pacing } = await setup(30, { latencyMs: 3_000 });

    purge.request(workspace, ids);
    await confirmAndRun(purge);

    expect(purge.state.state).toBe('summary');
    expect(fake.chats()).toHaveLength(0);
    const opening = starts.slice(0, pacing.maxInFlight).map((s) => s.inFlight);
    expect(opening).toEqual(Array.from({ length: pacing.maxInFlight }, (_, i) => i + 1));
    expect(Math.max(...starts.map((s) => s.inFlight))).toBe(pacing.maxInFlight);
    // A product target, not a tuning value: a retune that misses it should fail here.
    expect(answers.at(-1)!.at - starts[0]!.at).toBeLessThanOrEqual(16_000);
  });

  it('after a 429, climbs back up while deletes succeed', async () => {
    const { fake, purge, workspace, ids, starts, answers, pacing } = await setup(80, {
      latencyMs: 3_000,
      limit: (n) => (n === 3 ? tooMany('5') : null),
    });

    purge.request(workspace, ids);
    await confirmAndRun(purge);

    expect(fake.chats()).toHaveLength(0);
    const limitedAt = answers.find((a) => a.status === 429)!.at;
    const after = starts.filter((s) => s.at > limitedAt);
    expect(after[0]!.inFlight).toBe(1);
    expect(Math.max(...after.map((s) => s.inFlight))).toBeGreaterThan(1);
    expect(Math.max(...after.map((s) => s.inFlight))).toBeLessThanOrEqual(pacing.maxInFlight);
  });

  it('on a 429 with Retry-After, drops to 1 in flight and sends nothing until the wait has passed', async () => {
    const { fake, purge, workspace, ids, starts, answers } = await setup(40, {
      limit: (n) => (n === 6 ? tooMany('30') : null),
    });

    purge.request(workspace, ids);
    await confirmAndRun(purge);

    const limitedAt = answers.find((a) => a.status === 429)!.at;
    expect(starts.filter((s) => s.at > limitedAt && s.at < limitedAt + 30_000)).toEqual([]);
    const after = starts.filter((s) => s.at >= limitedAt + 30_000);
    expect(after.slice(0, 3).map((s) => s.inFlight)).toEqual([1, 1, 1]);
    // The rate-limited Chat is retried, not given up on.
    expect(purge.state.state).toBe('summary');
    expect(fake.chats()).toHaveLength(0);
  });

  it('without Retry-After, waits the default time', async () => {
    const { fake, purge, workspace, ids, starts, answers, pacing } = await setup(10, {
      limit: (n) => (n === 3 ? tooMany() : null),
    });

    purge.request(workspace, ids);
    await confirmAndRun(purge);

    const limitedAt = answers.find((a) => a.status === 429)!.at;
    expect(starts.filter((s) => s.at > limitedAt && s.at < limitedAt + pacing.defaultRetryAfterMs)).toEqual([]);
    expect(fake.chats()).toHaveLength(0);
  });

  it('widens the gap between requests after a 429', async () => {
    const { purge, workspace, ids, starts, answers } = await setup(30, {
      latencyMs: 10,
      limit: (n) => (n === 8 ? tooMany('5') : null),
    });

    purge.request(workspace, ids);
    await confirmAndRun(purge);

    const limitedAt = answers.find((a) => a.status === 429)!.at;
    const before = gaps(starts.filter((s) => s.at < limitedAt).slice(-4));
    const after = gaps(starts.filter((s) => s.at > limitedAt).slice(0, 4));
    expect(Math.min(...after)).toBeGreaterThan(Math.max(...before));
  });

  it('halts after repeated 429s with nothing more sent, then reconciles against ChatGPT', async () => {
    const succeeding = 2;
    const { fake, purge, workspace, ids, states, starts, pacing } = await setup(20, {
      // Two deletes succeed, then every delete is rate limited.
      limit: (n) => (n <= succeeding ? null : tooMany('10')),
    });

    purge.request(workspace, ids);
    await confirmAndRun(purge);
    const sent = starts.length;
    await vi.advanceTimersByTimeAsync(600_000);

    const s = purge.state;
    if (s.state !== 'halted') throw new Error(`expected halted, got ${s.state}`);
    expect(s.failure.kind).toBe('RateLimited');
    expect(starts).toHaveLength(sent);
    // Requests already in flight when backing off began don't count again.
    expect(sent).toBeLessThanOrEqual(succeeding + pacing.maxConsecutiveRateLimited + pacing.initialInFlight - 1);
    expect(states.map((x) => x.state).slice(-2)).toEqual(['reconciling', 'halted']);
    expect(Object.values(s.statuses).filter((v) => v === 'deleted')).toHaveLength(2);
    expect(Object.values(s.statuses).filter((v) => v === 'failed')).toHaveLength(18);
    expect(fake.chats()).toHaveLength(18);
  });

  it('reports a shrinking estimated time left while running', async () => {
    const { purge, workspace, ids, states } = await setup(30);

    purge.request(workspace, ids);
    await confirmAndRun(purge);

    const etas = states.flatMap((s) => (s.state === 'running' && typeof s.etaMs === 'number' ? [s.etaMs] : []));
    expect(etas.length).toBeGreaterThan(10);
    expect(etas[0]!).toBeGreaterThan(etas.at(-1)!);
    expect(etas.at(-1)).toBe(0);
  });
});
