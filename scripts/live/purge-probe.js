// Live Purge probe for chatgpt.com: ChatTidy's delete request driven by a copy of
// engine/pacing.ts `deleteAdaptively`, logging every request. See ./README.md.
//
// Paste into the page (javascript_tool) on a logged-in THROWAWAY account after
// setting window.__ctPolicy to the policy under test, e.g. CHATGPT_PACING from
// src/platforms/chatgpt/chatgpt-adapter.ts (without `kind`). Only Chats titled
// `chattidy-test-…` and created since snapshot.js ran are deleted. Runs
// detached; poll window.__ct until `done`.
window.__ct = { done: false, log: [], events: [], error: null };
(async () => {
  const policy = window.__ctPolicy;
  if (!policy) throw new Error('set window.__ctPolicy first (copy CHATGPT_PACING)');
  const keep = JSON.parse(localStorage.__ctKeep ?? 'null');
  if (!keep) throw new Error('run snapshot.js first');
  const kept = new Set(keep.ids);
  const ct = window.__ct;
  ct.policy = policy;
  const s = await fetch('/api/auth/session', { credentials: 'include' }).then((r) => r.json());
  if (s.account.id !== keep.accountId) throw new Error('the snapshot is of another account: run snapshot.js again');
  const did = document.cookie.split('; ').find((c) => c.startsWith('oai-did='))?.split('=').slice(1).join('=');
  const H = { authorization: 'Bearer ' + s.accessToken, 'chatgpt-account-id': s.account.id, ...(did ? { 'oai-device-id': did } : {}) };
  const list = await fetch('/backend-api/conversations?offset=0&limit=100&order=updated&is_archived=false', { headers: H }).then((r) => r.json());
  const ids = list.items
    .filter((i) => !kept.has(i.id) && typeof i.title === 'string' && i.title.startsWith('chattidy-test-'))
    .map((i) => i.id);
  ct.total = ids.length;
  // The Adapter lists Share Links once before the first delete.
  ct.sharesStatus = (await fetch('/backend-api/shared_conversations?order=created&offset=0&limit=50', { headers: H })).status;

  const t0 = performance.now();
  const now = () => Math.round(performance.now() - t0);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pick = (h) => Object.fromEntries([...h.entries()].filter(([k]) => /retry|rate|limit/i.test(k)));

  const queue = [...ids];
  const pending = new Set();
  let inFlightLimit = policy.initialInFlight, gapMs = policy.initialGapMs;
  let successesInARow = 0, rateLimitedInARow = 0, backoffs = 0, notBefore = 0, lastStart = -Infinity, halt = null;

  const deleteOne = async (id) => {
    const rec = { id: id.slice(0, 8), sentAt: now(), inFlight: pending.size, limit: inFlightLimit, gapMs };
    ct.log.push(rec);
    try {
      const r = await fetch(`/backend-api/conversation/id/${id}?delete_generated_artifacts=true&delete_uploaded_artifacts=true`, { method: 'DELETE', headers: H });
      const text = await r.text();
      Object.assign(rec, { status: r.status, ms: now() - rec.sentAt, headers: pick(r.headers) });
      if (r.status !== 200) rec.body = text.slice(0, 400);
      if (r.status === 429) {
        const ra = r.headers.get('retry-after');
        const n = ra == null ? NaN : Number(ra);
        return { kind: 'RateLimited', retryAfterMs: Number.isFinite(n) ? n * 1000 : ra ? Math.max(0, Date.parse(ra) - Date.now()) : undefined };
      }
      if (r.status === 404) return { kind: 'NotFound' };
      if (r.status === 200) return null;
      return { kind: r.status >= 500 ? 'Transient' : 'ApiChanged' };
    } catch (e) {
      Object.assign(rec, { error: String(e), ms: now() - rec.sentAt });
      return { kind: 'Transient' };
    }
  };

  const settle = (id, answer, sentAfter) => {
    if (answer?.kind === 'RateLimited') {
      successesInARow = 0;
      if (sentAfter < backoffs) return void queue.unshift(id);
      backoffs += 1;
      rateLimitedInARow += 1;
      ct.events.push({ at: now(), ev: 'backoff', retryAfterMs: answer.retryAfterMs ?? null, rateLimitedInARow });
      if (rateLimitedInARow >= policy.maxConsecutiveRateLimited) return void (halt ??= answer);
      inFlightLimit = 1;
      gapMs = Math.min(gapMs * policy.gapBackoffFactor, policy.maxGapMs);
      notBefore = Date.now() + (answer.retryAfterMs ?? policy.defaultRetryAfterMs);
      return void queue.unshift(id);
    }
    if (answer?.kind === 'ApiChanged') halt ??= answer;
    if (!(answer === null || answer?.kind === 'NotFound')) return void (successesInARow = 0);
    rateLimitedInARow = 0;
    if (++successesInARow >= policy.successesPerStep) {
      successesInARow = 0;
      inFlightLimit = Math.min(inFlightLimit + 1, policy.maxInFlight);
      ct.events.push({ at: now(), ev: 'step-up', inFlightLimit });
    }
  };

  const send = async (id) => {
    const sentAfter = backoffs;
    settle(id, await deleteOne(id), sentAfter);
  };

  while (!halt && (queue.length > 0 || pending.size > 0)) {
    if (queue.length === 0 || pending.size >= inFlightLimit) { await Promise.race(pending); continue; }
    const waitMs = Math.max(notBefore, lastStart + gapMs) - Date.now();
    if (waitMs > 0) { await Promise.race([sleep(waitMs), ...pending]); continue; }
    lastStart = Date.now();
    const p = send(queue.shift()).finally(() => pending.delete(p));
    pending.add(p);
  }
  await Promise.all(pending);
  Object.assign(ct, { halt, elapsedMs: now(), done: true });
})().catch((e) => Object.assign(window.__ct, { error: String(e), done: true }));
'started';
