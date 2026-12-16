# Submission Contents

| Item | Location |
| --- | --- |
| Source code | `server/`, `client/`, `test/`, config files at the root |
| Setup and run instructions | `README.md` |
| Architecture note | `ARCHITECTURE.md` |
| AI workflow note | `AI_WORKFLOW.md` |
| Live product URL | `LIVE_URL.txt` |
| Walkthrough video URL | `VIDEO_URL.txt` |
| Deployment config | `Dockerfile`, `render.yaml` |
| Automated tests | `test/api.test.js` (run with `npm test`) |

## Test accounts

Password for all accounts: `demo1234`

- alice@ajaia.test (owns the welcome document)
- bob@ajaia.test (editor on the welcome document)
- carol@ajaia.test (no access yet, use to test sharing)

## Status

**Working end to end:** login with seeded accounts, create, rename, rich-text editing, autosave with conflict detection, reopen with formatting preserved, `.txt`/`.md`/`.docx` import, sharing with editor or viewer roles, revoking access, owned vs shared views, Markdown export, persistence in SQLite.

**Intentionally not included:** real-time co-editing with live cursors, signup and password reset, images in documents, comments.

**Next 2 to 4 hours:** version history with restore, live presence over Server-Sent Events, client-side tests for the autosave hook, rate limiting and a persistent volume on the deployment.
