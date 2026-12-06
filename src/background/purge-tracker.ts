import type { ChromeLike, MessageListener } from '../chrome/chrome-like';
import { isEngineStarted, isViewBroadcast } from '../engine/protocol';
import { haltMessage } from '../engine/failure-messages';
import { tally, type PurgeState } from '../engine/purge';
import type { DevLog } from '../dev-log';

/**
 * The background worker's part of a Purge: it follows the engine's view
 * broadcasts from each Platform tab, shows "done/total" on the ChatTidy icon
 * while a Purge runs, and, for a paced (background) Purge, shows a Chrome
 * notification when it finishes. A fixed-pacing Purge (Claude) finishes
 * almost at once, so it gets no notification.
 */

const BADGE_COLOR = '#4b5563';

/**
 * `devLog` (the live build only, src/dev-log.ts) gets the badge and
 * notification calls Chrome refused; otherwise they fail silently.
 */
export function startPurgeTracker(chrome: ChromeLike, devLog?: DevLog): { stop(): void } {
  const reportFailure = (api: string) => (e: unknown) => devLog?.({ kind: 'chrome refused', api, reason: e instanceof Error ? e.message : String(e) });
  /** Tabs showing a badge. */
  const badged = new Set<number>();
  /** Tabs whose running Purge is paced adaptively: notify when it ends. */
  const paced = new Set<number>();

  const setBadge = (tabId: number, text: string) => {
    void chrome.action.setBadgeText({ tabId, text }).catch(reportFailure('action.setBadgeText'));
  };

  function follow(tabId: number, platformName: string | null, purge: PurgeState | null) {
    if (purge && (purge.state === 'running' || purge.state === 'reconciling')) {
      const { done, total } = tally(purge.statuses);
      if (!badged.has(tabId)) {
        badged.add(tabId);
        void chrome.action
          .setBadgeBackgroundColor({ tabId, color: BADGE_COLOR })
          .catch(reportFailure('action.setBadgeBackgroundColor'));
      }
      setBadge(tabId, `${done}/${total}`);
      if (purge.state === 'running' && purge.etaMs !== undefined) paced.add(tabId);
      return;
    }
    if (badged.delete(tabId)) setBadge(tabId, '');
    if (!paced.delete(tabId) || !purge || !platformName) return;
    const message =
      purge.state === 'summary'
        ? summaryMessage(platformName, tally(purge.statuses))
        : purge.state === 'halted'
          ? haltMessage(platformName, purge.failure)
          : null;
    if (!message) return;
    void chrome.notifications
      .create(`chattidy-purge-${tabId}-${Date.now()}`, {
        type: 'basic',
        iconUrl: chrome.runtime.getURL('icon/128.png'),
        title: 'ChatTidy',
        message,
      })
      .catch(reportFailure('notifications.create'));
  }

  const listener: MessageListener = (message, sender) => {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return;
    // The tab reloaded: any Purge in it ended with its page, unfinished.
    if (isEngineStarted(message)) return follow(tabId, null, null);
    if (!isViewBroadcast(message)) return;
    const { view } = message;
    follow(tabId, view.phase === 'ready' ? view.platformName : null, view.phase === 'ready' ? view.purge : null);
  };
  chrome.runtime.onMessage.addListener(listener);
  return { stop: () => chrome.runtime.onMessage.removeListener(listener) };
}

const chats = (n: number) => `${n} ${n === 1 ? 'chat' : 'chats'}`;

function summaryMessage(platformName: string, { deleted, failed }: { deleted: number; failed: number }) {
  return failed > 0
    ? `Deleted ${chats(deleted)} on ${platformName}. ${failed} failed.`
    : `Deleted ${chats(deleted)} on ${platformName}.`;
}
