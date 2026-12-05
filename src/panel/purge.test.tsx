import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { confirmPurge, renderPanel, row, tick, tickFirst, waitOutCountdown } from '../testing/render-panel';
import { json } from '../testing/fake-platform';
import { CLAUDE_ORIGIN, claudeWith, createFakeClaude, deleteManyEndpoint, deleteManyRequest, makeClaudeChats } from '../testing/fake-claude';

describe('Side panel: confirming a Purge', () => {
  it('lists the selected titles and the total', async () => {
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(5) });
    await tick(user, 'Chat 2', 'Chat 4');

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete 2 chats?' });
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Chat 2', 'Chat 4']);
  });

  it('Cancel deletes nothing and keeps the Selection', async () => {
    const claude = claudeWith(3);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(user, 'Chat 1');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete 1 chat?' });

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByRole('checkbox', { name: 'Chat 1' })).toBeChecked();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(claude.chats('org-1')).toHaveLength(3);
    expect(claude.requests.filter((r) => r.method !== 'GET')).toHaveLength(0);
  });

  it('warns when the Selection includes the Chat open in the tab, and deletes it last', async () => {
    const claude = claudeWith(3);
    const open = claude.chats('org-1')[0]!.uuid;
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/chat/${open}`, platform: claude });
    await tick(user, 'Chat 1', 'Chat 2');

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete 2 chats?' });
    expect(within(dialog).getByText('Includes the chat you have open')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete 2 chats' }));
    await waitOutCountdown();
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.deleteManyBatches()[0]!.at(-1)).toBe(open);
  });

  it('reads the open Chat when the Purge is requested, not when the list loaded', async () => {
    const claude = claudeWith(3);
    const open = claude.chats('org-1')[0]!.uuid;
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(panel.user, 'Chat 1', 'Chat 2');

    // The user opens Chat 1 on claude.ai after the panel listed the Chats.
    panel.tab.url = `${CLAUDE_ORIGIN}/chat/${open}`;
    await panel.user.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete 2 chats?' });
    expect(within(dialog).getByText('Includes the chat you have open')).toBeInTheDocument();
    await panel.user.click(within(dialog).getByRole('button', { name: 'Delete 2 chats' }));
    await waitOutCountdown();
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.deleteManyBatches()[0]!.at(-1)).toBe(open);
  });

  it('gives no open-Chat warning when the open Chat is not selected', async () => {
    const claude = claudeWith(3);
    const open = claude.chats('org-1')[0]!.uuid;
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/chat/${open}`, platform: claude });
    await tick(user, 'Chat 2');

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete 1 chat?' });
    expect(within(dialog).queryByText('Includes the chat you have open')).not.toBeInTheDocument();
  });

  it('offers Delete only once something is selected', async () => {
    renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(2) });
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeDisabled();
  });
});

describe('Side panel: running a Purge on Claude', () => {
  it('tick → confirm → summary: the Chats are gone from Claude and the Selection is cleared', async () => {
    const claude = claudeWith(4);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(panel.user, 'Chat 1', 'Chat 3');

    await confirmPurge(panel.user, 'Delete 2 chats');

    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 2', 'Chat 4']);
    expect(screen.queryByRole('listitem', { name: 'Chat 1' })).not.toBeInTheDocument();

    await panel.user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('0 selected')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chat 1' })).not.toBeInTheDocument();

    panel.reopen();
    expect(await screen.findByRole('checkbox', { name: 'Chat 2' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chat 3' })).not.toBeInTheDocument();
  });

  it('sends delete_many in chunks of at most 50', async () => {
    const claude = claudeWith(60);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tickFirst(60);

    await confirmPurge(user, 'Delete 60 chats');

    expect(await screen.findByText('60 deleted')).toBeInTheDocument();
    expect(claude.deleteManyBatches().map((b) => b.length)).toEqual([50, 10]);
    expect(claude.chats('org-1')).toHaveLength(0);
  });

  it('shows each row waiting, then drops it from the list as its batch completes', async () => {
    const claude = claudeWith(55);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tickFirst(51);
    const firstBatch = claude.hold(deleteManyRequest);

    await confirmPurge(user, 'Delete 51 chats');
    await firstBatch.reached;
    expect(await within(row('Chat 1')).findByText('Waiting')).toBeInTheDocument();
    expect(within(row('Chat 51')).getByText('Waiting')).toBeInTheDocument();
    expect(within(row('Chat 52')).queryByText('Waiting')).not.toBeInTheDocument();

    const secondBatch = claude.hold(deleteManyRequest);
    firstBatch.release();
    await secondBatch.reached;
    await vi.waitFor(() => expect(screen.queryByRole('listitem', { name: 'Chat 1' })).not.toBeInTheDocument());
    expect(within(row('Chat 51')).getByText('Waiting')).toBeInTheDocument();

    secondBatch.release();
    expect(await screen.findByText('51 deleted')).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: 'Chat 51' })).not.toBeInTheDocument();
  });

  it('after a partial 500, marks Chats still on Claude failed and keeps only them selected', async () => {
    const claude = claudeWith(3);
    claude.failNextDeleteMany(1);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(user, 'Chat 1', 'Chat 2');

    await confirmPurge(user, 'Delete 2 chats');

    expect(await screen.findByText('1 deleted · 1 failed')).toBeInTheDocument();
    expect(within(row('Chat 2')).getByText('Failed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('checkbox', { name: 'Chat 2' })).toBeChecked();
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
  });

  it('reloads the Platform tab only when asked', async () => {
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(2) });
    await tick(panel.user, 'Chat 1');
    await confirmPurge(panel.user, 'Delete 1 chat');
    expect(await screen.findByText('1 deleted')).toBeInTheDocument();
    expect(panel.pageReloads()).toBe(0);

    await panel.user.click(screen.getByRole('button', { name: 'Reload page' }));

    await vi.waitFor(() => expect(panel.pageReloads()).toBe(1));
  });
});

