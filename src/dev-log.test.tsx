import { describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import { confirmPurge, renderPanel, tick, type RenderedPanel } from './testing/render-panel';
import { CHATGPT_ORIGIN, createFakeChatGpt, makeChatGptChats } from './testing/fake-chatgpt';
import { matchesRequest } from './testing/fake-platform';
import { CLAUDE_ORIGIN, claudeWith, listRequest } from './testing/fake-claude';

/**
 * The live build's log (ticket #15): a live-test agent reads the Platform
 * tab's console, so the content script logs each Platform request there. Ids
 * and paths only (PRIVACY.md): never titles, bodies or tokens.
 */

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
    devLog.mock.calls.forEach((call, i) => {
      const sent = claude.requests[i]!;
      expect(call).toEqual([sent.method, sent.url.pathname, 200, expect.any(Number)]);
    });
    const listed = devLog.mock.calls.find(([method, path]) => matchesRequest(listRequest, { method, url: new URL(path, CLAUDE_ORIGIN) }));
    expect(listed?.[3]).toBe(700);
  });

  it("logs a Purge's deletes with their Chat ids but no titles or bodies", async () => {
    const claude = claudeWith(3);
    const devLog = vi.fn();
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude, devLog });
    await tick(user, 'Chat 1', 'Chat 2');
    await confirmPurge(user, 'Delete 2 chats');
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();

    const logged = JSON.stringify(devLog.mock.calls);
    expect(logged).not.toMatch(/Chat \d/);
    expect(devLog.mock.calls.some(([method]) => method === 'POST')).toBe(true);
    for (const [, path] of devLog.mock.calls) expect(path).not.toContain('?');
  });
});

describe('Live build log in the background worker', () => {
  async function purgeOnChatGpt(fail: (chrome: RenderedPanel['chrome']) => void) {
    const devLog = vi.fn();
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(2) }] });
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake, devLog });
    fail(panel.chrome);
    await tick(panel.user, 'Chat 1', 'Chat 2');
    await confirmPurge(panel.user, 'Delete 2 chats');
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    return devLog;
  }

  it('logs a finish notification Chrome refused', async () => {
    const devLog = await purgeOnChatGpt((chrome) => chrome.failNotifications(true));
    await vi.waitFor(() =>
      expect(devLog).toHaveBeenCalledWith('notifications.create failed', expect.stringMatching(/refused/)),
    );
  });

  it('logs a badge update Chrome refused', async () => {
    const devLog = await purgeOnChatGpt((chrome) => chrome.failBadge(true));
    await vi.waitFor(() => expect(devLog).toHaveBeenCalledWith('action.setBadgeText failed', expect.stringMatching(/refused/)));
  });
});
