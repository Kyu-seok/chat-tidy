// Titles every Chat on a THROWAWAY chatgpt.com account `chattidy-test-<prefix><n>`,
// the marker purge-probe.js deletes by. Use only on an account that held no
// Chats before the test. Set window.__renamePrefix (e.g. 'b') to keep runs apart.
// Runs detached, ~1 rename/s (each takes ~3 s); poll window.__ren until `done`.
window.__ren = { done: false, statuses: [] };
(async () => {
  const s = await fetch('/api/auth/session').then((r) => r.json());
  const did = document.cookie.split('; ').find((c) => c.startsWith('oai-did='))?.split('=').slice(1).join('=');
  const H = { authorization: 'Bearer ' + s.accessToken, 'chatgpt-account-id': s.account.id, 'content-type': 'application/json', ...(did ? { 'oai-device-id': did } : {}) };
  const list = await fetch('/backend-api/conversations?offset=0&limit=100&order=updated', { headers: H }).then((r) => r.json());
  const ids = list.items.filter((i) => !String(i.title).startsWith('chattidy-test-')).map((i) => i.id).reverse();
  const prefix = window.__renamePrefix ?? '';
  window.__ren.n = ids.length;
  for (let n = 0; n < ids.length; n++) {
    const title = `chattidy-test-${prefix}${String(n + 1).padStart(3, '0')}`;
    const r = await fetch(`/backend-api/conversation/${ids[n]}`, { method: 'PATCH', headers: H, body: JSON.stringify({ title }) });
    window.__ren.statuses.push(r.status);
    await new Promise((res) => setTimeout(res, 700));
  }
  window.__ren.done = true;
})().catch((e) => Object.assign(window.__ren, { error: String(e), done: true }));
'started';
