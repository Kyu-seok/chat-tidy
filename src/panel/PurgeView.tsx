import { haltMessage } from '../engine/failure-messages';
import { tally, type HaltFailure, type PurgeStatuses } from '../engine/purge';
import type { SendCommand } from './use-engine-view';

/** Progress while a Purge runs, and the summary once it ends. */

const count = new Intl.NumberFormat('en-US');

/**
 * `etaMs`: estimated time left under adaptive pacing (null while estimating);
 * undefined for a fixed-pacing Purge, which shows none.
 */
export function PurgeProgress({ statuses, etaMs }: { statuses: PurgeStatuses; etaMs?: number | null }) {
  const { total, done } = tally(statuses);
  return (
    <p role="status" className="purge-progress">
      Deleting… {count.format(done)} of {count.format(total)}
      {etaMs !== undefined && <span className="eta"> · {timeLeft(etaMs)}</span>}
    </p>
  );
}

function timeLeft(etaMs: number | null): string {
  if (etaMs === null) return 'Estimating time left…';
  // Under a minute, rounded to 5 s, never below 5; what rounds up to 60 s reads as a minute.
  const seconds = Math.max(5, Math.round(etaMs / 5_000) * 5);
  if (seconds < 60) return `About ${seconds} s left`;
  return `About ${Math.max(1, Math.round(etaMs / 60_000))} min left`;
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

/** Copies what went wrong for a bug report: endpoint, status and response shape only, never Chat titles. */
export function CopyErrorDetails({ platformName, failure }: { platformName: string; failure: HaltFailure }) {
  const details = JSON.stringify({ platform: platformName, kind: failure.kind, ...failure.details }, null, 2);
  return (
    <button type="button" onClick={() => void navigator.clipboard.writeText(details)}>
      Copy error details
    </button>
  );
}

/** The Purge stopped: the Platform's API no longer matches, or it kept rate limiting. */
export function PurgeHalted({
  platformName,
  failure,
  send,
}: {
  platformName: string;
  failure: HaltFailure;
  send: SendCommand;
}) {
  return (
    <section className="purge-summary" aria-label="Purge stopped">
      <p role="alert">{haltMessage(platformName, failure)}</p>
      <div className="actions">
        <CopyErrorDetails platformName={platformName} failure={failure} />
        <button type="button" onClick={() => send({ type: 'chattidy/dismissSummary' })}>
          Done
        </button>
      </div>
    </section>
  );
}
