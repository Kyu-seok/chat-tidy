import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderPanel, waitOutCountdown } from '../testing/render-panel';
import { json } from '../testing/fake-platform';
import { CLAUDE_ORIGIN, createFakeClaude, makeClaudeChats } from '../testing/fake-claude';

function claudeWith(count: number) {
  return createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(count) }] });
}

async function tick(user: ReturnType<typeof renderPanel>['user'], ...titles: string[]) {
  for (const t of titles) await user.click(await screen.findByRole('checkbox', { name: t }));
  expect(await screen.findByText(`${titles.length} selected`)).toBeInTheDocument();
}

/** Ticks many Chats quickly (one click each, without user-event's pacing). */
async function tickMany(count: number) {
  await screen.findByRole('checkbox', { name: 'Chat 1' });
  for (const box of screen.getAllByRole('checkbox').slice(0, count)) fireEvent.click(box);
  expect(await screen.findByText(`${count} selected`)).toBeInTheDocument();
}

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
    const [batch] = claude.requests.filter((r) => r.method === 'POST');
    expect((batch!.body as { conversation_uuids: string[] }).conversation_uuids.at(-1)).toBe(open);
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

const deleteMany = { method: 'POST', path: /chat_conversations\/delete_many$/ };

async function confirmPurge(user: ReturnType<typeof renderPanel>['user'], label: string) {
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: label }));
  await waitOutCountdown();
}

function row(title: string) {
  return screen.getByRole('listitem', { name: title });
}

describe('Side panel: running a Purge on Claude', () => {
  it('tick → confirm → summary: the Chats are gone from Claude and the Selection is cleared', async () => {
    const claude = claudeWith(4);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(panel.user, 'Chat 1', 'Chat 3');

    await confirmPurge(panel.user, 'Delete 2 chats');

    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 2', 'Chat 4']);
    expect(within(row('Chat 1')).getByText('Deleted')).toBeInTheDocument();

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
    await tickMany(60);

    await confirmPurge(user, 'Delete 60 chats');

    expect(await screen.findByText('60 deleted')).toBeInTheDocument();
    const batches = claude.requests
      .filter((r) => r.method === 'POST')
      .map((r) => (r.body as { conversation_uuids: string[] }).conversation_uuids.length);
    expect(batches).toEqual([50, 10]);
    expect(claude.chats('org-1')).toHaveLength(0);
  });

  it('shows each row waiting, then deleted, as batches complete', async () => {
    const claude = claudeWith(55);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tickMany(51);
    const firstBatch = claude.hold(deleteMany);

    await confirmPurge(user, 'Delete 51 chats');
    await firstBatch.reached;
    expect(await within(row('Chat 1')).findByText('Waiting')).toBeInTheDocument();
    expect(within(row('Chat 51')).getByText('Waiting')).toBeInTheDocument();
    expect(within(row('Chat 52')).queryByText('Waiting')).not.toBeInTheDocument();

    const secondBatch = claude.hold(deleteMany);
    firstBatch.release();
    await secondBatch.reached;
    expect(await within(row('Chat 1')).findByText('Deleted')).toBeInTheDocument();
    expect(within(row('Chat 51')).getByText('Waiting')).toBeInTheDocument();

    secondBatch.release();
    expect(await screen.findByText('51 deleted')).toBeInTheDocument();
    expect(within(row('Chat 51')).getByText('Deleted')).toBeInTheDocument();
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
    claude.script(deleteMany, () => json(200, { conversations: [{ name: 'Secret 1' }] }));
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await screen.findByRole('checkbox', { name: 'Secret 1' });
    for (const box of screen.getAllByRole('checkbox').slice(0, 55)) fireEvent.click(box);
    expect(await screen.findByText('55 selected')).toBeInTheDocument();

    await confirmPurge(user, 'Delete 55 chats');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Claude changed something ChatTidy relies on. Nothing else was deleted. Check for an update.',
    );
    expect(claude.requests.filter((r) => r.method === 'POST')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Copy error details' }));
    const copied = await navigator.clipboard.readText();
    expect(JSON.parse(copied)).toMatchObject({
      platform: 'Claude',
      kind: 'ApiChanged',
      endpoint: 'POST /api/organizations/org-1/chat_conversations/delete_many',
      status: 200,
      shape: expect.stringContaining('conversations'),
    });
    expect(copied).not.toContain('Secret');

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('55 selected')).toBeInTheDocument();
    expect(claude.chats('org-1')).toHaveLength(60);
  });

  it('"Retry failed" starts a new Purge of only the failed Chats', async () => {
    const claude = claudeWith(4);
    claude.failNextDeleteMany(1);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(user, 'Chat 1', 'Chat 2', 'Chat 3');
    await confirmPurge(user, 'Delete 3 chats');
    expect(await screen.findByText('1 deleted · 2 failed')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry failed' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete 2 chats?' });
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Chat 2', 'Chat 3']);
    await user.click(within(dialog).getByRole('button', { name: 'Delete 2 chats' }));
    await waitOutCountdown();
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 4']);
    const lastBatch = claude.requests.filter((r) => r.method === 'POST').at(-1)!.body as { conversation_uuids: string[] };
    expect(lastBatch.conversation_uuids).toHaveLength(2);
  });

  it('offers "Retry failed" only when something failed', async () => {
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(2) });
    await tick(user, 'Chat 1');
    await confirmPurge(user, 'Delete 1 chat');
    expect(await screen.findByText('1 deleted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry failed' })).not.toBeInTheDocument();
  });
});
