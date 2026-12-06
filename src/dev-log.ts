import type { RequestFn } from './platforms/adapter';

/**
 * The live build's log (issue #15), read by a live-test agent through the
 * page's console (scripts/live/README.md). Only `npm run build:live` turns it
 * on; in a store build `devLog` is undefined and the bundler drops the logging.
 * Ids and paths only, never titles, bodies, tokens, emails or a request
 * error's message (PRIVACY.md).
 *
 * It logs at `console.info`: DevTools hides `console.debug` (Verbose) by
 * default, the service worker's console included.
 */

export type DevLogEntry =
  /** A Platform request that got an answer. `path` has no query or fragment. */
  | { kind: 'request'; method: string; path: string; status: number; ms: number }
  /** A Platform request that threw (network error, abort): `error` is the error's name only. */
  | { kind: 'request threw'; method: string; path: string; error: string; ms: number }
  /** A badge or notification call Chrome refused, with Chrome's reason. */
  | { kind: 'chrome refused'; api: string; reason: string };

export type DevLog = (entry: DevLogEntry) => void;

/** The one console line an entry is logged as, after the `[ChatTidy]` prefix. */
export function formatDevLogEntry(entry: DevLogEntry): string {
  switch (entry.kind) {
    case 'request':
      return `${entry.method} ${entry.path} ${entry.status} ${entry.ms}ms`;
    case 'request threw':
      return `${entry.method} ${entry.path} threw ${entry.error} ${entry.ms}ms`;
    case 'chrome refused':
      return `${entry.api} failed: ${entry.reason}`;
  }
}

export const devLog: DevLog | undefined =
  import.meta.env.MODE === 'live' ? (entry) => console.info('[ChatTidy]', formatDevLogEntry(entry)) : undefined;

/** Logs each request, answered or thrown, with its method, path without query, and milliseconds taken. */
export function logRequests(request: RequestFn, log: DevLog): RequestFn {
  return async (path, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const pathOnly = path.split(/[?#]/)[0]!;
    const start = Date.now();
    let res: Response;
    try {
      res = await request(path, init);
    } catch (e) {
      const error = e instanceof Error ? e.name : typeof e;
      log({ kind: 'request threw', method, path: pathOnly, error, ms: Date.now() - start });
      throw e;
    }
    log({ kind: 'request', method, path: pathOnly, status: res.status, ms: Date.now() - start });
    return res;
  };
}
