/**
 * The Platform Adapter: the only place that knows a Platform's endpoints,
 * auth headers and response shapes (ADR-0001). One Adapter per Platform.
 */

export type PlatformId = 'claude' | 'chatgpt';

/**
 * Sends one same-origin request from the Platform tab (ADR-0001), carrying the
 * user's session. `path` is origin-relative, e.g. `/api/organizations`.
 * Tests inject a fake Platform here.
 */
export type RequestFn = (path: string, init?: RequestInit) => Promise<Response>;

/** What the Adapter can see of the tab it runs in. */
export interface PageContext {
  /** The tab's current URL (re-read on every call: Platforms are SPAs). */
  url(): string;
  /** `document.cookie` of the tab. */
  cookie(): string;
}

export type DetectResult =
  | { kind: 'notThisPlatform' }
  | { kind: 'loggedOut' }
  | { kind: 'loggedIn' };

export interface Workspace {
  id: string;
  name: string;
}

export interface Project {
  id: string;
  name: string;
}

export interface Chat {
  id: string;
  title: string;
  /** ISO 8601 last-updated time. */
  updatedAt: string;
  /** Starred (Claude) or pinned (ChatGPT). */
  isProtected: boolean;
  project: Project | null;
  /** Whether the Chat has a Share Link; `undefined` where the Platform doesn't expose it. */
  hasShareLink?: boolean;
}

export interface ChatList {
  chats: Chat[];
}

export type DeleteOutcome =
  | { id: string; ok: true }
  | { id: string; ok: false; failure: AdapterFailure };

export type PacingPolicy =
  | { kind: 'fixed' }
  | {
      kind: 'adaptive';
      /** Delete requests in flight at the start, and again after every RateLimited answer: 1. */
      initialInFlight: number;
      maxInFlight: number;
      /** Successes in a row before one more request may be in flight. */
      successesPerStep: number;
      /** Least time between the starts of two requests, before any RateLimited answer. */
      initialGapMs: number;
      /** The gap is multiplied by this on every RateLimited answer… */
      gapBackoffFactor: number;
      /** …up to this. */
      maxGapMs: number;
      /** Wait used when a RateLimited failure carries no retry-after. */
      defaultRetryAfterMs: number;
      /** Consecutive RateLimited failures before the Purge halts. */
      maxConsecutiveRateLimited: number;
    };

export interface PurgeProfile {
  /** Max Chat IDs handed to one `deleteChats` call. */
  batchSize: number;
  pacing: PacingPolicy;
}

export interface PlatformAdapter {
  readonly platform: PlatformId;
  /** Human name of the Platform, e.g. "Claude". */
  readonly platformName: string;
  /** Does this tab belong to the Platform, and is the user logged in? */
  detect(): Promise<DetectResult>;
  /** The Workspace active in the tab. */
  getWorkspace(): Promise<Workspace>;
  /**
   * The Chat open in the tab right now, if any, read from its current URL (the
   * user can navigate at any time, so read it when it matters, not at listing).
   */
  currentOpenChatId(): string | null;
  /** Every Chat in the Workspace; `onProgress` gets the running count as pages arrive. */
  listChats(workspace: Workspace, onProgress?: (loaded: number) => void): Promise<ChatList>;
  /** Deletes a batch (≤ purgeProfile.batchSize), revoking Share Links first where needed. */
  deleteChats(workspace: Workspace, ids: string[]): Promise<DeleteOutcome[]>;
  readonly purgeProfile: PurgeProfile;
}

export type AdapterFailureKind = 'RateLimited' | 'NotFound' | 'Transient' | 'ApiChanged';

/** Details for "Copy error details". Never includes Chat titles. */
export interface FailureDetails {
  endpoint: string;
  status?: number;
  /** Shape of the unexpected response (keys/types only, no values). */
  shape?: string;
  message?: string;
  /**
   * The session ended (the user logged out, or it expired). Kept as ApiChanged,
   * so nothing more is sent, but the user is asked to log in again instead.
   */
  loggedOut?: true;
}

/** Every Adapter failure is one of four kinds. */
export class AdapterFailure extends Error {
  readonly kind: AdapterFailureKind;
  readonly retryAfterMs: number | undefined;
  readonly details: FailureDetails;

  private constructor(kind: AdapterFailureKind, details: FailureDetails, retryAfterMs?: number) {
    super(`${kind}: ${details.message ?? ''} (${details.endpoint}${details.status ? ` ${details.status}` : ''})`);
    this.name = 'AdapterFailure';
    this.kind = kind;
    this.details = details;
    this.retryAfterMs = retryAfterMs;
  }

  static rateLimited(details: FailureDetails, retryAfterMs?: number) {
    return new AdapterFailure('RateLimited', details, retryAfterMs);
  }
  static notFound(details: FailureDetails) {
    return new AdapterFailure('NotFound', details);
  }
  static transient(details: FailureDetails) {
    return new AdapterFailure('Transient', details);
  }
  static apiChanged(details: FailureDetails) {
    return new AdapterFailure('ApiChanged', details);
  }
  static loggedOut(details: FailureDetails) {
    return new AdapterFailure('ApiChanged', { ...details, loggedOut: true });
  }
}

export function isAdapterFailure(e: unknown): e is AdapterFailure {
  return e instanceof AdapterFailure;
}
