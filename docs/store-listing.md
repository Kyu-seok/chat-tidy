# Chrome Web Store listing

Text to paste into the Chrome Web Store developer dashboard. Keep it in step with what the code does; the privacy statement is `PRIVACY.md`.

## Name

ChatTidy

## Summary (132 characters max)

Select and delete many ChatGPT and Claude chats at once. Reads only titles and dates. Sends nothing anywhere.

## Category

Productivity

## Description

ChatTidy lets you pick exactly which ChatGPT or Claude chats to delete, and deletes them together in one go. Keep the chats that matter; clear out the rest.

Open ChatTidy from the toolbar while you are on chatgpt.com or claude.ai. A side panel lists every chat in the account you are using, and gives you fast ways to choose:

• Tick single chats, or shift-click to select a whole range
• Search by title
• Filter by last-updated date, and show or hide chats from chosen Projects
• "Select all visible" to select everything that matches your filters

Chats you starred or pinned are marked Protected: bulk selection always skips them, so you can only delete one by ticking it yourself.

Before anything is deleted, ChatTidy shows the chats you picked and asks you to confirm, then gives you 5 seconds to undo.

On Claude, a delete of 100 chats finishes in seconds. ChatGPT limits how fast chats can be deleted, so on ChatGPT ChatTidy slows down to stay within its limits, shows the time left, and keeps going in the background while you carry on. A badge on the icon shows progress and a notification tells you when it's done. If ChatGPT keeps asking it to slow down, ChatTidy stops and tells you to try again later. Deleting a ChatGPT chat with ChatTidy also revokes its public share link.

What ChatTidy does with your data:

• Reads your chat titles and dates to list them.
• Deletes only the chats you select.
• Sends nothing anywhere.

ChatTidy never reads the messages inside your chats. It has no server, no analytics and no account. It only has access to chatgpt.com and claude.ai.

ChatTidy uses the same internal requests as the ChatGPT and Claude websites themselves. Those can change without notice; if one does, ChatTidy stops at once rather than guess, tells you that nothing else was deleted, and lets you copy the error details to report it.

ChatTidy is free and open source (MIT license): https://github.com/Kyu-seok/chat-tidy

ChatTidy is not affiliated with OpenAI or Anthropic.

## Privacy practices tab

**Single purpose:** Select and delete chosen chats on chatgpt.com and claude.ai.

**Permission justifications:**

- Host permission (`https://chatgpt.com/*`, `https://claude.ai/*`): to list the user's chats on these two sites and delete the ones they select, using their existing login.
- `sidePanel`: ChatTidy's interface is a side panel next to the chat site.
- `storage`: to keep the user's current selection (chat IDs only) on their own computer, so a reload doesn't lose it.
- `notifications`: to tell the user when a long ChatGPT delete running in the background has finished.

**Remote code:** No. All code is in the package.

**Data usage:** ChatTidy handles "website content" (chat titles and dates) only to show it to the user in the side panel. Nothing is collected or transmitted to the developer or any third party. Tick all three certifications (not sold, not used for unrelated purposes, not used for creditworthiness).

**Privacy policy URL:** https://github.com/Kyu-seok/chat-tidy/blob/main/PRIVACY.md

## Assets still to make by hand

- At least one 1280×800 screenshot of the side panel next to a chat site (use a throwaway account with made-up chat titles).
- The 128×128 store icon is `public/icon/128.png`.
