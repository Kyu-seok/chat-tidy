import type { Chat, FailureDetails, Workspace } from '../platforms/adapter';

/**
 * Messages between the side panel and the engine in the Platform tab.
 * Panel → tab: commands via `tabs.sendMessage`, answered with an EngineView.
 * Tab → extension: `chattidy/view` broadcasts via `runtime.sendMessage`
 * (side panel and background both receive them).
 */

export type EngineView =
  | { phase: 'detecting' }
  /** The tab is on a host the engine has no Adapter for. */
  | { phase: 'unsupported' }
  | { phase: 'loggedOut'; platformName: string }
  | { phase: 'loading'; platformName: string; workspace: Workspace | null; loaded: number }
  | { phase: 'ready'; platformName: string; workspace: Workspace; chats: Chat[]; openChatId: string | null }
  | { phase: 'error'; platformName: string; message: string; details?: FailureDetails };

export type PanelCommand = { type: 'chattidy/load' } | { type: 'chattidy/getView' };

/** A view stamped with a sequence number, so the panel keeps the newest. */
export interface SequencedView {
  seq: number;
  view: EngineView;
}

export interface ViewBroadcast extends SequencedView {
  type: 'chattidy/view';
}

export function isViewBroadcast(m: unknown): m is ViewBroadcast {
  return typeof m === 'object' && m !== null && (m as { type?: unknown }).type === 'chattidy/view';
}

export function isPanelCommand(m: unknown): m is PanelCommand {
  const t = typeof m === 'object' && m !== null ? (m as { type?: unknown }).type : undefined;
  return t === 'chattidy/load' || t === 'chattidy/getView';
}
