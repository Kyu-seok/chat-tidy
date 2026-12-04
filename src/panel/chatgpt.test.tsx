import { describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import { confirmPurge, renderPanel, tick, waitOutCountdown } from '../testing/render-panel';
import { CHATGPT_ORIGIN, createFakeChatGpt, deleteRequest, makeChatGptChats } from '../testing/fake-chatgpt';

/** The unchanged panel, engine and Selection over the ChatGPT Adapter and a fake chatgpt.com. */

describe('Side panel on chatgpt.com', () => {
  it('shows the Workspace name and every Chat, loaded through every page, with Projects', async () => {
    const P = 'g-p-00000000000000000000000000000001';
    const fake = createFakeChatGpt({
      accounts: [
        {
          id: 'acct-team',
          name: 'Acme Team',
          projects: [{ id: P, name: 'Launch', pinned: true }],
          chats: [
            ...makeChatGptChats(130),
            { id: 'p-1', title: 'Press release', update_time: '2026-01-01T00:00:00.000000Z', project: P },
          ],
        },
      ],
    });

    renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });

    expect(await screen.findByRole('heading', { name: 'Acme Team' })).toBeInTheDocument();
    expect(await screen.findByText('131 Chats')).toBeInTheDocument();
    expect(within(screen.getByRole('listitem', { name: 'Press release' })).getByText('Launch')).toBeInTheDocument();
  });

  it('asks the user to log in first when logged out', async () => {
    renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: createFakeChatGpt({ loggedOut: true }) });
    expect(await screen.findByText('Log in to ChatGPT first, then reopen ChatTidy.')).toBeInTheDocument();
  });
});

describe('Side panel: running a Purge on ChatGPT', () => {
  it('deletes the selected Chats one request at a time; they disappear from the listing', async () => {
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(4) }] });
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await tick(panel.user, 'Chat 1', 'Chat 3');
    const first = fake.hold(deleteRequest);

    await confirmPurge(panel.user, 'Delete 2 chats');
    await first.reached;
    expect(fake.requestsMatching(deleteRequest)).toHaveLength(1);
    first.release();

    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(fake.chats().map((c) => c.title)).toEqual(['Chat 2', 'Chat 4']);
    await panel.user.click(screen.getByRole('button', { name: 'Done' }));
    panel.reopen();
    expect(await screen.findByRole('checkbox', { name: 'Chat 2' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chat 1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chat 3' })).not.toBeInTheDocument();
  });

  it('deletes the Chat opened after listing last, and warns about it', async () => {
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(3) }] });
    const open = fake.chats()[0]!.id;
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await tick(panel.user, 'Chat 1', 'Chat 2', 'Chat 3');

    panel.tab.url = `${CHATGPT_ORIGIN}/c/${open}`;
    await panel.user.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete 3 chats?' });
    expect(within(dialog).getByText('Includes the chat you have open')).toBeInTheDocument();
    await panel.user.click(within(dialog).getByRole('button', { name: 'Delete 3 chats' }));
    await waitOutCountdown();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(await screen.findByText('3 deleted')).toBeInTheDocument();
    expect(fake.requestsMatching(deleteRequest).at(-1)!.url.pathname).toBe(`/backend-api/conversation/id/${open}`);
  });
});
