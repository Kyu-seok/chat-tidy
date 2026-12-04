import type { RequestFn } from '../platforms/adapter';

/**
 * Generic core for fake Platforms. A concrete fake (Claude, ChatGPT, ...)
 * supplies a stateful `route`; tests can script overrides on top of it.
 */

export interface FakeRequest {
  method: string;
  /** Path + query, origin-relative, as the Adapter sent it. */
  path: string;
  url: URL;
  headers: Headers;
  /** Parsed JSON body, raw string, or undefined. */
  body: unknown;
}

export type FakeHandler = (req: FakeRequest) => Response | Promise<Response>;

export interface RequestMatcher {
  method?: string;
  /** Matched against the pathname (no query). String = exact match. */
  path: string | RegExp;
  /** Query parameters that must all be present with these values. */
  query?: Record<string, string>;
}

export interface ScriptOptions {
  /** How many matching requests to intercept (default 1; Infinity for all). */
  times?: number;
}

export interface Hold {
  /** Resolves when a matching request has arrived and is being held. */
  readonly reached: Promise<void>;
  /** Lets the held request (and later ones) through. */
  release(): void;
}

export interface FakePlatform {
  /** Inject this into the Adapter. */
  readonly request: RequestFn;
  /** Every request the Adapter made, in order. */
  readonly requests: FakeRequest[];
  /** The requests that matched `matcher`, in order. */
  requestsMatching(matcher: RequestMatcher): FakeRequest[];
  /** Answer matching requests with `handler` instead of the stateful route. */
  script(matcher: RequestMatcher, handler: FakeHandler, options?: ScriptOptions): void;
  /** Pause the next matching request until released (to observe mid-flight UI). */
  hold(matcher: RequestMatcher): Hold;
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** Whether a request (method + URL) matches. */
export function matchesRequest(m: RequestMatcher, req: { method: string; url: URL }): boolean {
  if (m.method && m.method.toUpperCase() !== req.method.toUpperCase()) return false;
  for (const [k, v] of Object.entries(m.query ?? {})) if (req.url.searchParams.get(k) !== v) return false;
  return typeof m.path === 'string' ? m.path === req.url.pathname : m.path.test(req.url.pathname);
}

export function createFakePlatform(origin: string, route: FakeHandler): FakePlatform {
  const requests: FakeRequest[] = [];
  const scripts: { matcher: RequestMatcher; handler: FakeHandler; remaining: number }[] = [];
  const holds: { matcher: RequestMatcher; reached: () => void; released: Promise<void> }[] = [];

  const request: RequestFn = async (path, init) => {
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new Error(`fake ${origin}: request left the Platform origin: ${path}`);
    const raw = init?.body;
    let body: unknown = undefined;
    if (typeof raw === 'string') {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    const req: FakeRequest = {
      method: (init?.method ?? 'GET').toUpperCase(),
      path: url.pathname + url.search,
      url,
      headers: new Headers(init?.headers),
      body,
    };
    requests.push(req);

    const holdIndex = holds.findIndex((h) => matchesRequest(h.matcher, req));
    if (holdIndex >= 0) {
      const [hold] = holds.splice(holdIndex, 1);
      hold!.reached();
      await hold!.released;
    }

    const script = scripts.find((s) => s.remaining > 0 && matchesRequest(s.matcher, req));
    if (script) {
      script.remaining -= 1;
      return script.handler(req);
    }
    return route(req);
  };

  return {
    request,
    requests,
    requestsMatching: (matcher) => requests.filter((r) => matchesRequest(matcher, r)),
    script(matcher, handler, options = {}) {
      scripts.push({ matcher, handler, remaining: options.times ?? 1 });
    },
    hold(matcher) {
      let reached!: () => void;
      let release!: () => void;
      const reachedP = new Promise<void>((r) => (reached = r));
      const released = new Promise<void>((r) => (release = r));
      holds.push({ matcher, reached, released });
      return { reached: reachedP, release };
    },
  };
}
