import { describe, expect, it, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import { renderPanel, startPurge, tick } from '../testing/render-panel';
import { CLAUDE_ORIGIN, claudeWith } from '../testing/fake-claude';

describe('Side panel: the Undo countdown', () => {
  it('counts down 5 seconds before deleting, sending nothing meanwhile', async () => {
    const claude = claudeWith(3);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(user, 'Chat 1', 'Chat 2');
    await startPurge(user, 'Delete 2 chats');

    expect(await screen.findByRole('timer')).toHaveTextContent('Deleting 2 chats in 5');
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(screen.getByRole('timer')).toHaveTextContent('Deleting 2 chats in 1');
    expect(claude.deleteManyBatches()).toEqual([]);
    expect(claude.chats('org-1')).toHaveLength(3);

    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(claude.chats('org-1').map((c) => c.name)).toEqual(['Chat 3']);
  });

  it('Undo returns to the list with the Selection unchanged and deletes nothing', async () => {
    const claude = claudeWith(3);
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
    await tick(user, 'Chat 1', 'Chat 3');
    await startPurge(user, 'Delete 2 chats');
    await screen.findByRole('timer');

    await user.click(screen.getByRole('button', { name: 'Undo' }));

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 1' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 3' })).toBeChecked();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(claude.deleteManyBatches()).toEqual([]);
    expect(claude.chats('org-1')).toHaveLength(3);
  });
});
