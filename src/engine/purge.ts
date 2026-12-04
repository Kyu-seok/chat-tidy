import { isAdapterFailure, type PlatformAdapter, type Workspace } from '../platforms/adapter';

/**
 * The Purge engine: a state machine for one confirmed run that deletes a
 * Selection.
 *
 *   idle → confirming → countdown → running → summary → idle
 *              ↓            ↓
 *            idle (cancel)  idle (undo)
 *
 * The spec adds `reconciling` between running and summary, and `halted`; each
 * is one more PurgeState variant and transition here.
 */

/** Seconds between confirming and the first delete request; Undo is offered meanwhile. */
export const UNDO_SECONDS = 5;

export type ChatPurgeStatus = 'waiting' | 'deleted' | 'failed';

export type PurgeStatuses = Record<string, ChatPurgeStatus>;

export type PurgeState =
  | { state: 'idle' }
  /** Waiting for the user to confirm deleting `ids`. */
  | { state: 'confirming'; ids: string[] }
  /** Confirmed; deleting starts when `secondsLeft` reaches 0 unless undone. */
  | { state: 'countdown'; ids: string[]; secondsLeft: number }
  | { state: 'running'; statuses: PurgeStatuses }
  | { state: 'summary'; statuses: PurgeStatuses };

export interface PurgeHooks {
  /** Every transition and progress step (send it to the panel and background). */
  onChange(state: PurgeState): void;
  /** Once deleting is over, just before the summary: the Chats now gone. */
  onFinished(deletedIds: string[]): void;
}

export interface PurgeMachine {
  readonly state: PurgeState;
  /**
   * idle → confirming. `openChatId` is the Chat open in the Platform tab: it is
   * deleted last, since deleting it makes the Platform close it and maybe reload.
   */
  request(workspace: Workspace, ids: string[], openChatId?: string | null): void;
  /** confirming → idle; nothing is deleted. */
  cancel(): void;
  /** confirming → countdown → running → summary. Resolves at the summary, or on undo. */
  confirm(): Promise<void>;
  /** countdown → idle; nothing is deleted. */
  undo(): void;
  /** summary → idle. */
  dismiss(): void;
}

export function createPurge(adapter: PlatformAdapter, hooks: PurgeHooks): PurgeMachine {
  let state: PurgeState = { state: 'idle' };
  let workspace: Workspace | null = null;
  let openChat: string | null = null;
  let stopCountdown: (() => void) | null = null;

  const go = (next: PurgeState) => {
    state = next;
    hooks.onChange(state);
  };

  /** Ticks the countdown once a second; true when it ran out, false when undone. */
  function countDown(ids: string[]): Promise<boolean> {
    return new Promise((resolve) => {
      let secondsLeft = UNDO_SECONDS;
      go({ state: 'countdown', ids, secondsLeft });
      const timer = setInterval(() => {
        secondsLeft -= 1;
        if (secondsLeft > 0) return go({ state: 'countdown', ids, secondsLeft });
        clearInterval(timer);
        stopCountdown = null;
        resolve(true);
      }, 1000);
      stopCountdown = () => {
        clearInterval(timer);
        stopCountdown = null;
        resolve(false);
      };
    });
  }

  async function run(ws: Workspace, ids: string[]) {
    const statuses: PurgeStatuses = Object.fromEntries(ids.map((id) => [id, 'waiting' as const]));
    go({ state: 'running', statuses: { ...statuses } });
    const { batchSize } = adapter.purgeProfile;
    // Fixed pacing (ADR-0003): batches back to back, no artificial delay.
    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize);
      try {
        for (const outcome of await adapter.deleteChats(ws, batch)) {
          // NotFound counts as already deleted.
          const gone = outcome.ok || outcome.failure.kind === 'NotFound';
          if (outcome.id in statuses) statuses[outcome.id] = gone ? 'deleted' : 'failed';
        }
      } catch (e) {
        if (!isAdapterFailure(e)) throw e;
        for (const id of batch) statuses[id] = 'failed';
      }
      for (const id of batch) if (statuses[id] === 'waiting') statuses[id] = 'failed';
      go({ state: 'running', statuses: { ...statuses } });
    }
    hooks.onFinished(ids.filter((id) => statuses[id] === 'deleted'));
    go({ state: 'summary', statuses: { ...statuses } });
  }

  return {
    get state() {
      return state;
    },
    request(ws, ids, openChatId = null) {
      if (state.state !== 'idle' || ids.length === 0) return;
      workspace = ws;
      openChat = openChatId;
      go({ state: 'confirming', ids: [...ids] });
    },
    cancel() {
      if (state.state !== 'confirming') return;
      workspace = null;
      go({ state: 'idle' });
    },
    async confirm() {
      if (state.state !== 'confirming' || !workspace) return;
      const ws = workspace;
      const { ids } = state;
      // The open Chat goes last, so it is in the final delete request.
      const order = [...ids.filter((id) => id !== openChat), ...ids.filter((id) => id === openChat)];
      if (await countDown(ids)) await run(ws, order);
    },
    undo() {
      if (state.state !== 'countdown') return;
      stopCountdown?.();
      workspace = null;
      go({ state: 'idle' });
    },
    dismiss() {
      if (state.state !== 'summary') return;
      workspace = null;
      go({ state: 'idle' });
    },
  };
}
