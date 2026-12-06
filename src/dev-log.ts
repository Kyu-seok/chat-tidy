import type { RequestFn } from './platforms/adapter';

/**
 * The live build's log (ticket #15), read by a live-test agent through the
 * page's console (scripts/live/README.md). Only `npm run build:live` turns it
 * on; in a store build `devLog` is undefined and the bundler drops the logging.
 * Ids and paths only, never titles, bodies, tokens or emails (PRIVACY.md).
 */

export type DevLog = (...parts: unknown[]) => void;

export const devLog: DevLog | undefined =
  import.meta.env.MODE === 'live' ? (...parts) => console.debug('[ChatTidy]', ...parts) : undefined;

/** Logs each request as method, path (no query), status and milliseconds taken. */
export function logRequests(request: RequestFn, log: DevLog): RequestFn {
  return async (path, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const bare = path.split(/[?#]/)[0];
    const start = Date.now();
    const res = await request(path, init);
    log(method, bare, res.status, Date.now() - start);
    return res;
  };
}
