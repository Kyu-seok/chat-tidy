import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { createFakeChrome } from '../testing/fake-chrome';
import { Panel } from './Panel';
import { CHATGPT_ORIGIN, createFakeChatGpt, makeChatGptChats } from '../testing/fake-chatgpt';
import { confirmPurge, reloadPlatformTab, renderPanel, tick } from '../testing/render-panel';
import { CLAUDE_ORIGIN, claudeWith } from '../testing/fake-claude';

describe('Side panel: the Platform tab reloads while the panel stays open', () => {
  it('follows the fresh page instead of freezing on the old view', async () => {
    const claude = claudeWith(3);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(panel.user, 'Chat 1', 'Chat 2');
    await confirmPurge(panel.user, 'Delete 2 chats');
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();

    // e.g. logging out in another tab, or the summary's "Reload page".
    reloadPlatformTab(panel.tab, claude);

    expect(await screen.findByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.queryByText('2 deleted')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 3' })).not.toBeChecked();
  });
});

describe('Icon badge: the Platform tab reloads during a Purge', () => {
  it('clears the badge and sends no notification for the Purge the reload ended', async () => {
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(40) }] });
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await screen.findByRole('checkbox', { name: 'Chat 1' });
    await panel.user.click(screen.getByRole('button', { name: 'Select all visible' }));
    expect(await screen.findByText('40 selected')).toBeInTheDocument();
    await confirmPurge(panel.user, 'Delete 40 chats');
    await waitFor(() => expect(panel.chrome.badgeText(panel.tab.id)).toMatch(/^\d+\/40$/));

    panel.close();
    reloadPlatformTab(panel.tab, fake);
    // Let the dead page's Purge play out, however long its pacing takes.
    await act(() => vi.runAllTimersAsync());

    expect(panel.chrome.badgeText(panel.tab.id)).toBe('');
    expect(panel.chrome.notifications).toEqual([]);
  });
});

describe('Side panel: opened before the Platform page has finished loading', () => {
  it('picks up the content script once it starts', async () => {
    const claude = claudeWith(2);
    const chrome = createFakeChrome();
    // The tab exists, but its content script has not started yet.
    const tab = chrome.openTab(`${CLAUDE_ORIGIN}/recents`);
    render(<Panel chrome={chrome.extensionContext()} />);
    expect(await screen.findByText('Reload this tab to start ChatTidy.')).toBeInTheDocument();

    reloadPlatformTab(tab, claude);

    expect(await screen.findByRole('checkbox', { name: 'Chat 2' })).toBeInTheDocument();
  });
});
