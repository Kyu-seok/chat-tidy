# Platform API findings (researched 2026-12-04, live-tested 2026-12-05)

The first pass was gathered from public source code and published request captures, without logging in. The live test below used throwaway accounts. Tags: [live] seen on the real site in the 2026-12-05 test, [code] read in a repo's source, [capture] a developer recorded the site's own UI request, [hearsay] issue or forum report.

## Claude (claude.ai)

- List: `GET /api/organizations/{org}/chat_conversations_v2?limit=&offset=&archived=false` → `{data, has_more}`. [capture] https://github.com/theescodes/unsay/blob/main/docs/api-notes.md
- Bulk delete: `POST /api/organizations/{org}/chat_conversations/delete_many`, body `{"conversation_uuids":[...]}` → 200 `{deleted, failed, failed_error_codes}`. Same request the Recents → Select → Delete UI sends. [code] https://github.com/MatteoLeonesi/bulk-delete-claude-chat/blob/main/delete-all.js · [capture] https://github.com/mattmalcher/chat-cleaner/blob/main/spikes/s5-s7-web/README.md
  - Unknown UUIDs don't block the rest. A 500 can still mean part of the batch was deleted (15 of about 42 in one run). Maximum batch size unknown.
- Single delete: `DELETE /api/organizations/{org}/chat_conversations/{uuid}` → 204.
- Auth: the session cookie plus `content-type`; no CSRF token or device-id header was needed. [capture]
- Rate limits: no 429s reported; no rate-limit headers. Share Links are removed with the Chat [live, below].
- Quirks: the sidebar can keep showing deleted chats for minutes, even after a reload. Deleting the open chat closes it and may reload the page.

## ChatGPT (chatgpt.com)

- No endpoint found that deletes a chosen list of IDs. `PATCH /backend-api/conversations {is_visible:false}` is delete-all only. [code] https://github.com/sdmunozsierra/chatgpt-conversation-manager
- Single delete (current UI): `DELETE /backend-api/conversation/id/{id}?delete_generated_artifacts=true&delete_uploaded_artifacts=true` → `{"success":true}`. [capture] chat-cleaner S5 · [code] https://github.com/qcrao/bulk-delete-chatGPT/blob/main/chatgptApi.js
  - The older `PATCH /backend-api/conversation/{id} {is_visible:false}` is still used by some tools.
  - ChatTidy sends the `DELETE` above (`deleteChat` in `src/platforms/chatgpt/chatgpt-adapter.ts`); the live test's ~3 s per delete was measured with it.
- Auth: `Authorization: Bearer <accessToken>` from `/api/auth/session`, plus the `oai-device-id` (from the `oai-did` cookie) and `chatgpt-account-id` headers.
- Rate limits: single deletes do get 429s ("We've temporarily limited access to your conversations…"), sometimes even with 10 s between deletes; no exact threshold has been published. [hearsay] https://github.com/qcrao/bulk-delete-chatGPT/issues/47, /issues/52, /issues/58
  - qcrao's defaults: 1200 ms base delay, cooldown of up to 30 s after every 10 deletes; on a 429, honour `Retry-After` (60 s if absent), double the delay, stop after 3 429s. https://github.com/qcrao/bulk-delete-chatGPT/blob/main/config.js
- Share links can outlive a deleted chat (not re-checked live); chat-cleaner revokes them first with `DELETE /backend-api/share/{id}`. https://github.com/mattmalcher/chat-cleaner
- OpenAI's terms ban programmatic extraction and getting around rate limits.

## Live test (2026-12-05)

