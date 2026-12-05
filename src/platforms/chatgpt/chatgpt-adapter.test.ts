import { describe, expect, it } from 'vitest';
import { createChatGptAdapter } from './chatgpt-adapter';
import {
  CHATGPT_ORIGIN,
  createFakeChatGpt,
  makeChatGptChats,
  type FakeChatGpt,
} from '../../testing/fake-chatgpt';

function adapterOn(fake: FakeChatGpt, path = '/') {
  return createChatGptAdapter({ url: () => `${CHATGPT_ORIGIN}${path}`, cookie: fake.cookie }, fake.request);
}

describe('ChatGPT Adapter: listing', () => {
  it('lists every Chat across all pages, reporting a running count', async () => {
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(250) }] });
    const adapter = adapterOn(fake);
    const workspace = await adapter.getWorkspace();
    const counts: number[] = [];

    const list = await adapter.listChats(workspace, (n) => counts.push(n));

    expect(list.chats).toHaveLength(250);
    expect(list.chats[0]).toEqual({
      id: '68800000-0000-8000-8000-000000000001',
      title: 'Chat 1',
      updatedAt: '2026-11-30T00:00:00.000000Z',
      isProtected: false,
      project: null,
      hasShareLink: false,
    });
    expect(list.chats.at(-1)?.title).toBe('Chat 250');
    expect(counts).toEqual([100, 200, 250]);
  });
});

const P_TAX = 'g-p-00000000000000000000000000000001';
const P_TRIP = 'g-p-00000000000000000000000000000002';
const P_EMPTY = 'g-p-00000000000000000000000000000003';

