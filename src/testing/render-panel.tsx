import { expect, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ChromeLike } from '../chrome/chrome-like';
import type { PageContext, RequestFn } from '../platforms/adapter';
import { contentScriptRunsOn, startContentScript } from '../engine/content-script';
import { UNDO_SECONDS } from '../engine/purge';
import { Panel } from '../panel/Panel';
import { startPurgeTracker } from '../background/purge-tracker';
import type { DevLog } from '../dev-log';
import { createFakeChrome, type FakeChrome, type FakeTab } from './fake-chrome';

/**
 * Renders the real side panel against the real content-script engine and
 * Adapters, with only Chrome (in-memory fakes) and the Platform (a fake
 * Platform's request function) faked. Works for any Platform: pass the fake
 * whose origin matches `url`.
 *
 * Time is faked (the Undo countdown, pacing): Testing Library's waits advance
 * it, and `vi.advanceTimersByTimeAsync` steps it explicitly.
 */

export interface FakePlatformForTab {
  request: RequestFn;
  /** `document.cookie` of the Platform tab. */
  cookie?: () => string;
}

export interface RenderPanelOptions {
  /** URL of the active tab. */
  url: string;
  /** The fake Platform behind the tab. Omit for a non-Platform site. */
  platform?: FakePlatformForTab;
  /** Reuse a fake browser (e.g. to reopen the panel). */
  chrome?: FakeChrome;
  /** Turns on the live build's log (src/dev-log.ts) in the tab and the background worker. */
  devLog?: DevLog;
}

export function renderPanel(options: RenderPanelOptions) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  const chrome = options.chrome ?? withBackground(createFakeChrome(), options.devLog);
  let reloads = 0;
  const tab = openPlatformTab(chrome, options.url, options.platform, { onReload: () => (reloads += 1), devLog: options.devLog });
  const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  let view = render(<Panel chrome={chrome.extensionContext()} />);
  return {
    chrome,
    tab,
    user,
    get container() {
      return view.container;
    },
    /** How many times the engine reloaded the Platform tab. */
    pageReloads: () => reloads,
    /** Closes the panel. The engine in the tab keeps running. */
    close: () => view.unmount(),
    /** Closes and reopens the panel against the same tab and engine. */
    reopen() {
      view.unmount();
      view = render(<Panel chrome={chrome.extensionContext()} />);
    },
  };
}

export type RenderedPanel = ReturnType<typeof renderPanel>;
type User = RenderedPanel['user'];

/** Ticks Chats by title, then waits for the Selection count to show them all. */
export async function tick(user: User, ...titles: string[]) {
  for (const t of titles) await user.click(await screen.findByRole('checkbox', { name: t }));
  expect(await screen.findByText(`${titles.length} selected`)).toBeInTheDocument();
}

/** Ticks the first `count` Chats quickly (one click each, without user-event's pacing). */
export async function tickFirst(count: number) {
  await screen.findAllByRole('checkbox');
  for (const box of screen.getAllByRole('checkbox').slice(0, count)) fireEvent.click(box);
  expect(await screen.findByText(`${count} selected`)).toBeInTheDocument();
}

/** A Chat's row in the list. */
export function row(title: string) {
  return screen.getByRole('listitem', { name: title });
}

/** Opens the confirmation for the Selection and confirms with `label`; the Undo countdown starts. */
export async function startPurge(user: User, label: string) {
  await user.click(screen.getByRole('button', { name: 'Delete' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: label }));
}

/** Confirms the Selection with `label` and lets the countdown run out, so the Purge starts. */
export async function confirmPurge(user: User, label: string) {
  await startPurge(user, label);
  await waitOutCountdown();
}

/** A fresh fake browser runs the background worker, as the extension would. */
function withBackground(chrome: FakeChrome, devLog?: DevLog): FakeChrome {
  startPurgeTracker(chrome.extensionContext(), devLog);
  return chrome;
}

/** Lets the Undo countdown run out after confirming, so the Purge starts. */
export async function waitOutCountdown() {
  await act(() => vi.advanceTimersByTimeAsync(UNDO_SECONDS * 1000));
}

/** How the content script in a fake Platform tab runs. */
export interface PlatformPageOptions {
  /** Called when the content script reloads the tab. */
  onReload?: () => void;
  /** Turns on the live build's log (src/dev-log.ts) in the tab. */
  devLog?: DevLog;
}

/** Opens a tab and, as Chrome would, starts the content script if the URL matches. */
export function openPlatformTab(
  chrome: FakeChrome,
  url: string,
  platform?: FakePlatformForTab,
  page: PlatformPageOptions = {},
): FakeTab {
  const tab = chrome.openTab(url);
  startPlatformPage(tab, tab.chrome, platform, page);
  return tab;
}

/** Reloads a Platform tab in place (same id) and, as Chrome would, starts a fresh content script. */
export function reloadPlatformTab(tab: FakeTab, platform?: FakePlatformForTab) {
  startPlatformPage(tab, tab.reload(), platform);
}

function startPlatformPage(
  tab: FakeTab,
  tabChrome: ChromeLike,
  platform?: FakePlatformForTab,
  { onReload = () => {}, devLog }: PlatformPageOptions = {},
) {
  if (!contentScriptRunsOn(tab.url)) return;
  const page: PageContext = { url: () => tab.url, cookie: platform?.cookie ?? (() => '') };
  const request: RequestFn =
    platform?.request ?? (async () => new Response('no fake Platform given', { status: 599 }));
  startContentScript({ chrome: tabChrome, page, request, reloadPage: onReload, devLog });
}
