import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPurge, type PurgeMachine, type PurgeState } from './purge';
import { createClaudeAdapter } from '../platforms/claude/claude-adapter';
import { CLAUDE_ORIGIN, createFakeClaude, makeClaudeChats } from '../testing/fake-claude';
import { json } from '../testing/fake-platform';

/** The Purge engine driven directly, over the real Claude Adapter and a fake claude.ai. */
async function setup(chatCount: number) {
  const claude = createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(chatCount) }] });
  const adapter = createClaudeAdapter({ url: () => `${CLAUDE_ORIGIN}/recents`, cookie: claude.cookie }, claude.request);
  const workspace = await adapter.getWorkspace();
  const states: PurgeState[] = [];
  const finished: string[][] = [];
  const purge = createPurge(adapter, { onChange: (s) => states.push(s), onFinished: (ids) => finished.push(ids) });
  const ids = claude.chats('org-1').map((c) => c.uuid);
  return { claude, purge, workspace, ids, states, finished };
}

/** Confirms and lets the Undo countdown run out; resolves at the summary. */
async function confirmAndWait(purge: PurgeMachine) {
  const done = purge.confirm();
  await vi.advanceTimersByTimeAsync(5_000);
  await done;
}

const posts = (claude: Awaited<ReturnType<typeof setup>>['claude']) =>
  claude.requests.filter((r) => r.method === 'POST');

describe('Purge engine', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });

  it('goes idle → confirming → countdown → running → summary → idle', async () => {
    const { purge, workspace, ids, states } = await setup(2);

    purge.request(workspace, ids);
    await confirmAndWait(purge);
    purge.dismiss();

    expect(states.map((s) => s.state)).toEqual([
      'confirming',
      ...Array(5).fill('countdown'),
      'running',
      'running',
      'summary',
      'idle',
    ]);
    expect(states.filter((s) => s.state === 'countdown').map((s) => s.secondsLeft)).toEqual([5, 4, 3, 2, 1]);
  });

  it('sends no delete request until the 5-second countdown has run out', async () => {
    const { claude, purge, workspace, ids } = await setup(2);

    purge.request(workspace, ids);
    const done = purge.confirm();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(posts(claude)).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(posts(claude)).toHaveLength(1);
    expect(claude.chats('org-1')).toHaveLength(0);
  });

  it('Undo during the countdown deletes nothing', async () => {
    const { claude, purge, workspace, ids, finished } = await setup(2);

    purge.request(workspace, ids);
    const done = purge.confirm();
    await vi.advanceTimersByTimeAsync(3_000);
    purge.undo();
    await done;
    await vi.advanceTimersByTimeAsync(10_000);

    expect(purge.state).toEqual({ state: 'idle' });
    expect(posts(claude)).toHaveLength(0);
    expect(finished).toEqual([]);
    expect(claude.chats('org-1')).toHaveLength(2);
  });

  it('cancelling a confirmation deletes nothing', async () => {
    const { claude, purge, workspace, ids } = await setup(2);

    purge.request(workspace, ids);
    purge.cancel();
    await purge.confirm();

    expect(purge.state).toEqual({ state: 'idle' });
    expect(claude.chats('org-1')).toHaveLength(2);
    expect(claude.requests.filter((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('marks a batch failed when its request fails, and carries on with the next', async () => {
    const { claude, purge, workspace, ids, finished } = await setup(60);
    claude.script({ method: 'POST', path: /delete_many$/ }, () => json(500, { type: 'error' }));

    purge.request(workspace, ids);
    await confirmAndWait(purge);

    const s = purge.state;
    if (s.state !== 'summary') throw new Error(`expected summary, got ${s.state}`);
    const counts = Object.values(s.statuses).reduce<Record<string, number>>(
      (acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }),
      {},
    );
    expect(counts).toEqual({ failed: 50, deleted: 10 });
    expect(finished).toEqual([ids.slice(50)]);
    expect(claude.chats('org-1')).toHaveLength(50);
  });

  it('places the open Chat in the final delete request', async () => {
    const { claude, purge, workspace, ids } = await setup(60);
    const open = ids[0]!;

    purge.request(workspace, ids, open);
    await confirmAndWait(purge);

    const batches = posts(claude).map((r) => (r.body as { conversation_uuids: string[] }).conversation_uuids);
    expect(batches.map((b) => b.length)).toEqual([50, 10]);
    expect(batches[0]).not.toContain(open);
    expect(batches[1]!.at(-1)).toBe(open);
    expect(claude.chats('org-1')).toHaveLength(0);
  });

  it('keeps the list order when the open Chat is not selected', async () => {
    const { claude, purge, workspace, ids } = await setup(3);

    purge.request(workspace, ids.slice(1), ids[0]);
    await confirmAndWait(purge);

    expect(posts(claude).map((r) => (r.body as { conversation_uuids: string[] }).conversation_uuids)).toEqual([
      ids.slice(1),
    ]);
  });

  it('after a partial 500, re-lists Claude and marks each Chat by whether it still exists', async () => {
    const { claude, purge, workspace, ids, states, finished } = await setup(60);
    claude.failNextDeleteMany(15);

    purge.request(workspace, ids);
    await confirmAndWait(purge);

    expect(states.map((s) => s.state).filter((s) => s !== 'countdown')).toEqual([
      'confirming',
      'running',
      'running',
      'running',
      'reconciling',
      'summary',
    ]);
    const s = purge.state;
    if (s.state !== 'summary') throw new Error(`expected summary, got ${s.state}`);
    const failed = ids.filter((id) => s.statuses[id] === 'failed');
    expect(failed).toEqual(ids.slice(15, 50));
    expect(finished).toEqual([[...ids.slice(0, 15), ...ids.slice(50)]]);
    expect(claude.chats('org-1').map((c) => c.uuid)).toEqual(failed);
  });

  it('does not re-list when every Chat was deleted', async () => {
    const { claude, purge, workspace, ids } = await setup(3);
    const before = claude.requests.length;

    purge.request(workspace, ids);
    await confirmAndWait(purge);

    expect(claude.requests.slice(before).map((r) => r.method)).toEqual(['POST']);
  });

  it('halts on ApiChanged before any further request, with error details and no Chat titles', async () => {
    const { claude, purge, workspace, ids, states, finished } = await setup(120);
    claude.script({ method: 'POST', path: /delete_many$/ }, () => json(200, { ok: true }));
    const before = claude.requests.length;

    purge.request(workspace, ids);
    await confirmAndWait(purge);

    const s = purge.state;
    if (s.state !== 'halted') throw new Error(`expected halted, got ${s.state}`);
    expect(s.failure).toEqual({
      kind: 'ApiChanged',
      details: expect.objectContaining({ endpoint: 'POST /api/organizations/org-1/chat_conversations/delete_many', status: 200 }),
    });
    expect(JSON.stringify(s.failure)).not.toMatch(/Chat \d/);
    expect(claude.requests.slice(before).map((r) => r.method)).toEqual(['POST']);
    expect(states.at(-1)?.state).toBe('halted');
    expect(Object.values(s.statuses).filter((v) => v === 'deleted')).toHaveLength(0);
    expect(finished).toEqual([[]]);
    expect(claude.chats('org-1')).toHaveLength(120);

    purge.dismiss();
    expect(purge.state).toEqual({ state: 'idle' });
  });
});
