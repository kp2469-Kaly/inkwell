# AI Workflow Note

## Tools used

- **Claude Code** for scaffolding, drafting modules, and writing the first pass of the test suite.
- Browser devtools and the in-app browser for manually checking UI behavior.

## Where AI materially sped things up

- **Boilerplate and wiring:** Express routing, the error handler, Vite config, the Dockerfile and the CSS foundation. This is code I know how to write but where typing speed is the bottleneck.
- **Library recall:** TipTap v2 APIs (`useEditorState`, extension setup), `mammoth` and `sanitize-html` options, `node:sqlite` statement API.
- **Test enumeration:** listing edge cases for sharing permissions and file import (unsupported type, corrupt `.docx`, missing file, HTML in plain text).

## What I changed or rejected

- **Rejected `better-sqlite3`** in favor of Node's built-in `node:sqlite` so reviewers never hit a native build failure on install.
- **Rejected last-write-wins saving.** The first draft just `PATCH`ed content. I added the `version` column, the conditional `UPDATE`, the `409` response and the conflict banner.
- **Fixed a render loop risk:** the autosave hook initially returned a new object each render, which would have restarted effects on every keystroke. I memoized it and read it through a ref inside long-lived effects such as the event stream.
- **Changed conflict handling:** the first version dropped local edits when loading the latest document. I reworked the hook so a conflict pauses saving and keeps edits until the user chooses.
- **Moved sessions out of `localStorage`** into httpOnly cookies, and added an origin check on writes.
- **Replaced polling with Server-Sent Events**, and made sure the compression middleware does not buffer the stream (`Cache-Control: no-transform`).
- **Tightened access errors:** changed "forbidden" to "not found" for documents a user cannot see, so the API does not reveal that a document ID exists.
- **Build fix:** a suggested manual chunk included `@tiptap/pm`, which has no root export and broke the Vite build. Removed it.
- **Trimmed scope:** dropped suggestions for a signup flow and real-time CRDT sync as out of proportion for the timebox.

## How I verified correctness and quality

- **Automated:** `npm test` runs 22 tests. API integration tests against an in-memory database cover cookie sessions, rate limiting, cross-origin blocking, create/rename/edit/reopen with formatting, sanitization, stale write conflicts, validation, owner/editor/viewer permissions, sharing and revoking, version history and restore, trash and purge, the live event stream, and Markdown/text/docx import. Hook tests with fake timers cover debouncing, merging edits made during a save, retry after failure, and both conflict resolutions.
- **Manual end-to-end:** ran the production build and walked through the flows as all three seeded users: formatting, autosave status, rename, sharing as viewer and editor, revoking, import, export, and two sessions editing the same doc to trigger the conflict path.
- **Code review:** read every generated file before keeping it, with particular attention to the permission query, the sanitizer allow-list, and the autosave state machine, since those are where subtle bugs cost the most.
