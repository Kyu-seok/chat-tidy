import { describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import { confirmPurge, reloadPlatformTab, renderPanel, row, tick } from '../testing/render-panel';
import { json } from '../testing/fake-platform';
import { CHATGPT_ORIGIN, createFakeChatGpt, deleteRequest, makeChatGptChats } from '../testing/fake-chatgpt';
import { CHATGPT_PACING } from '../platforms/chatgpt/chatgpt-adapter';

/**
 * The list stays usable while a Purge runs (#13): the Purge owns the Chats it
 * was confirmed with, and the user builds the next Selection meanwhile. Real
 * panel, engine and Adapter over a fake chatgpt.com (paced, so a Purge takes
 * a while).
 */

function chatGptWith(count: number) {
  return createFakeChatGpt({ accounts: [{ id: 'acct-1', chats: makeChatGptChats(count) }] });
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('Side panel: during a Purge', () => {
  it('confirming hands the Chats to the Purge; other Chats can be ticked into a new Selection meanwhile', async () => {
    const fake = chatGptWith(20);
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await tick(panel.user, 'Chat 1', 'Chat 2', 'Chat 3');

    await confirmPurge(panel.user, 'Delete 3 chats');

    expect(await screen.findByText('0 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 3' })).toBeDisabled();
    await panel.user.click(screen.getByRole('checkbox', { name: 'Chat 10' }));
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 10' })).toBeChecked();
  });

  it('"Select all visible" skips the Chats the Purge owns', async () => {
    const fake = chatGptWith(10);
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await tick(panel.user, 'Chat 1', 'Chat 2');
    await confirmPurge(panel.user, 'Delete 2 chats');

    await panel.user.click(await screen.findByRole('button', { name: 'Select all visible' }));

    expect(await screen.findByText('8 selected')).toBeInTheDocument();
  });

  it('drops each Chat from the list once its delete is answered', async () => {
    const fake = chatGptWith(5);
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await tick(panel.user, 'Chat 1', 'Chat 2', 'Chat 3');
    const first = fake.hold(deleteRequest);

    await confirmPurge(panel.user, 'Delete 3 chats');
    await first.reached;
    // Chats 2 and 3 go out beside the held Chat 1 (the pacing starts with 3 or more in flight).
    await advance(3 * CHATGPT_PACING.initialGapMs);

    expect(within(row('Chat 1')).getByText('Waiting')).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: 'Chat 2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: 'Chat 3' })).not.toBeInTheDocument();
    expect(screen.getByText('3 Chats')).toBeInTheDocument();

    first.release();
    expect(await screen.findByText('3 deleted')).toBeInTheDocument();
    expect(screen.queryByRole('listitem', { name: 'Chat 1' })).not.toBeInTheDocument();
  });

  it('a failed Chat stays listed, locked, and is back in the Selection when dismissed', async () => {
    const fake = chatGptWith(5);
    const failing = fake.chats()[1]!.id;
    // A 500 is asked once more; both answer 500 and the Chat stays on ChatGPT.
    fake.script({ method: 'DELETE', path: new RegExp(failing) }, () => json(500, { detail: 'Something went wrong.' }), {
      times: 2,
    });
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await tick(panel.user, 'Chat 1', 'Chat 2', 'Chat 3');

    await confirmPurge(panel.user, 'Delete 3 chats');

    expect(await screen.findByText('2 deleted · 1 failed')).toBeInTheDocument();
    expect(within(row('Chat 2')).getByText('Failed')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).toBeDisabled();
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    await panel.user.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByRole('button', { name: 'Delete' });
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Chat 2' })).toBeChecked();
  });

  it('clearing the Selection on the summary also clears what is saved', async () => {
    const fake = chatGptWith(5);
    const failing = fake.chats()[1]!.id;
    fake.script({ method: 'DELETE', path: new RegExp(failing) }, () => json(500, { detail: 'Something went wrong.' }), {
      times: 2,
    });
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await tick(panel.user, 'Chat 1', 'Chat 2');
    await confirmPurge(panel.user, 'Delete 2 chats');
    expect(await screen.findByText('1 deleted · 1 failed')).toBeInTheDocument();

    await panel.user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(await screen.findByText('0 selected')).toBeInTheDocument();

    // The tab reloads before the summary is dismissed; the panel stays open.
    reloadPlatformTab(panel.tab, fake);
    expect(await screen.findByRole('checkbox', { name: 'Chat 2' })).not.toBeChecked();
    expect(screen.getByText('0 selected')).toBeInTheDocument();
  });

  it('offers Delete again only once the Purge is dismissed', async () => {
    const fake = chatGptWith(10);
    const panel = renderPanel({ url: `${CHATGPT_ORIGIN}/`, platform: fake });
    await tick(panel.user, 'Chat 1', 'Chat 2');
    await confirmPurge(panel.user, 'Delete 2 chats');
    await panel.user.click(await screen.findByRole('checkbox', { name: 'Chat 5' }));

    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    await advance(30_000);
    expect(await screen.findByText('2 deleted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    await panel.user.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeEnabled();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });
});
