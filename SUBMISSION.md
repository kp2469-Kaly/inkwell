# Submission Contents

Kalyana Pabbisetty wrote the entire project codebase. Claude was used for optimization and debugging.

| Item | Location |
| --- | --- |
| Source code | `server/`, `client/`, `test/`, config files at the root |
| Setup and run instructions | `README.md` |
| Architecture note | `ARCHITECTURE.md` |
| Development note | `DEVELOPMENT.md` |
| Live product URL | `LIVE_URL.txt` |
| Walkthrough video URL | `VIDEO_URL.txt` |
| Deployment config | `Dockerfile`, `render.yaml` |
| Automated tests | `test/api.test.js`, `test/autosave.test.js` (run with `npm test`) |

## Test accounts

Password for all accounts: `demo1234`

- alice@ajaia.test (owns the welcome document)
- bob@ajaia.test (editor on the welcome document)
- carol@ajaia.test (no access yet, use to test sharing)

## Status

**Working end to end:** login with seeded accounts, create, rename, rich-text editing, autosave, reopen with formatting preserved, `.txt`/`.md`/`.docx` import, sharing with editor or viewer roles, revoking access, owned vs shared views, live presence and change push, conflict resolution that keeps local edits, version history with restore, trash with restore and 30-day purge, Markdown export, rate limiting, persistence in SQLite.

**Intentionally not included:** character-level co-editing with live cursors, signup and password reset, images in documents, comments.

**Next 2 to 4 hours:** Yjs-based co-editing, diff view for conflicts and history, Playwright end-to-end tests, durable storage on the deployment.
