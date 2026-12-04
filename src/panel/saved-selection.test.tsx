import { describe, expect, it } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderPanel, waitOutCountdown } from '../testing/render-panel';
import { CLAUDE_ORIGIN, createFakeClaude, makeClaudeChats, type FakeClaude } from '../testing/fake-claude';

function claudeWith(count: number) {
  return createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(count) }] });
}

type Panel = ReturnType<typeof renderPanel>;

const deleteMany = { method: 'POST', path: /chat_conversations\/delete_many$/ };

async function tick(panel: Panel, ...titles: string[]) {
  for (const t of titles) await panel.user.click(await screen.findByRole('checkbox', { name: t }));
  expect(await screen.findByText(`${titles.length} selected`)).toBeInTheDocument();
}

/** Ticks the first `count` Chats quickly (one click each, without user-event's pacing). */
async function tickFirst(count: number) {
  await screen.findByRole('checkbox', { name: 'Chat 1' });
  for (const box of screen.getAllByRole('checkbox').slice(0, count)) fireEvent.click(box);
  expect(await screen.findByText(`${count} selected`)).toBeInTheDocument();
}

/** Reloads the Platform tab: the old content script dies, a fresh one starts, the panel reconnects. */
function reloadTab(panel: Panel, claude: FakeClaude, url = `${CLAUDE_ORIGIN}/recents`): Panel {
  panel.close();
  panel.tab.close();
  return renderPanel({ url, platform: claude, chrome: panel.chrome });
}

describe('Side panel: the Selection is saved', () => {
  it('is restored after the Platform tab reloads', async () => {
    const claude = claudeWith(3);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(panel, 'Chat 1', 'Chat 3');

    reloadTab(panel, claude);

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 1' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 3' })).toBeChecked();
  });

  it('keeps a separate Selection for each Workspace', async () => {
    const claude = createFakeClaude({
      orgs: [
        { uuid: 'org-a', name: 'Personal', chats: makeClaudeChats(3, 'Mine') },
        { uuid: 'org-b', name: 'Acme Team', chats: makeClaudeChats(3, 'Work') },
      ],
      activeOrg: 'org-a',
    });
    let panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(panel, 'Mine 1');

    claude.setActiveOrg('org-b');
    panel = reloadTab(panel, claude);
    expect(await screen.findByRole('heading', { name: 'Acme Team' })).toBeInTheDocument();
    expect(await screen.findByText('0 selected')).toBeInTheDocument();
    await tick(panel, 'Work 2', 'Work 3');

    claude.setActiveOrg('org-a');
    panel = reloadTab(panel, claude);
    expect(await screen.findByRole('heading', { name: 'Personal' })).toBeInTheDocument();
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Mine 1' })).toBeChecked();

    claude.setActiveOrg('org-b');
    reloadTab(panel, claude);
    expect(await screen.findByRole('heading', { name: 'Acme Team' })).toBeInTheDocument();
    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Work 1' })).not.toBeChecked();
  });

  it('drops selected Chats that are gone from a fresh listing', async () => {
    const claude = claudeWith(3);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(panel, 'Chat 1', 'Chat 2');
    // Deleted on claude.ai itself while ChatTidy was closed.
    const chat1 = claude.chats('org-1').find((c) => c.name === 'Chat 1')!;
    await claude.request(`/api/organizations/org-1/chat_conversations/delete_many`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversation_uuids: [chat1.uuid] }),
    });

    reloadTab(panel, claude);

    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chat 1' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).toBeChecked();
  });

  it('leaves exactly the undeleted Chats selected when a Purge is cut short, so it can be resumed', async () => {
    const claude = claudeWith(55);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tickFirst(52);
    await panel.user.click(screen.getByRole('button', { name: 'Delete' }));
    const firstBatch = claude.hold(deleteMany);
    await panel.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete 52 chats' }));
    await waitOutCountdown();
    await firstBatch.reached;
    const secondBatch = claude.hold(deleteMany);
    firstBatch.release();
    await secondBatch.reached;
    expect(claude.chats('org-1')).toHaveLength(5);

    // The tab closes mid-Purge; the second batch never goes through.
    const resumed = reloadTab(panel, claude);

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 51' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 52' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 53' })).not.toBeChecked();

    await resumed.user.click(screen.getByRole('button', { name: 'Delete' }));
    await resumed.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete 2 chats' }));
    await waitOutCountdown();
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 53', 'Chat 54', 'Chat 55']);
  });

  it('does not reselect Chats a cut-short Purge deleted, even if the listing still shows them', async () => {
    const claude = claudeWith(52);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    const before = claude.chats('org-1');
    await tickFirst(52);
    await panel.user.click(screen.getByRole('button', { name: 'Delete' }));
    const firstBatch = claude.hold(deleteMany);
    await panel.user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete 52 chats' }));
    await waitOutCountdown();
    await firstBatch.reached;
    const secondBatch = claude.hold(deleteMany);
    firstBatch.release();
    await secondBatch.reached;
    // Claude's list is eventually consistent: deleted Chats can linger in it for a while.
    claude.addChats('org-1', before.slice(0, 50));

    reloadTab(panel, claude);

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 1' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 52' })).toBeChecked();
  });
});
