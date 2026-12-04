# ChatTidy

A Chrome extension for choosing which of your ChatGPT and Claude chats to delete, then deleting them in one go. Keep the chats that matter and clear out the rest, without the "delete all" button.

- Opens as a side panel next to a chatgpt.com or claude.ai tab and works on the account (Workspace) active in that tab.
- Lists every Chat in that Workspace (archived Chats are left out, as in the Platforms' own lists): title, last-updated date and Project. It never reads message contents.
- Build a Selection quickly: tick single Chats, shift-click a range, search by title, filter by date, show or hide Projects, "select all visible".
- Starred (Claude) and pinned (ChatGPT) Chats are Protected: bulk selection skips them; you can still tick one on its own.
- A confirmation screen, then a 5-second Undo, then the Purge.
- **Claude:** deletes in batches of 50 through the bulk delete Claude's own UI uses, so a Purge finishes almost at once.
- **ChatGPT:** deletes one Chat per request with adaptive pacing (starts at 2 in flight, speeds up while requests succeed, backs off on a rate limit and honours `Retry-After`, stops after repeated rate limits). It runs in the tab in the background, with time left in the panel, a progress badge on the icon and a notification when it ends. Share links are revoked before each Chat is deleted.
- After any error ChatTidy re-lists the Chats, so the summary shows what the Platform actually holds. "Retry failed" deletes just the failures again, after the same 5-second Undo countdown (no second confirmation).
- If a Platform answers in a way ChatTidy doesn't recognise, it stops at once and offers "Copy error details".

Nothing leaves your browser: no server, no analytics, no accounts (see [PRIVACY.md](PRIVACY.md) and [ADR-0002](docs/adr/0002-no-backend-all-data-stays-local.md)). The extension asks only for access to `chatgpt.com` and `claude.ai`, plus `sidePanel`, `storage` and `notifications`.

### Known limits

- ChatTidy uses the Platforms' undocumented internal APIs ([ADR-0001](docs/adr/0001-delete-via-platform-internal-api.md)). They can change without notice.
- **The ChatGPT pacing values are provisional.** They are starting points taken from other open-source tools, not yet tuned by a live test (see [docs/research/platform-apis.md](docs/research/platform-apis.md) and `CHATGPT_PACING` in `src/platforms/chatgpt/chatgpt-adapter.ts`). ChatGPT can temporarily lock you out of your own history if it is pushed too hard, so try a small Purge first.
- On Claude, ChatTidy does not revoke share links: it is not yet known whether Claude keeps a share link alive after its Chat is deleted.

## Install from source

You need Chrome and Node.js 22.12 or newer (an LTS release: 22 or 24).

```sh
git clone https://github.com/Kyu-seok/chat-tidy.git
cd chat-tidy
npm ci
npm run build
```

Then in Chrome:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `.output/chrome-mv3` folder.
3. Open chatgpt.com or claude.ai, log in, and click the ChatTidy icon in the toolbar.

`npm run dev` starts a development build that reloads as you edit.

## Run the tests

```sh
npm test          # Vitest in watch mode
npx vitest run    # the tests once
npm run gate      # type check, tests and production build: what must pass before merging
```

The tests drive the real side panel, Purge engine and Platform Adapters against fake Platforms built from anonymised recorded responses (`src/testing/`), with Chrome's APIs and time faked. They never talk to the real sites.

## Build for the Chrome Web Store

```sh
npm run zip
```

This makes a production build and writes the upload zip to `.output/chattidy-<version>-chrome.zip`. The listing text is in [docs/store-listing.md](docs/store-listing.md). The icons in `public/icon/` are drawn by `npm run icons` (`scripts/make-icons.mjs`).

## Report a Platform API change

ChatGPT and Claude can change their internal APIs at any time. When a Purge stops with "… changed something ChatTidy relies on. Nothing else was deleted. Check for an update.":

1. Check for a newer version of ChatTidy first.
2. Click **Copy error details** in the panel. It copies something like this:

   ```json
   {
     "platform": "Claude",
     "kind": "ApiChanged",
     "endpoint": "POST /api/organizations/{id}/chat_conversations/delete_many",
     "status": 200,
     "shape": "{ deleted: [string], failed: [] }"
   }
   ```

   It holds the endpoint (IDs replaced by `{id}`), the status code and the shape of the response (key names and types, never values), and never your Chat titles. Read it before you share it.
3. [Open an issue](https://github.com/Kyu-seok/chat-tidy/issues/new) titled "API change: <Platform>", paste the details, and say roughly what you were doing (loading the list, or a Purge of about how many Chats).

Each Platform's API knowledge lives in one file (`src/platforms/<platform>/<platform>-adapter.ts`), so a fix usually touches only that file and its fake Platform.

## Project docs

- [GLOSSARY.md](GLOSSARY.md): the words used in code and docs (Platform, Chat, Selection, Purge, …).
- [docs/adr/](docs/adr/): the decisions behind the design.

## License

[MIT](LICENSE)
