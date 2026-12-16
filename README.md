# Inkwell

A lightweight collaborative document editor. Create and format documents, import files, share them with teammates, and keep everything persisted in SQLite.

**Live demo:** https://inkwell-rdao.onrender.com
**Walkthrough video:** see `VIDEO_URL.txt`

## Demo accounts

All seeded accounts use the password `demo1234`. The login screen also has one-click buttons for each.

| User | Email | Starting state |
| --- | --- | --- |
| Alice Chen | alice@ajaia.test | Owns "Welcome to Inkwell" |
| Bob Rivera | bob@ajaia.test | Has editor access to Alice's welcome doc |
| Carol Okafor | carol@ajaia.test | Nothing shared yet, use her to test granting access |

Suggested review flow:

1. Sign in as Alice, open the welcome doc, edit and format text. Watch the save indicator.
2. Click **Share**, add `carol@ajaia.test` as **Can view**.
3. Sign out, sign in as Carol. The doc appears under **Shared with me**, read-only.
4. Sign in as Bob in a second browser (or private window) and edit the same doc. Alice's idle tab picks up the change within a few seconds.
5. From the documents page, **Import file** with a `.txt`, `.md` or `.docx` file.

## Features

- **Editing:** rich text with bold, italic, underline, strikethrough, headings (H1 to H3), bulleted and numbered lists, quotes, code blocks, dividers, undo/redo and keyboard shortcuts.
- **Saving:** debounced autosave with a visible status, `Ctrl/Cmd + S` to save now, and a warning before closing a tab with unsaved changes.
- **Rename:** edit the title inline at the top of the editor.
- **File import:** `.txt`, `.md`/`.markdown` and `.docx` up to 2 MB become new editable documents. Use the button or drag a file onto the documents page.
- **Sharing:** owners grant **Can edit** or **Can view** access by email, change roles, and revoke access. The documents page separates **My documents** from **Shared with me**.
- **Conflict safety:** every save carries the version it was based on. A stale save is rejected and the editor offers to load the latest version instead of silently overwriting someone else's work.
- **Export:** download any document as Markdown.

## Run locally

Requires Node.js 22.13 or newer (uses the built-in `node:sqlite` module, so there are no native builds).

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. The API runs on port 3001 and Vite proxies `/api` to it. A SQLite database is created at `data/inkwell.db` and seeded on first start. Delete the `data/` folder to reset.

Production mode (single server on port 3001 serving the built client):

```bash
npm run build && npm start
```

Tests:

```bash
npm test
```

## Deployment

The app ships as one Docker image (`Dockerfile`) that serves both the API and the static client.

On Render: **New > Blueprint**, point it at the repository, and it will pick up `render.yaml` (free plan). Any Docker host works the same way:

```bash
docker build -t inkwell . && docker run -p 3001:3001 -v inkwell-data:/app/data inkwell
```

Environment variables: `PORT` (default 3001), `DATA_DIR` (default `./data`).

Note: free hosting tiers often use ephemeral disks. The database is reseeded on restart there, which is fine for a demo. Mount a persistent volume at `DATA_DIR` for durable storage.

## Project layout

```
server/
  index.js            entry point: opens DB, seeds, starts HTTP server
  app.js              Express app, security middleware, error handling
  db.js               schema and transaction helper (node:sqlite)
  auth.js             login, sessions, bearer token middleware
  routes/documents.js documents, sharing, import endpoints
  convert.js          file to HTML conversion and sanitizing
  seed.js             demo users and welcome document
client/src/
  App.jsx             session handling and hash routing
  api.js              fetch wrapper with typed errors
  components/         Login, DocumentList, EditorPage, Toolbar, ShareDialog, autosave hook
test/api.test.js      API integration tests
```

## API

| Method | Path | Notes |
| --- | --- | --- |
| POST | /api/auth/login | `{ email, password }` returns `{ token, user }` |
| POST | /api/auth/logout | Ends the session |
| GET | /api/auth/me | Current user |
| GET | /api/users | Users available to share with |
| GET | /api/documents | `{ owned, shared }` |
| POST | /api/documents | Create `{ title?, content? }` |
| POST | /api/documents/import | Multipart `file` field |
| GET | /api/documents/:id | Document with your role |
| PATCH | /api/documents/:id | `{ title?, content?, version }`, 409 on stale version |
| DELETE | /api/documents/:id | Owner only |
| PUT | /api/documents/:id/shares | `{ email, role }`, owner only |
| DELETE | /api/documents/:id/shares/:userId | Owner only |