describe('Side panel: when a Purge goes wrong', () => {
  it('halts on a changed Claude API with a plain message and copyable details without Chat titles', async () => {
    const claude = createFakeClaude({
      orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(60, 'Secret') }],
    });
    claude.script(deleteManyRequest, () => json(200, { conversations: [{ name: 'Secret 1' }] }));
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tickFirst(55);

    await confirmPurge(user, 'Delete 55 chats');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Claude changed something ChatTidy relies on. Nothing else was deleted. Check for an update.',
    );
    expect(claude.deleteManyBatches()).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Copy error details' }));
    const copied = await navigator.clipboard.readText();
    expect(JSON.parse(copied)).toMatchObject({
      platform: 'Claude',
      kind: 'ApiChanged',
      endpoint: deleteManyEndpoint('org-1'),
      status: 200,
      shape: expect.stringContaining('conversations'),
    });
    expect(copied).not.toContain('Secret');

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('55 selected')).toBeInTheDocument();
    expect(claude.chats('org-1')).toHaveLength(60);
  });

  it.each([401, 403] as const)(
    'halts with a log-in message when the Claude session is lost mid-Purge (%i)',
    async (status) => {
      const claude = claudeWith(60);
      const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
      await tickFirst(55);
      claude.setLoggedOut(status);
      const before = claude.requests.length;

      await confirmPurge(user, 'Delete 55 chats');

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "You've been logged out of Claude. Log in and start the Purge again.",
      );
      // One delete_many, then nothing: no retry, no re-list.
      expect(claude.requests.slice(before)).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: 'Done' }));
      expect(await screen.findByText('55 selected')).toBeInTheDocument();
    },
  );

  it('"Retry failed" goes straight to the Undo countdown for only the failed Chats', async () => {
    const claude = claudeWith(4);
    claude.failNextDeleteMany(1);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(user, 'Chat 1', 'Chat 2', 'Chat 3');
    await confirmPurge(user, 'Delete 3 chats');
    expect(await screen.findByText('1 deleted · 2 failed')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry failed' }));

    expect(await screen.findByRole('timer')).toHaveTextContent('Deleting 2 chats in 5');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitOutCountdown();
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 4']);
    expect(claude.deleteManyBatches().at(-1)).toHaveLength(2);
  });

  it('Undo during a retry\'s countdown deletes nothing and keeps the failed Chats selected', async () => {
    const claude = claudeWith(4);
    claude.failNextDeleteMany(1);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(user, 'Chat 1', 'Chat 2', 'Chat 3');
    await confirmPurge(user, 'Delete 3 chats');
    expect(await screen.findByText('1 deleted · 2 failed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry failed' }));
    await screen.findByRole('timer');

    await user.click(screen.getByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    await waitOutCountdown();
    expect(claude.deleteManyBatches()).toHaveLength(1);
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 2', 'Chat 3', 'Chat 4']);
  });

  it('offers "Retry failed" only when something failed', async () => {
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(2) });
    await tick(user, 'Chat 1');
    await confirmPurge(user, 'Delete 1 chat');
    expect(await screen.findByText('1 deleted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry failed' })).not.toBeInTheDocument();
  });
});