describe('ChatGPT Adapter: Chats', () => {
  it('marks pinned Chats Protected and reports Projects, including pinned Projects missing from the main list', async () => {
    const fake = createFakeChatGpt({
      accounts: [
        {
          id: 'acct-1',
          projects: [
            { id: P_TAX, name: 'Taxes' },
            { id: P_TRIP, name: 'Trip', pinned: true },
            { id: P_EMPTY, name: 'Empty' },
          ],
          chats: [
            { id: 'a', title: 'Pinned', update_time: '2026-11-05T00:00:00.000000Z', pinned_time: '2026-11-05T01:00:00.000000Z' },
            { id: 'b', title: 'Receipts', update_time: '2026-11-04T00:00:00.000000Z', project: P_TAX },
            { id: 'c', title: 'Flights', update_time: '2026-11-03T00:00:00.000000Z', project: P_TRIP },
            { id: 'd', title: 'Plain', update_time: '2026-11-02T00:00:00.000000Z' },
          ],
        },
      ],
    });
    const adapter = adapterOn(fake);

    const { chats } = await adapter.listChats(await adapter.getWorkspace());

    expect(chats.map((c) => [c.title, c.isProtected, c.project])).toEqual([
      ['Pinned', true, null],
      ['Receipts', false, { id: P_TAX, name: 'Taxes' }],
      ['Flights', false, { id: P_TRIP, name: 'Trip' }],
      ['Plain', false, null],
    ]);
  });

  it('walks every page of a Project with many Chats', async () => {
    const inProject = makeChatGptChats(120, 'Trip').map((c) => ({ ...c, project: P_TRIP }));
    const fake = createFakeChatGpt({
      accounts: [{ id: 'acct-1', projects: [{ id: P_TRIP, name: 'Trip', pinned: true }], chats: inProject }],
    });
    const adapter = adapterOn(fake);

    const { chats } = await adapter.listChats(await adapter.getWorkspace());

    expect(chats).toHaveLength(120);
  });

  it('identifies the Chat open in the tab, also inside a Project or custom GPT', () => {
    const fake = createFakeChatGpt();
    const id = makeChatGptChats(1)[0]!.id;

    expect(adapterOn(fake, `/c/${id}`).currentOpenChatId()).toBe(id);
    expect(adapterOn(fake, `/g/g-p-0123-trip/c/${id}`).currentOpenChatId()).toBe(id);
    expect(adapterOn(fake, '/').currentOpenChatId()).toBeNull();
    expect(adapterOn(fake, `/share/${id}`).currentOpenChatId()).toBeNull();
  });

  it('reads only listing endpoints, never message contents', async () => {
    const fake = createFakeChatGpt({
      accounts: [{ id: 'acct-1', projects: [{ id: P_TAX, name: 'Taxes' }], chats: makeChatGptChats(5) }],
    });

    await list(adapterOn(fake));

    for (const r of fake.requests) {
      expect(r.method).toBe('GET');
      expect(r.url.pathname).not.toMatch(/^\/backend-api\/conversation\//);
    }
  });
});

async function list(adapter: ReturnType<typeof adapterOn>) {
  return adapter.listChats(await adapter.getWorkspace());
}

describe('ChatGPT Adapter: Workspace', () => {
  it('names a personal account "Personal"', async () => {
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-me' }] });
    expect(await adapterOn(fake).getWorkspace()).toEqual({ id: 'acct-me', name: 'Personal' });
  });

  it('uses the Team Workspace the session is on, by name', async () => {
    const fake = createFakeChatGpt({
      accounts: [{ id: 'acct-me' }, { id: 'acct-team', name: 'Acme Team' }],
      activeAccount: 'acct-team',
    });
    expect(await adapterOn(fake).getWorkspace()).toEqual({ id: 'acct-team', name: 'Acme Team' });
  });

  it('lists only the active Workspace', async () => {
    const fake = createFakeChatGpt({
      accounts: [
        { id: 'acct-me', chats: makeChatGptChats(2, 'Mine') },
        { id: 'acct-team', name: 'Acme Team', chats: makeChatGptChats(3, 'Work') },
      ],
      activeAccount: 'acct-team',
    });
    const { chats } = await list(adapterOn(fake));
    expect(chats.map((c) => c.title)).toEqual(['Work 1', 'Work 2', 'Work 3']);
  });
});

describe('ChatGPT Adapter: detect', () => {
  it('says a non-ChatGPT tab is not this Platform', async () => {
    const fake = createFakeChatGpt();
    const adapter = createChatGptAdapter({ url: () => 'https://claude.ai/new', cookie: () => '' }, fake.request);
    expect(await adapter.detect()).toEqual({ kind: 'notThisPlatform' });
    expect(fake.requests).toHaveLength(0);
  });

  it('reports logged out when the session has no access token', async () => {
    expect(await adapterOn(createFakeChatGpt({ loggedOut: true })).detect()).toEqual({ kind: 'loggedOut' });
  });

  it('reports logged in', async () => {
    expect(await adapterOn(createFakeChatGpt()).detect()).toEqual({ kind: 'loggedIn' });
  });
});

describe('ChatGPT Adapter: deleting', () => {
  it('deletes one Chat per request through DELETE /backend-api/conversation/id/{id}', async () => {
    const chats = makeChatGptChats(3);
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats }] });
    const adapter = adapterOn(fake);
    const workspace = await adapter.getWorkspace();

    expect(adapter.purgeProfile.batchSize).toBe(1);
    expect(await adapter.deleteChats(workspace, [chats[0]!.id])).toEqual([{ id: chats[0]!.id, ok: true }]);
    expect(await adapter.deleteChats(workspace, [chats[2]!.id])).toEqual([{ id: chats[2]!.id, ok: true }]);

    expect(fake.chats().map((c) => c.title)).toEqual(['Chat 2']);
    const deletes = fake.requests.filter((r) => r.method === 'DELETE');
    expect(deletes.map((r) => r.path)).toEqual([
      `/backend-api/conversation/id/${chats[0]!.id}?delete_generated_artifacts=true&delete_uploaded_artifacts=true`,
      `/backend-api/conversation/id/${chats[2]!.id}?delete_generated_artifacts=true&delete_uploaded_artifacts=true`,
    ]);
    expect(deletes[0]!.headers.get('chatgpt-account-id')).toBe('acct-1');
    expect(deletes[0]!.headers.get('authorization')).toMatch(/^Bearer /);
  });

  it('revokes a Chat\'s Share Link before deleting it', async () => {
    const chats = makeChatGptChats(2);
    const fake = createFakeChatGpt({
      accounts: [{ id: 'acct-1', chats, shares: [{ id: 'share-1', conversation_id: chats[0]!.id }] }],
    });
    const adapter = adapterOn(fake);
    const workspace = await adapter.getWorkspace();
    const listed = await adapter.listChats(workspace);
    expect(listed.chats.map((c) => c.hasShareLink)).toEqual([true, false]);

    const outcomes = await adapter.deleteChats(workspace, [chats[0]!.id]);

    expect(outcomes).toEqual([{ id: chats[0]!.id, ok: true }]);
    expect(fake.shares()).toEqual([]);
    expect(fake.requests.filter((r) => r.method === 'DELETE').map((r) => r.url.pathname)).toEqual([
      '/backend-api/share/share-1',
      `/backend-api/conversation/id/${chats[0]!.id}`,
    ]);
  });

  it('finds Share Links itself when deleting without a fresh listing', async () => {
    const chats = makeChatGptChats(1);
    const fake = createFakeChatGpt({
      accounts: [{ id: 'acct-1', chats, shares: [{ id: 'share-1', conversation_id: chats[0]!.id }] }],
    });
    const adapter = adapterOn(fake);

    await adapter.deleteChats(await adapter.getWorkspace(), [chats[0]!.id]);

    expect(fake.shares()).toEqual([]);
    expect(fake.chats()).toEqual([]);
  });

  it('fetches the Share Links once, even for deletes sent side by side', async () => {
    const chats = makeChatGptChats(4);
    const fake = createFakeChatGpt({
      accounts: [{ id: 'acct-1', chats, shares: [{ id: 'share-1', conversation_id: chats[3]!.id }] }],
    });
    const adapter = adapterOn(fake);
    const workspace = await adapter.getWorkspace();

    await Promise.all(chats.map((c) => adapter.deleteChats(workspace, [c.id])));

    expect(fake.requests.filter((r) => r.url.pathname === '/backend-api/shared_conversations')).toHaveLength(1);
    expect(fake.chats()).toEqual([]);
    expect(fake.shares()).toEqual([]);
  });

  it('does not delete a Chat whose Share Link could not be revoked', async () => {
    const chats = makeChatGptChats(1);
    const fake = createFakeChatGpt({
      accounts: [{ id: 'acct-1', chats, shares: [{ id: 'share-1', conversation_id: chats[0]!.id }] }],
    });
    fake.script({ method: 'DELETE', path: /^\/backend-api\/share\// }, () => new Response('{}', { status: 500 }));
    const adapter = adapterOn(fake);

    const outcomes = await adapter.deleteChats(await adapter.getWorkspace(), [chats[0]!.id]);

    expect(outcomes).toMatchObject([{ id: chats[0]!.id, ok: false, failure: { kind: 'Transient' } }]);
    expect(fake.chats()).toHaveLength(1);
  });

  it('reports a Chat that is already gone as NotFound', async () => {
    const fake = createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(1) }] });
    const adapter = adapterOn(fake);
    const missing = '68800000-0000-8000-8000-0000000000ff';

    const outcomes = await adapter.deleteChats(await adapter.getWorkspace(), [missing]);

    expect(outcomes).toMatchObject([{ id: missing, ok: false, failure: { kind: 'NotFound' } }]);
  });
});

