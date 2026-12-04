import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderPanel } from '../testing/render-panel';
import { CLAUDE_ORIGIN, createFakeClaude, makeClaudeChats } from '../testing/fake-claude';

function claudeWith(count: number) {
  return createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(count) }] });
}

describe('Side panel: building a Selection', () => {
  it('ticking and unticking Chats updates a live count', async () => {
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(3) });

    await user.click(await screen.findByRole('checkbox', { name: 'Chat 1' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Chat 3' }));
    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Chat 1' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 1' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 3' })).toBeChecked();
  });

  it('a Protected Chat can be ticked individually', async () => {
    const claude = createFakeClaude({
      orgs: [
        {
          uuid: 'org-1',
          name: 'Personal',
          chats: [{ uuid: 'c-1', name: 'Keep me', updated_at: '2026-11-01T00:00:00.000000Z', is_starred: true }],
        },
      ],
    });
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });

    await user.click(await screen.findByRole('checkbox', { name: 'Keep me' }));

    expect(await screen.findByText('1 selected')).toBeInTheDocument();
  });

  it('Clear empties the Selection', async () => {
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(3) });
    await user.click(await screen.findByRole('checkbox', { name: 'Chat 1' }));
    await user.click(screen.getByRole('checkbox', { name: 'Chat 2' }));
    expect(await screen.findByText('2 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(await screen.findByText('0 selected')).toBeInTheDocument();
    for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked();
  });

  it('keeps the Selection when the panel is closed and reopened', async () => {
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claudeWith(3) });
    await panel.user.click(await screen.findByRole('checkbox', { name: 'Chat 2' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();

    panel.reopen();

    expect(await screen.findByRole('checkbox', { name: 'Chat 2' })).toBeChecked();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });
});
