import { AdapterFailure, type FailureDetails, type RequestFn } from './adapter';

/** Shared helpers for Adapters: sending requests and sorting failures into the four kinds. */

export interface JsonResponse {
  status: number;
  headers: Headers;
  body: unknown;
}

/** Sends a request; network errors become Transient. Reads the body as JSON when it parses. */
export async function send(request: RequestFn, path: string, init?: RequestInit): Promise<JsonResponse> {
  const endpoint = endpointOf(init?.method, path);
  let res: Response;
  try {
    res = await request(path, init);
  } catch (e) {
    throw AdapterFailure.transient({ endpoint, message: e instanceof Error ? e.message : String(e) });
  }
  const text = await res.text();
  let body: unknown = text;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      // keep raw text (e.g. an HTML challenge page)
    }
  } else body = undefined;
  return { status: res.status, headers: res.headers, body };
}

/** Endpoint label for error details: method + path with ids and query removed. */
export function endpointOf(method: string | undefined, path: string): string {
  const bare = path.split('?')[0]!.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{id}');
  return `${(method ?? 'GET').toUpperCase()} ${bare}`;
}

/** Keys and types of a value, never its contents (safe for "Copy error details"). */
export function shapeOf(value: unknown, depth = 2): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return depth > 0 && value.length ? `[${shapeOf(value[0], depth - 1)}]` : '[]';
  if (typeof value === 'object') {
    if (depth <= 0) return '{…}';
    const entries = Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}: ${shapeOf(v, depth - 1)}`);
    return `{ ${entries.join(', ')} }`;
  }
  return typeof value;
}

export function parseRetryAfter(header: string | null, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/**
 * The failure for a non-success status: 429 RateLimited, 404 NotFound, 5xx
 * Transient, 401 logged out (ApiChanged), else ApiChanged.
 */
export function failureFor(res: JsonResponse, endpoint: string): AdapterFailure {
  const details: FailureDetails = { endpoint, status: res.status, shape: shapeOf(res.body) };
  if (res.status === 401) return AdapterFailure.loggedOut(details);
  if (res.status === 429) return AdapterFailure.rateLimited(details, parseRetryAfter(res.headers.get('retry-after')));
  if (res.status === 404) return AdapterFailure.notFound(details);
  if (res.status >= 500) return AdapterFailure.transient(details);
  return AdapterFailure.apiChanged(details);
}

export function apiChanged(endpoint: string, res: JsonResponse, message: string): AdapterFailure {
  return AdapterFailure.apiChanged({ endpoint, status: res.status, shape: shapeOf(res.body), message });
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
