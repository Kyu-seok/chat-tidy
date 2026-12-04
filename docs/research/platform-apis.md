# Platform API findings (researched 2026-12-04)

Gathered from public source code and published request captures; nothing was logged into or deleted. Tags: [code] read in a repo's source, [capture] a developer recorded the site's own UI request, [hearsay] issue or forum report.

## Claude (claude.ai)

- List: `GET /api/organizations/{org}/chat_conversations_v2?limit=&offset=&archived=false` → `{data, has_more}`. [capture] https://github.com/theescodes/unsay/blob/main/docs/api-notes.md
- Bulk delete: `POST /api/organizations/{org}/chat_conversations/delete_many`, body `{"conversation_uuids":[...]}` → 200 `{deleted, failed, failed_error_codes}`. Same request the Recents → Select → Delete UI sends. [code] https://github.com/MatteoLeonesi/bulk-delete-claude-chat/blob/main/delete-all.js · [capture] https://github.com/mattmalcher/chat-cleaner/blob/main/spikes/s5-s7-web/README.md
  - Unknown UUIDs don't block the rest. A 500 can still mean part of the batch was deleted (15 of about 42 in one run). Maximum batch size unknown.
- Single delete: `DELETE /api/organizations/{org}/chat_conversations/{uuid}` → 204.
- Auth: the session cookie plus `content-type`; no CSRF token or device-id header was needed. [capture]
- Rate limits: no 429s reported; no rate-limit headers.
- Quirks: the sidebar can keep showing deleted chats for minutes, even after a reload. Deleting the open chat closes it and may reload the page.

## ChatGPT (chatgpt.com)

- No endpoint found that deletes a chosen list of IDs. `PATCH /backend-api/conversations {is_visible:false}` is delete-all only. [code] https://github.com/sdmunozsierra/chatgpt-conversation-manager
- Single delete (current UI): `DELETE /backend-api/conversation/id/{id}?delete_generated_artifacts=true&delete_uploaded_artifacts=true` → `{"success":true}`. [capture] chat-cleaner S5 · [code] https://github.com/qcrao/bulk-delete-chatGPT/blob/main/chatgptApi.js
  - The older `PATCH /backend-api/conversation/{id} {is_visible:false}` is still used by some tools.
- Auth: `Authorization: Bearer <accessToken>` from `/api/auth/session`, plus the `oai-device-id` (from the `oai-did` cookie) and `chatgpt-account-id` headers.
- Rate limits: single deletes do get 429s ("We've temporarily limited access to your conversations…"), sometimes even with 10 s between deletes; no exact threshold has been published. [hearsay] https://github.com/qcrao/bulk-delete-chatGPT/issues/47, /issues/52, /issues/58
  - qcrao's defaults: 1200 ms base delay, cooldown of up to 30 s after every 10 deletes; on a 429, honour `Retry-After` (60 s if absent), double the delay, stop after 3 429s. https://github.com/qcrao/bulk-delete-chatGPT/blob/main/config.js
- Share links can outlive a deleted chat; chat-cleaner revokes them first with `DELETE /backend-api/share/{id}`. https://github.com/mattmalcher/chat-cleaner
- OpenAI's terms ban programmatic extraction and getting around rate limits.

## Open: live test (approved in principle, needs go-ahead)

Create 30 `chattidy-test-…` chats on a **throwaway** ChatGPT account, delete them with the adaptive pacing, and record when 429s start. Also check whether Claude leaves share links alive after a delete.
