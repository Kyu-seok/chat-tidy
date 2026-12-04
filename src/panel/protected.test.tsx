import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderPanel } from '../testing/render-panel';
import { CLAUDE_ORIGIN, createFakeClaude, type FakeClaudeChat } from '../testing/fake-claude';

const CHATS: FakeClaudeChat[] = [
  { uuid: 'c-1', name: 'Plain one', updated_at: '2026-11-05T00:00:00.000000Z' },
  { uuid: 'c-2', name: 'Starred two', updated_at: '2026-11-04T00:00:00.000000Z', is_starred: true },
  { uuid: 'c-3', name: 'Plain three', updated_at: '2026-11-03T00:00:00.000000Z' },
  { uuid: 'c-4', name: 'Starred four', updated_at: '2026-11-02T00:00:00.000000Z', is_starred: true },
  { uuid: 'c-5', name: 'Plain five', updated_at: '2026-11-01T00:00:00.000000Z' },
];

function openPanel() {
  const claude = createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: CHATS }] });
  return renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
}

function row(title: string) {
  return screen.getByRole('listitem', { name: title });
}

describe('Side panel: Protected Chats', () => {
  it('starred Claude Chats show a Protected badge; others do not', async () => {
    openPanel();
    await screen.findByRole('checkbox', { name: 'Plain one' });

    expect(within(row('Starred two')).getByText('Protected')).toBeInTheDocument();
    expect(within(row('Starred four')).getByText('Protected')).toBeInTheDocument();
    expect(within(row('Plain one')).queryByText('Protected')).not.toBeInTheDocument();
  });

  it('"Select all visible" skips Protected Chats', async () => {
    const { user } = openPanel();
    await screen.findByRole('checkbox', { name: 'Plain one' });

    await user.click(screen.getByRole('button', { name: 'Select all visible' }));

    expect(await screen.findByText('3 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Starred two' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Starred four' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Plain three' })).toBeChecked();
  });

  it('a shift-click range skips Protected Chats, even at its ends', async () => {
    const { user } = openPanel();
    await user.click(await screen.findByRole('checkbox', { name: 'Plain one' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Starred four' }));
    await user.keyboard('{/Shift}');

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    const checked = screen.getAllByRole('checkbox', { checked: true }).map((b) => b.closest('label')?.textContent);
    expect(checked).toEqual(['Plain one', 'Plain three']);
  });

  it('a Protected Chat ticked on its own joins the Selection alongside a bulk selection', async () => {
    const { user } = openPanel();
    await user.click(await screen.findByRole('button', { name: 'Select all visible' }));
    expect(await screen.findByText('3 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Starred two' }));

    expect(await screen.findByText('4 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Starred two' })).toBeChecked();
  });

  it('the confirmation warns how many Protected Chats the Selection includes', async () => {
    const { user } = openPanel();
    await user.click(await screen.findByRole('checkbox', { name: 'Starred two' }));
    await user.click(screen.getByRole('checkbox', { name: 'Starred four' }));
    await user.click(screen.getByRole('checkbox', { name: 'Plain one' }));
    expect(await screen.findByText('3 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete 3 chats?' });
    expect(within(dialog).getByText('Includes 2 Protected Chats')).toBeInTheDocument();
  });

  it('the warning counts one Protected Chat in the singular, and is absent when none is selected', async () => {
    const { user } = openPanel();
    await user.click(await screen.findByRole('checkbox', { name: 'Starred two' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    let dialog = await screen.findByRole('dialog', { name: 'Delete 1 chat?' });
    expect(within(dialog).getByText('Includes 1 Protected Chat')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Starred two' }));
    await user.click(screen.getByRole('checkbox', { name: 'Plain one' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    dialog = await screen.findByRole('dialog', { name: 'Delete 1 chat?' });
    expect(within(dialog).queryByText(/Protected/)).not.toBeInTheDocument();
  });
});
