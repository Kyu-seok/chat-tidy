import { render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { PageContext, RequestFn } from '../platforms/adapter';
import { contentScriptRunsOn, startContentScript } from '../engine/content-script';
import { Panel } from '../panel/Panel';
import { createFakeChrome, type FakeChrome, type FakeTab } from './fake-chrome';

/**
 * Renders the real side panel against the real content-script engine and
 * Adapters, with only Chrome (in-memory fakes) and the Platform (a fake
 * Platform's request function) faked. Works for any Platform: pass the fake
 * whose origin matches `url`.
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
  const chrome = options.chrome ?? createFakeChrome();
  let reloads = 0;
  const tab = openPlatformTab(chrome, options.url, options.platform, () => (reloads += 1));
  const user = userEvent.setup();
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
