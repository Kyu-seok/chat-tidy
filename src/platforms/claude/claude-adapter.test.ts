import { describe, expect, it } from 'vitest';
import { createClaudeAdapter } from './claude-adapter';
import { CLAUDE_ORIGIN, createFakeClaude, makeClaudeChats, type FakeClaude } from '../../testing/fake-claude';

function adapterOn(fake: FakeClaude, path = '/recents') {
  return createClaudeAdapter({ url: () => `${CLAUDE_ORIGIN}${path}`, cookie: fake.cookie }, fake.request);
}

describe('Claude Adapter: listing', () => {
  it('lists every Chat across all pages, reporting a running count', async () => {
    const fake = createFakeClaude({
      orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(250) }],
    });
    const adapter = adapterOn(fake);
    const workspace = await adapter.getWorkspace();
    const counts: number[] = [];

    const list = await adapter.listChats(workspace, (n) => counts.push(n));

    expect(list.chats).toHaveLength(250);
    expect(list.chats[0]).toEqual({
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Chat 1',
      updatedAt: '2026-11-30T00:00:00.000000Z',
      isProtected: false,
      project: null,
    });
    expect(list.chats.at(-1)?.title).toBe('Chat 250');
    expect(counts).toEqual([100, 200, 250]);
  });
});

describe('Claude Adapter: Chats', () => {
  it('marks starred Chats Protected and carries their Project', async () => {
    const fake = createFakeClaude({
      orgs: [
        {
          uuid: 'org-1',
          name: 'Personal',
          chats: [
            { uuid: 'a', name: 'Starred', updated_at: '2026-11-02T00:00:00.000000Z', is_starred: true },
            {
              uuid: 'b',
              name: 'In project',
              updated_at: '2026-11-01T00:00:00.000000Z',
              project: { uuid: 'p-1', name: 'Taxes' },
            },
          ],
        },
      ],
    });
    const adapter = adapterOn(fake);

    const { chats } = await adapter.listChats(await adapter.getWorkspace());

    expect(chats.map((c) => [c.title, c.isProtected, c.project])).toEqual([
      ['Starred', true, null],
      ['In project', false, { id: 'p-1', name: 'Taxes' }],
    ]);
  });

  it('identifies the Chat open in the tab', async () => {
    const chats = makeClaudeChats(3);
    const fake = createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats }] });
    const adapter = adapterOn(fake, `/chat/${chats[1]!.uuid}`);

    const list = await adapter.listChats(await adapter.getWorkspace());

    expect(list.openChatId).toBe(chats[1]!.uuid);
  });

  it('reads only the Platform API, never message contents', async () => {
    const fake = createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'Personal', chats: makeClaudeChats(5) }] });
    const adapter = adapterOn(fake);

    await adapter.listChats(await adapter.getWorkspace());

    for (const r of fake.requests) {
      expect(r.method).toBe('GET');
      expect(r.url.pathname).toMatch(/^\/api\/organizations(\/org-1\/chat_conversations_v2)?$/);
    }
  });
});

describe('Claude Adapter: Workspace', () => {
  const orgs = [
    { uuid: 'org-a', name: 'Alice Personal', chats: [] },
    { uuid: 'org-b', name: 'Acme Team', chats: [] },
  ];

  it('uses the org the tab last activated', async () => {
    const fake = createFakeClaude({ orgs, activeOrg: 'org-b' });
    expect(await adapterOn(fake).getWorkspace()).toEqual({ id: 'org-b', name: 'Acme Team' });
  });

  it('picks up a Workspace switch on the next call', async () => {
    const fake = createFakeClaude({ orgs, activeOrg: 'org-a' });
    const adapter = adapterOn(fake);
    await adapter.getWorkspace();
    fake.setActiveOrg('org-b');
    expect((await adapter.getWorkspace()).name).toBe('Acme Team');
  });

  it('falls back to the only chat org when the cookie is missing, ignoring API-only orgs', async () => {
    const fake = createFakeClaude({
      orgs: [
        { uuid: 'org-a', name: 'Alice Personal' },
        { uuid: 'org-api', name: 'API org', capabilities: ['api'] },
      ],
      activeOrg: null,
    });
    expect(await adapterOn(fake).getWorkspace()).toEqual({ id: 'org-a', name: 'Alice Personal' });
  });
});

describe('Claude Adapter: detect', () => {
  it('says a non-Claude tab is not this Platform', async () => {
    const fake = createFakeClaude();
    const adapter = createClaudeAdapter({ url: () => 'https://example.com/', cookie: () => '' }, fake.request);
    expect(await adapter.detect()).toEqual({ kind: 'notThisPlatform' });
    expect(fake.requests).toHaveLength(0);
  });

  it.each([401, 403] as const)('reports logged out on %i', async (status) => {
    const fake = createFakeClaude({ loggedOut: status });
    expect(await adapterOn(fake).detect()).toEqual({ kind: 'loggedOut' });
  });

  it('reports logged in', async () => {
    expect(await adapterOn(createFakeClaude()).detect()).toEqual({ kind: 'loggedIn' });
  });
});

describe('Claude Adapter: failures while listing', () => {
  const list = async (fake: FakeClaude) => {
    const adapter = adapterOn(fake);
    return adapter.listChats(await adapter.getWorkspace());
  };
  const chatsPath = { path: /chat_conversations_v2$/ };

  it('reports a changed response shape as ApiChanged, without Chat titles', async () => {
    const fake = createFakeClaude({ orgs: [{ uuid: 'org-1', name: 'P', chats: makeClaudeChats(2, 'Secret') }] });
    fake.script(chatsPath, () => new Response(JSON.stringify({ items: [{ name: 'Secret 1' }] }), { status: 200 }));

    const err = await list(fake).catch((e: unknown) => e);

    expect(err).toMatchObject({ kind: 'ApiChanged', details: { endpoint: 'GET /api/organizations/org-1/chat_conversations_v2', status: 200 } });
    expect(JSON.stringify((err as { details: unknown }).details)).not.toContain('Secret');
  });

  it('reports 429 as RateLimited with the requested wait', async () => {
    const fake = createFakeClaude();
    fake.script(chatsPath, () => new Response('{}', { status: 429, headers: { 'retry-after': '7' } }));
    await expect(list(fake)).rejects.toMatchObject({ kind: 'RateLimited', retryAfterMs: 7000 });
  });

  it('reports 500 as Transient', async () => {
    const fake = createFakeClaude();
    fake.script(chatsPath, () => new Response('{}', { status: 500 }));
    await expect(list(fake)).rejects.toMatchObject({ kind: 'Transient' });
  });
});
