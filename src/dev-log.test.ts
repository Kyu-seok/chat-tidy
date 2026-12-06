import { describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import { confirmPurge, renderPanel, tick } from './testing/render-panel';
import { CHATGPT_ORIGIN, createFakeChatGpt, deleteRequest, makeChatGptChats } from './testing/fake-chatgpt';
import { matchesRequest } from './testing/fake-platform';
import { CLAUDE_ORIGIN, claudeWith, listRequest } from './testing/fake-claude';
import { formatDevLogEntry, type DevLogEntry } from './dev-log';

/**
 * The live build's log (issue #15): a live-test agent reads the Platform
 * tab's console, so the content script logs each Platform request there. Ids
 * and paths only (PRIVACY.md): never titles, bodies or tokens.
 */

const requestEntries = (devLog: ReturnType<typeof vi.fn>) =>
  devLog.mock.calls.map(([entry]) => entry as DevLogEntry).filter((e) => e.kind !== 'chrome refused');

describe('Live build log', () => {
  it('logs each Platform request as method, path, status and time taken, and nothing else', async () => {
    const claude = claudeWith(3);
    const listing = claude.hold(listRequest);
    const devLog = vi.fn();
    renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude, devLog });
    await listing.reached;
    await act(() => vi.advanceTimersByTimeAsync(700));
    await act(async () => listing.release());
    await screen.findByRole('checkbox', { name: 'Chat 1' });

    expect(devLog.mock.calls).toHaveLength(claude.requests.length);
    devLog.mock.calls.forEach(([entry], i) => {
      const sent = claude.requests[i]!;
      expect(entry).toEqual({ kind: 'request', method: sent.method, path: sent.url.pathname, status: 200, ms: expect.any(Number) });
    });
    const listed = requestEntries(devLog).find(
      (e) => e.kind === 'request' && matchesRequest(listRequest, { method: e.method, url: new URL(e.path, CLAUDE_ORIGIN) }),
    );
    expect(listed?.ms).toBe(700);
  });

  it('logs a request that threw with the error kind and time taken, and still fails it', async () => {
    const claude = claudeWith(3);
    claude.script(listRequest, async () => {
      await new Promise((r) => setTimeout(r, 300));
      throw new TypeError('Failed to fetch: secret detail');
    }, { times: Infinity });
    const devLog = vi.fn();
    renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude, devLog });
    await act(() => vi.advanceTimersByTimeAsync(300));

    await vi.waitFor(() =>
      expect(devLog).toHaveBeenCalledWith({
        kind: 'request threw',
        method: 'GET',
        path: expect.stringMatching(listRequest.path),
        error: 'TypeError',
        ms: 300,
      }),
    );
    expect(JSON.stringify(devLog.mock.calls)).not.toContain('secret detail');
    expect(screen.queryByRole('checkbox', { name: 'Chat 1' })).not.toBeInTheDocument();
  });

  it("logs a Purge's deletes by Chat id, never with titles or queries", async () => {
    const chats = makeChatGptChats(3);
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats }] });
    const devLog = vi.fn();
    const { user } = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake, devLog });
    await tick(user, 'Chat 1', 'Chat 2');
    await confirmPurge(user, 'Delete 2 chats');
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();

    const entries = requestEntries(devLog);
    const deleted = entries
      .filter((e) => e.kind === 'request' && matchesRequest(deleteRequest, { method: e.method, url: new URL(e.path, CHATGPT_ORIGIN) }))
      .map((e) => e.path.split('/').at(-1));
    expect(deleted.sort()).toEqual([chats[0]!.id, chats[1]!.id].sort());
    expect(JSON.stringify(devLog.mock.calls)).not.toMatch(/Chat \d/);
    for (const e of entries) expect(e.path).not.toMatch(/[?#]/);
  });
});

describe('Live build console line', () => {
  it('reads as one line per entry', () => {
    expect(formatDevLogEntry({ kind: 'request', method: 'DELETE', path: '/api/items/c1', status: 200, ms: 42 })).toBe(
      'DELETE /api/items/c1 200 42ms',
    );
    expect(formatDevLogEntry({ kind: 'request threw', method: 'GET', path: '/api/x', error: 'TypeError', ms: 7 })).toBe(
      'GET /api/x threw TypeError 7ms',
    );
    expect(formatDevLogEntry({ kind: 'chrome refused', api: 'notifications.create', reason: 'off' })).toBe(
      'notifications.create failed: off',
    );
  });
});
