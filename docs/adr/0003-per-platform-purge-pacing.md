# Purge speed is set per Platform, not globally

Claude has a bulk delete (`POST …/chat_conversations/delete_many`, the request its own Recents → Select → Delete UI sends), so a Claude Purge sends IDs in chunks of 50 and finishes almost instantly. ChatGPT has no endpoint that deletes a chosen list of Chats and rate-limits single deletes hard: a 429 there can temporarily lock the user out of their own conversation history. So a ChatGPT Purge paces itself adaptively (start around 2 at a time, speed up while responses succeed, back off on the first 429 and honour `Retry-After`, stop on repeated 429s) and runs in the background so the user can keep working. A single fixed concurrency for every Platform was rejected: it would be needlessly slow on Claude and risk a lockout on ChatGPT.

## Consequences

- After any error the Chat list is re-fetched before showing the summary: a failed `delete_many` can still have deleted part of its batch.
- ChatGPT pacing numbers are to be tuned from a live test on a throwaway account (see docs/research/platform-apis.md).
- The live test of 2026-12-05 saw no 429 in 75 deletes, at up to 8 in flight, so the start is now 3 in flight, rising to 6. "Rate-limits single deletes hard" rests on user reports, not on that test. The adaptive back-off stays in case a 429 does come.
- To speed up a Purge without more risk (#13), a ChatGPT Purge now starts at that ceiling of 6 in flight (200 ms between starts, as in the 8-in-flight run) instead of ramping up to it. Live, 30 Chats took 17.2 s for the deletes alone (run 3 in docs/research/platform-apis.md), just over #13's ~15 s target. Climbing back up is kept for after a 429. Going above 6 needs a live test that explains the 500s seen at 8.
- The gap after a 429 grows from that start gap, so the back-off now waits 400 ms, 800 ms… between starts instead of 600 ms, 1200 ms…. With 1 in flight and each delete taking about 3 s, that difference hardly changes the rate; the `Retry-After` wait and the drop to 1 in flight do the backing off.