describe('ChatGPT Adapter: failures', () => {
  const deleteChat = { method: 'DELETE', path: /^\/backend-api\/conversation\/id\// };
  const deleteOne = async (fake: FakeChatGpt) => {
    const adapter = adapterOn(fake);
    const [outcome] = await adapter.deleteChats(await adapter.getWorkspace(), [fake.chats()[0]!.id]);
    return outcome;
  };
  const withChats = () => createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(2, 'Secret') }] });

  it('sorts a 429 with Retry-After into RateLimited with the requested wait', async () => {
    const fake = withChats();
    fake.script(deleteChat, () => new Response('{"detail":"Too many requests"}', { status: 429, headers: { 'retry-after': '48' } }));
    expect(await deleteOne(fake)).toMatchObject({ ok: false, failure: { kind: 'RateLimited', retryAfterMs: 48_000 } });
    expect(fake.chats()).toHaveLength(2);
  });

  it('sorts a 429 without Retry-After into RateLimited with no wait given', async () => {
    const fake = withChats();
    fake.script(deleteChat, () => new Response('', { status: 429 }));
    const outcome = await deleteOne(fake);
    expect(outcome).toMatchObject({ ok: false, failure: { kind: 'RateLimited' } });
    expect(outcome?.ok === false && outcome.failure.retryAfterMs).toBeUndefined();
  });

  it('sorts a 500 and a network error that persist into Transient', async () => {
    const fake = withChats();
    fake.script(deleteChat, () => new Response('{}', { status: 502 }), { times: 2 });
    expect(await deleteOne(fake)).toMatchObject({ ok: false, failure: { kind: 'Transient' } });

    const before = fake.requestsMatching(deleteChat).length;
    fake.script(deleteChat, () => Promise.reject(new TypeError('Failed to fetch')));
    expect(await deleteOne(fake)).toMatchObject({ ok: false, failure: { kind: 'Transient' } });
    // A network error is not asked again.
    expect(fake.requestsMatching(deleteChat)).toHaveLength(before + 1);
    expect(fake.chats()).toHaveLength(2);
  });

  it('asks again after a 500, which can come back after the Chat was deleted', async () => {
    // Live (2026-12-05): under 8 deletes in flight, 2 of 45 answered 500
    // "Something went wrong." yet were deleted; asking again answered 404.
    const fake = withChats();
    const target = fake.chats()[0]!.id;
    fake.script(deleteChat, async (req) => {
      await fake.request(req.path, { method: 'DELETE', headers: req.headers });
      return new Response('{"detail":"Something went wrong."}', { status: 500 });
    });

    expect(await deleteOne(fake)).toMatchObject({ id: target, ok: false, failure: { kind: 'NotFound' } });
    expect(fake.chats().map((c) => c.id)).not.toContain(target);
    expect(fake.requestsMatching(deleteChat)).toHaveLength(3);
  });

  it('deletes on the second try when the first answer was a passing 500', async () => {
    const fake = withChats();
    fake.script(deleteChat, () => new Response('{}', { status: 500 }));

    expect(await deleteOne(fake)).toMatchObject({ ok: true });
    expect(fake.chats()).toHaveLength(1);
  });

  it('sorts a Cloudflare challenge into ApiChanged', async () => {
    const fake = withChats();
    fake.script(deleteChat, () => new Response('<html>Just a moment...</html>', { status: 403, headers: { 'cf-mitigated': 'challenge' } }));
    expect(await deleteOne(fake)).toMatchObject({ ok: false, failure: { kind: 'ApiChanged', details: { status: 403 } } });
  });

  it('reports a changed list shape as ApiChanged, without Chat titles', async () => {
    const fake = withChats();
    fake.script({ path: '/backend-api/conversations' }, () => new Response(JSON.stringify({ conversations: [{ title: 'Secret 1' }] }), { status: 200 }));

    const err = await list(adapterOn(fake)).catch((e: unknown) => e);

    expect(err).toMatchObject({ kind: 'ApiChanged', details: { endpoint: 'GET /backend-api/conversations', status: 200 } });
    expect(JSON.stringify((err as { details: unknown }).details)).not.toContain('Secret');
  });

  it('reports a 429 while listing as RateLimited', async () => {
    const fake = withChats();
    fake.script({ path: '/backend-api/conversations' }, () => new Response('{}', { status: 429, headers: { 'retry-after': '5' } }));
    await expect(list(adapterOn(fake))).rejects.toMatchObject({ kind: 'RateLimited', retryAfterMs: 5000 });
  });

  it('fetches a fresh access token once when the old one expires', async () => {
    const fake = withChats();
    const adapter = adapterOn(fake);
    const workspace = await adapter.getWorkspace();
    fake.expireToken();

    const { chats } = await adapter.listChats(workspace);

    expect(chats).toHaveLength(2);
  });
});