Run with the maintainer's approval on throwaway accounts (a free personal ChatGPT account and a free claude.ai account, both empty or holding one untouched Chat). Only Chats created for the test, titled `chattidy-test-…`, were deleted. The deletes replayed ChatTidy's own request and its `deleteAdaptively` loop in the page, with every request logged. Tag: [live]. To run it again: `scripts/live/README.md` (the probe scripts, and gotchas such as the free tier's message cap).

### ChatGPT: delete rate limit

| Run | Chats | Pacing | Elapsed | Answers |
|---|---|---|---|---|
| 1 | 30 | the policy then shipped: 2 → 4 in flight, 600 ms gap | 34.0 s (0.9/s) | 30 × 200 |
| 2 | 45 | 8 in flight, 200 ms gap | 18.6 s (2.4/s) | 43 × 200, 2 × 500 |

- No 429 in 75 deletes, and no `Retry-After` or rate-limit headers on any answer. The threshold, if there is one for deletes, lies above about 2.4 deletes a second sustained for 20 s. The 429 body and `Retry-After` behaviour are still unrecorded.
- Each delete takes 2.4–4.1 s to answer (median 2.9 s), so the number in flight sets the speed. The gap between starts hardly matters.
- The two 500s (`{"detail":"Something went wrong."}`) came with 7 others in flight. Both Chats were deleted anyway: the list still showed them right after, but deleting them again answered 404. The Adapter now asks once more after a 5xx (not after a network error).
- Deleting an already deleted Chat answers 404 `{"detail":{"message":…,"code":"conversation_deleted","can_retry":false}}`, so a 404 means gone.
- Pacing now: 3 → 6 in flight, 300 ms gap; back-off unchanged (`CHATGPT_PACING`).
- Creating test Chats: a free account hit "You've reached our limit of messages per hour" after about 45 one-word Chats in 15 minutes. That limit is on sending messages, not deleting. Plan larger runs across hours or on a paid throwaway account.
- Renaming (`PATCH /backend-api/conversation/{id}` `{title}`) 75 times, one at a time about 1 s apart: all 200.

### ChatGPT: other checks

- Logged out, `/api/auth/session` answers 200 `{}` (no `accessToken`): the Adapter reads that as logged out. [live]
- A personal account's entry in `/backend-api/accounts/check/v4-2023-04-27` has `name: null` and `structure: "personal"`; the panel names it "Personal". No Team Workspace was available. [live]
- `/backend-api/conversations` answers `{items, total, limit, offset}`. [live]

### Claude

- Share Links die with the Chat: after `delete_many`, the snapshot (`GET /api/chat_snapshots/{share}`, anonymous) went from 200 to 404, and `GET /api/organizations/{org}/shares` came back empty. Nothing to revoke. [live]
- Sharing in the current UI: `POST /api/organizations/{org}/chat_conversations/{id}/share` (201) after setting access to "anyone with the link"; the Workspace's shares list at `GET /api/organizations/{org}/shares` gives `{uuid, conversation_uuid, visibility, …}`. [live]
- `delete_many` answered `{"deleted":[id],"failed":[],"failed_error_codes":{}}`. Sent again for the same, already deleted id, it answered the same, listing it under `deleted`, so an already deleted Chat never shows up as a not-found failure. The real `failed_error_codes` strings are still unseen. [live]
- `GET` on a deleted Chat: 404 `not_found_error`, `error_code: "chat_conversation_not_found"`. [live]
- `chat_conversations_v2?limit=100&offset=0&archived=false` is accepted: `{data, has_more}`. [live]
- Without the session cookie, `delete_many` and `/api/organizations` answer 403 `permission_error` with `error_code: "account_session_invalid"`, which the Adapter reads as logged out. [live]
- Deleting the Chat open in the tab (by a direct request, as ChatTidy does) leaves the page as it was: it keeps showing the deleted Chat until navigated away. [live]

### Still to check (needs the unpacked extension loaded)

The panel on both sites (Workspace name, full listing, running count), the Selection surviving a reload, the Protected badge layout, the icon badge during a Purge and the notification after it, that a Purge deletes the Chat open in the tab last, losing the session mid-Purge, ChatGPT Share Link revoke (`DELETE /backend-api/share/{id}`), a 429 body, and replacing the fixtures with recorded, anonymised HAR responses.
