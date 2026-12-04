import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderPanel, waitOutCountdown } from '../testing/render-panel';
import { CHATGPT_ORIGIN, createFakeChatGpt, makeChatGptChats } from '../testing/fake-chatgpt';

/** The unchanged panel, engine and Selection over the ChatGPT Adapter and a fake chatgpt.com. */

const deleteChat = { method: 'DELETE', path: /^\/backend-api\/conversation\/id\// };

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
    for (const t of ['Chat 1', 'Chat 3']) await panel.user.click(await screen.findByRole('checkbox', { name: t }));
    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    const first = fake.hold(deleteChat);

    await panel.user.click(screen.getByRole('button', { name: 'Delete' }));
    await panel.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete 2 chats' }));
    await waitOutCountdown();
    await first.reached;
    expect(fake.requests.filter((r) => r.method === 'DELETE')).toHaveLength(1);
    first.release();

    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(fake.chats().map((c) => c.title)).toEqual(['Chat 2', 'Chat 4']);
    await panel.user.click(screen.getByRole('button', { name: 'Done' }));
    panel.reopen();
    expect(await screen.findByRole('checkbox', { name: 'Chat 2' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chat 1' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chat 3' })).not.toBeInTheDocument();
  });
});
