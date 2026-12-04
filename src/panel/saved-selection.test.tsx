import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { confirmPurge, renderPanel, tick, tickFirst, type RenderedPanel as Panel } from '../testing/render-panel';
import {
  CLAUDE_ORIGIN,
  claudeWith,
  createFakeClaude,
  deleteManyRequest,
  makeClaudeChats,
  type FakeClaude,
} from '../testing/fake-claude';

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
    await tick(panel.user, 'Chat 1', 'Chat 3');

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
    await tick(panel.user, 'Mine 1');

    claude.setActiveOrg('org-b');
    panel = reloadTab(panel, claude);
    expect(await screen.findByRole('heading', { name: 'Acme Team' })).toBeInTheDocument();
    expect(await screen.findByText('0 selected')).toBeInTheDocument();
    await tick(panel.user, 'Work 2', 'Work 3');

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
    await tick(panel.user, 'Chat 1', 'Chat 2');
    // Deleted on claude.ai itself while ChatTidy was closed.
    const chat1 = claude.chats('org-1').find((c) => c.name === 'Chat 1')!;
    claude.removeChats('org-1', [chat1.uuid]);

    reloadTab(panel, claude);

    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Chat 1' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).toBeChecked();
  });

  it('leaves exactly the undeleted Chats selected when a Purge is cut short, so it can be resumed', async () => {
    const claude = claudeWith(55);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tickFirst(52);
    const firstBatch = claude.hold(deleteManyRequest);
    await confirmPurge(panel.user, 'Delete 52 chats');
    await firstBatch.reached;
    const secondBatch = claude.hold(deleteManyRequest);
    firstBatch.release();
    await secondBatch.reached;
    expect(claude.chats('org-1')).toHaveLength(5);

    // The tab closes mid-Purge; the second batch never goes through.
    const resumed = reloadTab(panel, claude);

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 51' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 52' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 53' })).not.toBeChecked();

    await confirmPurge(resumed.user, 'Delete 2 chats');
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 53', 'Chat 54', 'Chat 55']);
  });

  it('does not reselect Chats a cut-short Purge deleted, even if the listing still shows them', async () => {
    const claude = claudeWith(52);
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    const before = claude.chats('org-1');
    await tickFirst(52);
    const firstBatch = claude.hold(deleteManyRequest);
    await confirmPurge(panel.user, 'Delete 52 chats');
    await firstBatch.reached;
    const secondBatch = claude.hold(deleteManyRequest);
    firstBatch.release();
    await secondBatch.reached;
    // Claude's list is eventually consistent: deleted Chats can linger in it for a while.
    claude.addChats('org-1', before.slice(0, 50));

    reloadTab(panel, claude);

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 1' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 52' })).toBeChecked();
  });

  it('says so quietly when the Selection could not be saved', async () => {
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(3) });
    await screen.findByRole('checkbox', { name: 'Chat 1' });
    panel.chrome.failStorageWrites(true);

    await tick(panel.user, 'Chat 1');

    expect(await screen.findByText("Couldn't save your Selection.")).toBeInTheDocument();
    panel.chrome.failStorageWrites(false);
    await tick(panel.user, 'Chat 2');
    await vi.waitFor(() => expect(screen.queryByText("Couldn't save your Selection.")).not.toBeInTheDocument());
  });
});
