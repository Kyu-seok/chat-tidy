# Live Platform tests

Tooling and gotchas for tests run on the real sites (issue #10 and its follow-ups). Findings go in `docs/research/platform-apis.md`.

## Before anything runs

1. The maintainer approves the run, its scale and its pacing in chat. A larger or faster run needs a fresh approval.
2. Confirm in the page which account is logged in (`/api/auth/session` on ChatGPT, `/api/account` on Claude): a throwaway email, and no Chats you didn't create (or note the existing ones and never touch them). Hitting ChatGPT's rate limit can lock the account's history.
3. Set the throwaway accounts' language to English, so recorded responses (fixtures, HAR files) need no translation.

## ChatGPT run

1. **Create test Chats through the UI**, one-word messages, in `browser_batch` calls of at most 6 Chats each: `navigate chatgpt.com/` → `wait 5` → click the composer → `type` → `Return` → `wait 3`. Then count with `GET /backend-api/conversations`.
2. **Title them**: paste `rename-test-chats.js`, then poll `window.__ren`.
3. **Purge**: set `window.__ctPolicy` to the policy under test (copy `CHATGPT_PACING` from `src/platforms/chatgpt/chatgpt-adapter.ts`), paste `purge-probe.js`, then poll `window.__ct` until `done`. Each `log` entry holds send time, number in flight, status, latency, rate-limit headers and any non-200 body.
4. Re-list afterwards. A Chat still listed may be list lag: deleting it again answers 404 `conversation_deleted` if it is gone.

## Gotchas

- **Message cap**: a free ChatGPT account stops at about 45 messages an hour ("You've reached our limit of messages per hour"). Create bigger sets across hours, or use a paid throwaway account.
- **Page load**: typing before the composer has loaded (about 5 s after navigating) freezes the renderer, and `browser_batch` then times out. Larger batches time out too.
- **Long scripts**: `javascript_tool` gives up after about 45 s. Start loops detached on `window` (as both scripts do) and poll.
- **Clipboard**: reading it from the page hangs on a permission prompt. Find a Share Link through the API instead (Claude: `GET /api/organizations/{org}/shares`).
- **Latency**: a ChatGPT delete or rename takes about 3 s to answer, so the number in flight, not the gap, sets the speed.
