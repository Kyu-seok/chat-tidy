import type { AdapterFailure } from '../platforms/adapter';
import type { HaltFailure } from './purge';

/** What ChatTidy tells the user when something goes wrong: every failure message in one place. */

const changed = (platformName: string, deleted: 'Nothing was deleted.' | 'Nothing else was deleted.') =>
  `${platformName} changed something ChatTidy relies on. ${deleted} Check for an update.`;

/** A halted Purge (panel and notification). */
export function haltMessage(platformName: string, { kind, details }: HaltFailure): string {
  if (kind === 'RateLimited') return `${platformName} is limiting requests. Try again later.`;
  if (details.loggedOut) return `You've been logged out of ${platformName}. Log in and start the Purge again.`;
  return changed(platformName, 'Nothing else was deleted.');
}

/** Loading the Chats failed (`failure` is undefined for an error that isn't the Adapter's). */
export function loadErrorMessage(platformName: string, failure: AdapterFailure | undefined): string {
  return failure?.kind === 'ApiChanged'
    ? changed(platformName, 'Nothing was deleted.')
    : `ChatTidy couldn't load your Chats from ${platformName}. Try again in a moment.`;
}
