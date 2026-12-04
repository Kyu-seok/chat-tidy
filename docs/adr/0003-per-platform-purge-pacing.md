# Purge speed is set per Platform, not globally

Claude has a bulk delete (`POST …/chat_conversations/delete_many`, the request its own Recents → Select → Delete UI sends), so a Claude Purge sends IDs in chunks of 50 and finishes almost instantly. ChatGPT has no endpoint that deletes a chosen list of Chats and rate-limits single deletes hard: a 429 there can temporarily lock the user out of their own conversation history. So a ChatGPT Purge paces itself adaptively (start around 2 at a time, speed up while responses succeed, back off on the first 429 and honour `Retry-After`, stop on repeated 429s) and runs in the background so the user can keep working. A single fixed concurrency for every Platform was rejected: it would be needlessly slow on Claude and risk a lockout on ChatGPT.

## Consequences

- After any error the Chat list is re-fetched before showing the summary: a failed `delete_many` can still have deleted part of its batch.
- ChatGPT pacing numbers are to be tuned from a live test on a throwaway account (see docs/research/platform-apis.md).
