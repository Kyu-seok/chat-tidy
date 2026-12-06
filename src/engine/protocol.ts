import type { AdapterFailureKind, Chat, FailureDetails, Workspace } from '../platforms/adapter';
import type { PurgeState } from './purge';

/**
 * Messages between the side panel and the engine in the Platform tab.
 * Panel → tab: commands via `tabs.sendMessage`, answered with an EngineView.
 * Tab → extension, via `runtime.sendMessage` (side panel and background both
 * receive them): `chattidy/view` broadcasts, and `chattidy/started` as a
 * content script starts (its tab loaded or reloaded).
 */

export type EngineView =
  | { phase: 'detecting' }
  /** The tab is on a host the engine has no Adapter for. */
  | { phase: 'unsupported' }
  | { phase: 'loggedOut'; platformName: string }
  | { phase: 'loading'; platformName: string; workspace: Workspace | null; loaded: number }
  | {
      phase: 'ready';
      platformName: string;
      workspace: Workspace;
      chats: Chat[];
      openChatId: string | null;
      /** The Selection's Chat IDs. */
      selectedIds: string[];
      /** The Selection's last save to extension storage failed. */
      selectionUnsaved: boolean;
      purge: PurgeState;
    }
  | {
      phase: 'error';
      platformName: string;
      message: string;
      /** For "Copy error details", when the failure came from the Adapter. */
      failure?: { kind: AdapterFailureKind; details: FailureDetails };
    };

export type PanelCommand =
  | { type: 'chattidy/load' }
  | { type: 'chattidy/getView' }
  | { type: 'chattidy/toggleChat'; id: string }
  /** Bulk selection (range, select all visible): adds the listed IDs to the Selection. */
  | { type: 'chattidy/selectMany'; ids: string[] }
  | { type: 'chattidy/clearSelection' }
  /** Opens the confirmation for the current Selection. */
  | { type: 'chattidy/requestPurge' }
  | { type: 'chattidy/cancelPurge' }
  | { type: 'chattidy/confirmPurge' }
  /** Stops the countdown before anything is deleted. */
  | { type: 'chattidy/undoPurge' }
  /** Leaves the summary for the (updated) list. */
  | { type: 'chattidy/dismissSummary' }
  /** From the summary: a new Purge of only the failed Chats, straight into the Undo countdown. */
  | { type: 'chattidy/retryFailed' }
  /** Reloads the Platform tab, only ever on the user's request. */
  | { type: 'chattidy/reloadPage' };

const COMMANDS: ReadonlySet<string> = new Set<PanelCommand['type']>([
  'chattidy/load',
  'chattidy/getView',
  'chattidy/toggleChat',
  'chattidy/selectMany',
  'chattidy/clearSelection',
  'chattidy/requestPurge',
  'chattidy/cancelPurge',
  'chattidy/confirmPurge',
  'chattidy/undoPurge',
  'chattidy/dismissSummary',
  'chattidy/retryFailed',
  'chattidy/reloadPage',
]);

/**
 * A view stamped with its engine and a sequence number, so the panel keeps the
 * newest view of the engine it follows. Each content script start is a new
 * engine whose sequence starts again.
 */
export interface SequencedView {
  /** Random per content-script start. */
  engine: string;
  seq: number;
  view: EngineView;
}

export interface ViewBroadcast extends SequencedView {
  type: 'chattidy/view';
}

/** A message's `type`, if it has one. */
function messageType(m: unknown): unknown {
  return typeof m === 'object' && m !== null ? (m as { type?: unknown }).type : undefined;
}

export function isViewBroadcast(m: unknown): m is ViewBroadcast {
  return messageType(m) === 'chattidy/view';
}

export function isPanelCommand(m: unknown): m is PanelCommand {
  const t = messageType(m);
  return typeof t === 'string' && COMMANDS.has(t);
}

/**
 * Sent by a content script as it starts. The side panel stays open while its
 * tab reloads, so it learns here that the engine it followed is gone and a
 * fresh one (with its own sequence) is waiting to be loaded.
 */
export interface EngineStarted {
  type: 'chattidy/started';
  engine: string;
}

export function isEngineStarted(m: unknown): m is EngineStarted {
  return messageType(m) === 'chattidy/started';
}
