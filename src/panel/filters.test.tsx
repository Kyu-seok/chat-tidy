import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderPanel } from '../testing/render-panel';
import { CLAUDE_ORIGIN, createFakeClaude, makeClaudeChats, type FakeClaudeChat } from '../testing/fake-claude';

const work = { uuid: 'p-work', name: 'Work' };
const home = { uuid: 'p-home', name: 'Home' };

const CHATS: FakeClaudeChat[] = [
  { uuid: 'c-1', name: 'Translate a letter', updated_at: '2026-11-20T10:00:00.000000Z', project: work },
  { uuid: 'c-2', name: 'test run', updated_at: '2026-06-15T10:00:00.000000Z', project: home },
  { uuid: 'c-3', name: 'Recipe ideas', updated_at: '2026-01-10T10:00:00.000000Z' },
  { uuid: 'c-4', name: 'Unit TEST plan', updated_at: '2025-12-31T10:00:00.000000Z', project: work },
];

function openPanel(chats: FakeClaudeChat[] = CHATS) {
  const claude = createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats }] });
  return renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });
}

/** Titles of the visible Chat rows, in list order. */
function visibleTitles() {
  return screen.queryAllByRole('listitem').map((li) => li.querySelector('label')?.textContent ?? '');
}

describe('Side panel: filters', () => {
  it('searching by title narrows the visible list, ignoring case', async () => {
    const { user } = openPanel();
    await screen.findByRole('checkbox', { name: 'Recipe ideas' });

    await user.type(screen.getByRole('searchbox', { name: 'Search titles' }), 'TeSt');

    expect(visibleTitles()).toEqual(['test run', 'Unit TEST plan']);
  });

  it('a date filter narrows the visible list by last-updated date: before, after, between', async () => {
    const { user } = openPanel();
    await screen.findByRole('checkbox', { name: 'Recipe ideas' });
    const before = screen.getByLabelText('Updated before');
    const after = screen.getByLabelText('Updated after');

    await user.type(before, '2026-01-10');
    expect(visibleTitles()).toEqual(['Unit TEST plan']);

    await user.clear(before);
    await user.type(after, '2026-06-15');
    expect(visibleTitles()).toEqual(['Translate a letter']);

    await user.clear(after);
    await user.type(after, '2026-01-01');
    await user.type(before, '2026-07-01');
    expect(visibleTitles()).toEqual(['test run', 'Recipe ideas']);
    expect(screen.getByText('Showing 2 of 4 Chats')).toBeInTheDocument();
  });

  it('a Project filter can show only chosen Projects or exclude them', async () => {
    const { user } = openPanel();
    await screen.findByRole('checkbox', { name: 'Recipe ideas' });
    const projects = screen.getByRole('group', { name: 'Projects' });

    await user.click(within(projects).getByRole('checkbox', { name: 'Work' }));
    await user.selectOptions(within(projects).getByRole('combobox', { name: 'Project filter' }), 'Only these');
    expect(visibleTitles()).toEqual(['Translate a letter', 'Unit TEST plan']);

    await user.selectOptions(within(projects).getByRole('combobox', { name: 'Project filter' }), 'All except these');
    expect(visibleTitles()).toEqual(['test run', 'Recipe ideas']);

    await user.click(within(projects).getByRole('checkbox', { name: 'Home' }));
    expect(visibleTitles()).toEqual(['Recipe ideas']);

    await user.selectOptions(within(projects).getByRole('combobox', { name: 'Project filter' }), 'Any Project');
    expect(visibleTitles()).toHaveLength(4);
  });
});

describe('Side panel: bulk selection', () => {
  it('"Select all visible" adds every Chat matching the filters', async () => {
    const { user } = openPanel();
    await screen.findByRole('checkbox', { name: 'Recipe ideas' });

    await user.type(screen.getByRole('searchbox', { name: 'Search titles' }), 'test');
    await user.click(screen.getByRole('button', { name: 'Select all visible' }));

    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'test run' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Unit TEST plan' })).toBeChecked();
  });

  it('changing filters never removes Chats from the Selection, and the count includes hidden ones', async () => {
    const { user } = openPanel();
    await user.click(await screen.findByRole('checkbox', { name: 'Recipe ideas' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();

    const search = screen.getByRole('searchbox', { name: 'Search titles' });
    await user.type(search, 'test');
    await user.click(screen.getByRole('button', { name: 'Select all visible' }));
    expect(await screen.findByText('3 selected')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Recipe ideas' })).not.toBeInTheDocument();

    await user.clear(search);
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Recipe ideas' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Translate a letter' })).not.toBeChecked();
  });

  it('shift-click selects the range from the last-clicked row, in the visible order', async () => {
    const { user } = openPanel(makeClaudeChats(8));
    await screen.findByRole('checkbox', { name: 'Chat 8' });

    await user.click(screen.getByRole('checkbox', { name: 'Chat 2' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Chat 6' }));
    await user.keyboard('{/Shift}');

    expect(await screen.findByText('5 selected')).toBeInTheDocument();
    const checked = screen.getAllByRole('checkbox', { checked: true }).map((b) => b.closest('label')?.textContent);
    expect(checked).toEqual(['Chat 2', 'Chat 3', 'Chat 4', 'Chat 5', 'Chat 6']);
  });

  it('a range only covers visible rows: hidden Chats between the two clicks stay unselected', async () => {
    const chats: FakeClaudeChat[] = [
      { uuid: 'r-1', name: 'alpha one', updated_at: '2026-11-05T00:00:00.000000Z' },
      { uuid: 'r-2', name: 'beta two', updated_at: '2026-11-04T00:00:00.000000Z' },
      { uuid: 'r-3', name: 'alpha three', updated_at: '2026-11-03T00:00:00.000000Z' },
      { uuid: 'r-4', name: 'beta four', updated_at: '2026-11-02T00:00:00.000000Z' },
      { uuid: 'r-5', name: 'alpha five', updated_at: '2026-11-01T00:00:00.000000Z' },
    ];
    const { user } = openPanel(chats);
    await user.type(await screen.findByRole('searchbox', { name: 'Search titles' }), 'alpha');

    await user.click(screen.getByRole('checkbox', { name: 'alpha five' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'alpha one' }));
    await user.keyboard('{/Shift}');

    expect(await screen.findByText('3 selected')).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: 'Search titles' }));
    expect(screen.getByRole('checkbox', { name: 'beta two' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'beta four' })).not.toBeChecked();
  });
});
