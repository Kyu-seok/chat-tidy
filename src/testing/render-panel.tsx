import { vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { PageContext, RequestFn } from '../platforms/adapter';
import { contentScriptRunsOn, startContentScript } from '../engine/content-script';
import { UNDO_SECONDS } from '../engine/purge';
import { Panel } from '../panel/Panel';
import { startPurgeTracker } from '../background/purge-tracker';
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
}

export function renderPanel(options: RenderPanelOptions) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  const chrome = options.chrome ?? withBackground(createFakeChrome());
  let reloads = 0;
  const tab = openPlatformTab(chrome, options.url, options.platform, () => (reloads += 1));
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

/** A fresh fake browser runs the background worker, as the extension would. */
function withBackground(chrome: FakeChrome): FakeChrome {
  startPurgeTracker(chrome.extensionContext());
  return chrome;
}

/** Lets the Undo countdown run out after confirming, so the Purge starts. */
export async function waitOutCountdown() {
  await act(() => vi.advanceTimersByTimeAsync(UNDO_SECONDS * 1000));
}

/** Opens a tab and, as Chrome would, starts the content script if the URL matches. */
export function openPlatformTab(
  chrome: FakeChrome,
  url: string,
  platform?: FakePlatformForTab,
  onReload: () => void = () => {},
): FakeTab {
  const tab = chrome.openTab(url);
  if (contentScriptRunsOn(url)) {
    const page: PageContext = { url: () => tab.url, cookie: platform?.cookie ?? (() => '') };
    const request: RequestFn =
      platform?.request ?? (async () => new Response('no fake Platform given', { status: 599 }));
    startContentScript({ chrome: tab.chrome, page, request, reloadPage: onReload });
  }
  return tab;
}
