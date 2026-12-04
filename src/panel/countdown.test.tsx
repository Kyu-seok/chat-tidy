import { describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import { renderPanel } from '../testing/render-panel';
import { CLAUDE_ORIGIN, createFakeClaude, makeClaudeChats } from '../testing/fake-claude';

function claudeWith(count: number) {
  return createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(count) }] });
}

async function tickAndConfirm(user: ReturnType<typeof renderPanel>['user'], ...titles: string[]) {
  for (const t of titles) await user.click(await screen.findByRole('checkbox', { name: t }));
  expect(await screen.findByText(`${titles.length} selected`)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: /^Delete \d+ chats?$/ }));
}

const posts = (claude: ReturnType<typeof claudeWith>) => claude.requests.filter((r) => r.method === 'POST');

describe('Side panel: the Undo countdown', () => {
  it('counts down 5 seconds before deleting, sending nothing meanwhile', async () => {
    const claude = claudeWith(3);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tickAndConfirm(user, 'Chat 1', 'Chat 2');

    expect(await screen.findByRole('timer')).toHaveTextContent('Deleting 2 chats in 5');
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(screen.getByRole('timer')).toHaveTextContent('Deleting 2 chats in 1');
    expect(posts(claude)).toHaveLength(0);
    expect(claude.chats('org-1')).toHaveLength(3);

    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 3']);
  });

  it('Undo returns to the list with the Selection unchanged and deletes nothing', async () => {
    const claude = claudeWith(3);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tickAndConfirm(user, 'Chat 1', 'Chat 3');
    await screen.findByRole('timer');

    await user.click(screen.getByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 1' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 3' })).toBeChecked();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(posts(claude)).toHaveLength(0);
    expect(claude.chats('org-1')).toHaveLength(3);
  });
});
