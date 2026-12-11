# Live Platform tests

Tooling and gotchas for tests run on the real sites (issue #10 and its follow-ups). Findings go in `docs/research/platform-apis.md`.

## Before anything runs

1. The maintainer approves the run, its scale and its pacing in chat. A larger or faster run needs a fresh approval.
2. Confirm in the page which account is logged in (`/api/auth/session` on ChatGPT, `/api/account` on Claude): a throwaway email, and no Chats you didn't create. Hitting ChatGPT's rate limit can lock the account's history. On ChatGPT, run `snapshot.js` now: it refuses an account holding more than 5 Chats, and the other scripts never touch a Chat in its snapshot. On Claude, list the existing Chats' ids and leave them out of every request.
3. Set the throwaway accounts' language to English, so recorded responses (fixtures, HAR files) need no translation.

## ChatGPT run

1. **Snapshot**: paste `snapshot.js`, then read `window.__snap`.
2. **Create test Chats through the UI**, one-word messages, in `browser_batch` calls of at most 6 Chats each: `navigate chatgpt.com/` → `wait 5` → focus the composer with `document.querySelector('.ProseMirror').focus()` → `type` → `Return` → `wait 3`. Then count with `GET /backend-api/conversations`.
3. **Title them**: paste `rename-test-chats.js`, then poll `window.__ren`.
4. **Purge**: set `window.__ctPolicy` to the policy under test (copy `CHATGPT_PACING` from `src/platforms/chatgpt/chatgpt-adapter.ts`), paste `purge-probe.js`, then poll `window.__ct` until `done`. Each `log` entry holds send time, number in flight, status, latency, rate-limit headers and any non-200 body.
5. Re-list afterwards. A Chat still listed may be list lag: deleting it again answers 404 `conversation_deleted` if it is gone.

## Checks through the extension

Build with `npm run build:live` and load `.output/chrome-mv3-live` unpacked (the folder is hidden: ⌘⇧G in the file picker). This live build logs to the console (`console.info`, shown at DevTools' default level) under a `[ChatTidy]` prefix; a store build (`npm run build`) logs nothing:

- **The extension's requests**: one line per Platform request, `[ChatTidy] <method> <path with ids> <status> <ms>ms`, or `[ChatTidy] <method> <path> threw <error name> <ms>ms` for a request that never got an answer (no query, titles, bodies or error messages), in the Platform tab's console. The agent reads them with `read_console_messages`, pattern `\[ChatTidy\]`, e.g. to check the order of a Purge's deletes or the answer to a Share Link revoke.
- **Refused badge and notification calls**: `[ChatTidy] notifications.create failed: <reason>` and the like, in the service worker's console (chrome://extensions → ChatTidy → service worker). Only the maintainer can open it.

Claude in Chrome cannot reach the side panel, the toolbar badge, notifications or `chrome-extension://` pages, so the roles split:

- **The maintainer** opens the panel, clicks in it, and reports the badge and notifications.
- **The agent** creates, pins and shares test Chats, opens the Chat under test in the tab, and checks the outcome through the Platform's API.

## Gotchas

- **Message cap**: a free ChatGPT account stops at about 45 messages an hour ("You've reached our limit of messages per hour"). Create bigger sets across hours, or use a paid throwaway account.
- **Page load**: typing before the composer has loaded (about 5 s after navigating) freezes the renderer, and `browser_batch` then times out. Larger batches time out too.
- **Long scripts**: `javascript_tool` gives up after about 45 s. Start loops detached on `window` (as the scripts do) and poll.
- **Clipboard**: reading it from the page hangs on a permission prompt. Find a Share Link through the API instead (Claude: `GET /api/organizations/{org}/shares`).
- **Latency**: a ChatGPT delete or rename takes about 3 s to answer, so the number in flight, not the gap, sets the speed.
- **Composer**: click coordinates drift (the page narrows when the side panel opens); focus `.ProseMirror` with JS instead.
- **Page variables** (`window.__…`) are lost on navigation: keep ids in `localStorage` or re-read them.
- **Off-limits to Claude in Chrome**: `chrome-extension://` pages and claude.ai's Settings (language included: the maintainer switches it).
- **Logging out of claude.ai reloads its open tabs**, killing a Purge in them before any request goes out; a 403 mid-Purge can't be produced that way.
- **claude.ai has no Archive** in a Chat's menu any more, so archived Chats can't be made from the UI. Pinning sets `is_starred` (Protected).
- **Brave**: pin ChatTidy's icon to see its badge. macOS can hide the notification even when `chrome.notifications.create` succeeds; check System Settings → Notifications → Brave.
