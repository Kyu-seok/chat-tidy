import type { HaltFailure, PurgeStatuses } from '../engine/purge';
import type { SendCommand } from './use-engine-view';

/** Progress while a Purge runs, and the summary once it ends. */

const count = new Intl.NumberFormat('en-US');

function tally(statuses: PurgeStatuses) {
  const all = Object.values(statuses);
  return {
    total: all.length,
    deleted: all.filter((s) => s === 'deleted').length,
    failed: all.filter((s) => s === 'failed').length,
  };
}

export function PurgeProgress({ statuses }: { statuses: PurgeStatuses }) {
  const { total, deleted, failed } = tally(statuses);
  return (
    <p role="status" className="purge-progress">
      Deleting… {count.format(deleted + failed)} of {count.format(total)}
    </p>
  );
}

export function PurgeSummary({
  platformName,
  statuses,
  send,
}: {
  platformName: string;
  statuses: PurgeStatuses;
  send: SendCommand;
}) {
  const { deleted, failed } = tally(statuses);
  return (
    <section className="purge-summary" aria-label="Purge summary">
      <p role="status">
        {count.format(deleted)} deleted{failed > 0 && ` · ${count.format(failed)} failed`}
      </p>
      <p className="hint">{platformName}&apos;s sidebar can keep showing deleted Chats until you reload the page.</p>
      <div className="actions">
        {failed > 0 && (
          <button type="button" onClick={() => send({ type: 'chattidy/retryFailed' })}>
            Retry failed
          </button>
        )}
        <button type="button" onClick={() => send({ type: 'chattidy/reloadPage' })}>
          Reload page
        </button>
        <button type="button" onClick={() => send({ type: 'chattidy/dismissSummary' })}>
          Done
        </button>
      </div>
    </section>
  );
}

/** After the Platform re-lists: which Chats really went. */
export function PurgeReconciling() {
  return (
    <p role="status" className="purge-progress">
      Checking what was deleted…
    </p>
  );
}

/** The Purge stopped because the Platform's API no longer matches. */
export function PurgeHalted({
  platformName,
  failure,
  send,
}: {
  platformName: string;
  failure: HaltFailure;
  send: SendCommand;
}) {
  // Endpoint, status and response shape only: never Chat titles.
  const details = JSON.stringify(
    { platform: platformName, kind: failure.kind, ...failure.details },
    null,
    2,
  );
  return (
    <section className="purge-summary" aria-label="Purge stopped">
      <p role="alert">
        {platformName} changed something ChatTidy relies on. Nothing else was deleted. Check for an update.
      </p>
      <div className="actions">
        <button type="button" onClick={() => void navigator.clipboard.writeText(details)}>
          Copy error details
        </button>
        <button type="button" onClick={() => send({ type: 'chattidy/dismissSummary' })}>
          Done
        </button>
      </div>
    </section>
  );
}
