import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { renderPanel } from '../testing/render-panel';
import { json } from '../testing/fake-platform';
import { sessionInvalidBody } from '../testing/fixtures/claude';
import { createFakeChrome } from '../testing/fake-chrome';
import { Panel } from './Panel';
import { CLAUDE_ORIGIN, createFakeClaude, listRequest, makeClaudeChats } from '../testing/fake-claude';

describe('Side panel on claude.ai', () => {
  it('shows the Workspace name and every Chat with its date and Project', async () => {
    const claude = createFakeClaude({
      orgs: [
        {
          uuid: 'org-1',
          name: 'Acme Team',
          chats: [
            { uuid: 'c-1', name: 'Translate menu', updated_at: '2026-11-20T09:00:00.000000Z' },
            {
              uuid: 'c-2',
              name: 'Quarterly numbers',
              updated_at: '2026-10-05T09:00:00.000000Z',
              project: { uuid: 'p-1', name: 'Finance' },
            },
          ],
        },
      ],
    });

    renderPanel({ url: `${CLAUDE_ORIGIN}/recents`, platform: claude });

    expect(await screen.findByRole('heading', { name: 'Acme Team' })).toBeInTheDocument();
    const rows = await screen.findAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Translate menu'),
      expect.stringContaining('Quarterly numbers'),
    ]);
    expect(within(rows[0]!).getByText('2026-11-20')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('2026-10-05')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Finance')).toBeInTheDocument();
  });
});

describe('Side panel: loading and empty states', () => {
  it('shows a running count while pages arrive, then the full list', async () => {
    const claude = createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(1240) }] });
    const lastPage = claude.hold({ ...listRequest, query: { offset: '1200' } });

    renderPanel({ url: `${CLAUDE_ORIGIN}/new`, platform: claude });

    await lastPage.reached;
    expect(await screen.findByText('Loading… 1,200 Chats')).toBeInTheDocument();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);

    lastPage.release();
    expect(await screen.findByText('1,240 Chats')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1240);
  });

  it('says so when the Workspace has no Chats', async () => {
    renderPanel({ url: `${CLAUDE_ORIGIN}/new`, platform: createFakeClaude() });
    expect(await screen.findByText('No Chats in this Workspace.')).toBeInTheDocument();
  });

  it('asks the user to log in first when logged out', async () => {
    renderPanel({ url: `${CLAUDE_ORIGIN}/login`, platform: createFakeClaude({ loggedOut: 403 }) });
    expect(await screen.findByText('Log in to Claude first, then reopen ChatTidy.')).toBeInTheDocument();
  });

  it('asks the user to log in when the session ends while the Chats load', async () => {
    const claude = createFakeClaude();
    claude.script(listRequest, () => json(403, sessionInvalidBody));
    renderPanel({ url: `${CLAUDE_ORIGIN}/new`, platform: claude });
    expect(await screen.findByText('Log in to Claude first, then reopen ChatTidy.')).toBeInTheDocument();
  });

  it('explains plainly when Claude changed its API, with copyable details without Chat titles', async () => {
    const claude = createFakeClaude();
    claude.script(listRequest, () => json(200, { conversations: [{ name: 'Secret plans' }] }));
    const { user } = renderPanel({ url: `${CLAUDE_ORIGIN}/new`, platform: claude });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Claude changed something ChatTidy relies on. Nothing was deleted. Check for an update.',
    );

    await user.click(screen.getByRole('button', { name: 'Copy error details' }));

    const copied = await navigator.clipboard.readText();
    expect(JSON.parse(copied)).toMatchObject({
      platform: 'Claude',
      kind: 'ApiChanged',
      endpoint: expect.stringMatching(/^GET \/api\/organizations\/.+\/chat_conversations_v2$/),
      status: 200,
      shape: expect.stringContaining('conversations'),
    });
    expect(copied).not.toContain('Secret');
  });
});

describe('Side panel off a Platform', () => {
  it('tells the user to open chatgpt.com or claude.ai on any other site', async () => {
    renderPanel({ url: 'https://example.com/news' });
    expect(await screen.findByText('Open chatgpt.com or claude.ai to use ChatTidy.')).toBeInTheDocument();
  });

  it('asks for a reload when a Platform tab predates the extension', async () => {
    const chrome = createFakeChrome();
    chrome.openTab(`${CLAUDE_ORIGIN}/new`); // no content script running in it
    render(<Panel chrome={chrome.extensionContext()} />);
    expect(await screen.findByText('Reload this tab to start ChatTidy.')).toBeInTheDocument();
  });
});

describe('Side panel: reopening', () => {
  it('picks up a Workspace switched on the Platform', async () => {
    const claude = createFakeClaude({
      orgs: [
        { uuid: 'org-a', name: 'Personal', chats: makeClaudeChats(1, 'Mine') },
        { uuid: 'org-b', name: 'Acme Team', chats: makeClaudeChats(2, 'Work') },
      ],
      activeOrg: 'org-a',
    });
    const panel = renderPanel({ url: `${CLAUDE_ORIGIN}/new`, platform: claude });
    expect(await screen.findByRole('heading', { name: 'Personal' })).toBeInTheDocument();

    claude.setActiveOrg('org-b');
    panel.reopen();

    expect(await screen.findByRole('heading', { name: 'Acme Team' })).toBeInTheDocument();
    expect(await screen.findByText('Work 2')).toBeInTheDocument();
  });
});
