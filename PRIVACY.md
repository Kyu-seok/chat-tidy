# ChatTidy privacy statement

ChatTidy has no server. It sends nothing anywhere: no analytics, no tracking, no accounts, no licence checks. Everything it reads stays in your browser. This is a deliberate design decision (see `docs/adr/0002-no-backend-all-data-stays-local.md`); adding any server would need a new, public decision first.

## What ChatTidy reads

ChatTidy only reads data while you use it in a chatgpt.com or claude.ai tab. It reads it from that site, using the session you are already logged in with, the same way the site's own pages do.

- **Your Chat list:** each Chat's ID, title and last-updated date; whether you starred or pinned it; and which Project it belongs to, if any. ChatTidy never reads the messages inside your Chats.
- **The Workspace you are in:** its ID and name, so the panel can show which account it is working on.
- **On ChatGPT, your shared links:** which Chats have a public share link, so ChatTidy can revoke a link before deleting its Chat.
- **What the site needs to accept requests:** on ChatGPT, the session token and device ID the site's own pages send; on Claude, the cookie that says which organization is active. These are only ever sent back to the same site.

## What ChatTidy changes

ChatTidy deletes only the Chats you select and confirm. On ChatGPT it also revokes the public share links of those Chats. It never deletes Projects, and it does nothing to any Chat you did not select.

## What ChatTidy stores

- **Your Selection:** the IDs (not titles) of the Chats you have selected, kept in Chrome's extension storage on your computer, separately for each site and Workspace. It is there so a reload or a closed panel doesn't lose your picks. It is removed after a fully successful Purge, and when you clear the Selection.
- Nothing else is stored. The Chat list is held only in memory, inside the chat site's tab, and is gone when you close or reload that tab.

## Where data goes

- Requests go only to chatgpt.com and claude.ai, the sites you are already using.
- Nothing is sent to the ChatTidy developer or anyone else.
- When a Purge stops, or the Chats can't be loaded, because a site changed its API, the "Copy error details" button copies a short report (the endpoint, the status code and the shape of the response, never Chat titles) to your clipboard. It is only shared if you choose to paste it somewhere, for example into a GitHub issue.

## Permissions

| Permission | Why |
| --- | --- |
| Access to `chatgpt.com` and `claude.ai` | To list and delete your Chats on those two sites. ChatTidy cannot read any other site. |
| `sidePanel` | To show ChatTidy next to the chat site. |
| `storage` | To keep your Selection between visits, as above. |
| `notifications` | To tell you when a background ChatGPT Purge finishes. |

## Questions

ChatTidy is open source under the MIT license: you can read every line at https://github.com/Kyu-seok/chat-tidy. Questions and reports go to the issue tracker there.
