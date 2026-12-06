// Run FIRST on chatgpt.com, before creating any test Chat. See ./README.md.
//
// Records every Chat id the account already holds in localStorage.__ctKeep.
// rename-test-chats.js and purge-probe.js refuse to run without it and never
// touch an id in it, so only Chats created after the snapshot can change.
//
// Refuses when the account holds more than MAX_EXISTING Chats: a throwaway
// account is (nearly) empty. If the maintainer confirms in chat that it is the
// throwaway anyway, set window.__ctAllowExisting = <the count shown> and rerun.
// Poll window.__snap for the result.
window.__snap = 'running';
(async () => {
  const MAX_EXISTING = 5;
  const s = await fetch('/api/auth/session').then((r) => r.json());
  if (!s.accessToken) return (window.__snap = 'logged out');
  const did = document.cookie.split('; ').find((c) => c.startsWith('oai-did='))?.split('=').slice(1).join('=');
  const H = { authorization: 'Bearer ' + s.accessToken, 'chatgpt-account-id': s.account.id, ...(did ? { 'oai-device-id': did } : {}) };
  const ids = [];
  for (let offset = 0; ; offset += 100) {
    const page = await fetch(`/backend-api/conversations?offset=${offset}&limit=100&order=updated`, { headers: H }).then((r) => r.json());
    ids.push(...page.items.map((i) => i.id));
    if (page.items.length < 100) break;
  }
  if (ids.length > MAX_EXISTING && window.__ctAllowExisting !== ids.length) {
    return (window.__snap = `REFUSED: this account holds ${ids.length} Chats. Is it the throwaway? Ask the maintainer before going on.`);
  }
  localStorage.__ctKeep = JSON.stringify({ accountId: s.account.id, at: new Date().toISOString(), ids });
  window.__snap = `snapshot: ${ids.length} existing Chats kept out of the test`;
})().catch((e) => (window.__snap = `error: ${e}`));
'started';
