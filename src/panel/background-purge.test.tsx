import { describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import { confirmPurge, renderPanel, type RenderedPanel } from '../testing/render-panel';
import { json } from '../testing/fake-platform';
import { CHATGPT_ORIGIN, createFakeChatGpt, deleteRequest, makeChatGptChats } from '../testing/fake-chatgpt';
import { CLAUDE_ORIGIN, claudeWith } from '../testing/fake-claude';
import { CHATGPT_PACING } from '../platforms/chatgpt/chatgpt-adapter';

/**
 * A ChatGPT Purge paces itself and runs in the background (ADR-0003): the
 * real panel, engine and Adapter over a fake chatgpt.com, with the background
 * worker's badge and notification seen through the Chrome fakes.
 */

function chatGptWith(count: number) {
  return createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(count) }] });
}

/** Selects every Chat and confirms; returns once deleting has started. */
async function purgeAll(panel: RenderedPanel, count: number) {
  await screen.findByRole('checkbox', { name: 'Chat 1' });
  await panel.user.click(screen.getByRole('button', { name: 'Select all visible' }));
  expect(await screen.findByText(`${count} selected`)).toBeInTheDocument();
  await confirmPurge(panel.user, `Delete ${count} chats`);
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const progressText = () => screen.getAllByRole('status').map((s) => s.textContent ?? '').join(' ');

describe('Background Purge on ChatGPT', () => {
  it('shows progress with an estimated time left', async () => {
    // Deletes that each take a minute, and several waves of them: minutes left
    // whatever the pacing, without hundreds of rows.
    const count = 4 * CHATGPT_PACING.maxInFlight;
    const fake = chatGptWith(count);
    fake.script(deleteRequest, () => new Promise((answer) => setTimeout(() => answer(json(200, { success: true })), 60_000)), {
      times: Infinity,
    });
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await purgeAll(panel, count);

    await advance(65_000);

    expect(progressText()).toMatch(new RegExp(`Deleting… \\d+ of ${count}`));
    expect(progressText()).toMatch(/About \d+ min left/);
  });

  it('counts the time left in seconds, in steps of 5, under a minute', async () => {
    const fake = chatGptWith(30);
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await purgeAll(panel, 30);

    await advance(4_000);

    const seconds = Number(progressText().match(/About (\d+) s left/)?.[1]);
    expect(seconds).toBeGreaterThan(0);
    expect(seconds % 5).toBe(0);
  });

  it('keeps running with the panel closed; reopening shows live progress', async () => {
    const fake = chatGptWith(40);
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await purgeAll(panel, 40);
    await advance(2_000);
    const before = fake.chats().length;

    panel.close();
    await advance(5_000);
    expect(fake.chats().length).toBeLessThan(before);

    panel.reopen();
    const shown = Number((await screen.findByText(/Deleting… \d+ of 40/)).textContent!.match(/(\d+) of/)![1]);
    expect(shown).toBe(40 - fake.chats().length);

    await advance(60_000);
    expect(await screen.findByText('40 deleted')).toBeInTheDocument();
    expect(fake.chats()).toEqual([]);
  });

  it('shows "done/total" on the icon badge while deleting, clears it after, and notifies when finished', async () => {
    const fake = chatGptWith(20);
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await purgeAll(panel, 20);

    await advance(3_000);
    expect(panel.chrome.badgeText(panel.tab.id)).toMatch(/^\d+\/20$/);
    expect(panel.chrome.notifications).toEqual([]);

    await advance(60_000);
    expect(await screen.findByText('20 deleted')).toBeInTheDocument();
    await vi.waitFor(() => expect(panel.chrome.badgeText(panel.tab.id)).toBe(''));
    expect(panel.chrome.notifications).toEqual([
      expect.objectContaining({ title: 'ChatTidy', message: 'Deleted 20 chats on ChatGPT.' }),
    ]);
  });

  it('stops with a log-in message when the ChatGPT session is lost mid-Purge', async () => {
    const fake = chatGptWith(10);
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await screen.findByRole('checkbox', { name: 'Chat 1' });
    fake.setLoggedOut(true);

    await purgeAll(panel, 10);
    await advance(60_000);

    const message = "You've been logged out of ChatGPT. Log in and start the Purge again.";
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(fake.chats()).toHaveLength(10);
    // Deletes already in flight are answered; no more are sent, none retried.
    expect(fake.requestsMatching(deleteRequest).length).toBeLessThanOrEqual(2);
    await vi.waitFor(() => expect(panel.chrome.notifications.map((n) => n.message)).toEqual([message]));
  });

  it('stops after repeated 429s with a try-later message and reconciles', async () => {
    const fake = chatGptWith(10);
    fake.script(deleteRequest, () => json(429, { detail: 'Too many requests' }, { 'retry-after': '5' }), {
      times: Infinity,
    });
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await purgeAll(panel, 10);

    await advance(120_000);

    expect(await screen.findByRole('alert')).toHaveTextContent('ChatGPT is limiting requests. Try again later.');
    expect(fake.chats()).toHaveLength(10);
    await vi.waitFor(() => expect(panel.chrome.badgeText(panel.tab.id)).toBe(''));
    expect(panel.chrome.notifications.map((n) => n.message)).toEqual([
      'ChatGPT is limiting requests. Try again later.',
    ]);
    await panel.user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('10 selected')).toBeInTheDocument();
  });
});

describe('Claude Purge pacing', () => {
  it('still sends fixed chunks of 50 back to back, with no notification', async () => {
    const claude = claudeWith(120);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await purgeAll(panel, 120);

    expect(await screen.findByText('120 deleted')).toBeInTheDocument();
    expect(claude.deleteManyBatches().map((b) => b.length)).toEqual([50, 50, 20]);
    expect(progressText()).not.toMatch(/left/);
    await vi.waitFor(() => expect(panel.chrome.badgeText(panel.tab.id)).toBe(''));
    expect(panel.chrome.notifications).toEqual([]);
  });
});

/** The live build's log (src/dev-log.ts, issue #15) gets the calls Chrome refused; a store build drops them. */
describe('Live build log in the background worker', () => {
  async function purgeOnChatGpt(refuse: (chrome: RenderedPanel['chrome']) => void) {
    const devLog = vi.fn();
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: chatGptWith(2), devLog });
    refuse(panel.chrome);
    await purgeAll(panel, 2);
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    return devLog;
  }

  it('logs a finish notification Chrome refused', async () => {
    const devLog = await purgeOnChatGpt((chrome) => chrome.failNotifications(true));
    await vi.waitFor(() =>
      expect(devLog).toHaveBeenCalledWith({ kind: 'chrome refused', api: 'notifications.create', reason: expect.stringMatching(/refused/) }),
    );
  });

  it('logs a badge update Chrome refused', async () => {
    const devLog = await purgeOnChatGpt((chrome) => chrome.failBadge(true));
    await vi.waitFor(() =>
      expect(devLog).toHaveBeenCalledWith({ kind: 'chrome refused', api: 'action.setBadgeText', reason: expect.stringMatching(/refused/) }),
    );
  });
});
