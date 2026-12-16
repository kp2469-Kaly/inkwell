# Architecture Note

Kalyana Pabbisetty wrote the entire project codebase. Claude was used for optimization and debugging.

## Shape of the system

```
Browser (React + TipTap)  --JSON/HTTPS-->  Express API  -->  SQLite (node:sqlite, WAL)
        |   <------ Server-Sent Events -----   |
   autosave hook                     zod validation, sanitize-html,
   version tracking                  role checks per request,
   presence, live sync               per-document event hub
```

One Node process serves the API and the built client. That keeps deployment to a single container and avoids CORS entirely.

## What I prioritized and why

**1. An editing experience that feels trustworthy.** A document editor fails if people lose work. So the investment went into the save path rather than more toolbar buttons:
- Debounced autosave with one request in flight at a time. Edits made during a save are merged and sent right after.
- A clear status indicator (Unsaved, Saving, Saved, Save failed with Retry).
- Optimistic concurrency: every document has a `version`. A `PATCH` must include the version it was based on, and the `UPDATE ... WHERE version = ?` either succeeds atomically or returns `409` with the current document. Two people editing the same doc can never silently clobber each other.
- On a conflict, saving pauses and local edits stay in the editor. The user chooses to keep their version (overwrite against the version they have now seen) or load the latest. Nothing is thrown away without a decision.
- Each open document holds a Server-Sent Events stream. The server pushes presence and "version N saved by X" events; idle tabs fetch and apply the new content immediately. SSE was chosen over WebSockets because traffic is one-way, it works through standard HTTP proxies, and the browser reconnects automatically. On reconnect the client resyncs, so missed events do not matter.
- Version history: the state before an edit is snapshotted at most every 5 minutes, and always before a restore, so a restore can be undone. Snapshotting and the update happen in one transaction.

**2. Access control that is enforced on the server, not just hidden in the UI.** There is one query that resolves a user's role (`owner`, `editor`, `viewer`) for a document, and every endpoint goes through it. Documents you cannot access return `404` instead of `403` so IDs do not leak existence. Only owners can share, change roles, revoke, or delete.

**3. Storing HTML, sanitized on the way in.** TipTap produces HTML, imports produce HTML, and the editor reads HTML. Storing it directly preserves formatting with zero translation loss. Because content comes from clients and uploaded files, the server runs it through an allow-list sanitizer (`sanitize-html`) before every write. Scripts, event handlers and `javascript:` URLs never reach the database.

**4. Deletion that matches what users expect.** Deleting is a soft delete into the owner's trash, as in Google Drive. While a document is in the trash it disappears for everyone, including people it was shared with, because the owner decides whether their content stays available. Restoring brings back the document with its shares and history intact. A purge job removes trashed items after 30 days, so deletion is real and not indefinite retention. Collaborators who want their own copy can export it while they have access.

**5. File import that produces a real document.** Uploading a `.txt`, `.md` or `.docx` creates a new editable document with structure preserved: Markdown goes through `marked`, Word through `mammoth`, plain text is escaped and split into paragraphs. Files are held in memory (2 MB limit) and never written to disk, so there is no storage cleanup or path traversal surface.

## Key decisions

| Decision | Reason |
| --- | --- |
| SQLite via built-in `node:sqlite` | Zero native compilation, zero external services, transactional, trivially portable. Reviewers run `npm install` and it works. |
| TipTap (ProseMirror) | Mature schema-based editor. Output is predictable HTML, which keeps sanitizing and storage simple. |
| Opaque session tokens in httpOnly SameSite cookies | Revocable on logout, unreadable from page scripts, no JWT secret management. A same-origin check on writes adds CSRF defense in depth. Passwords hashed with scrypt. |
| In-memory rate limiter | Protects sign-in and imports without Redis. Correct for one instance; would move to a shared store when scaling out. |
| Autosave as an isolated hook with an injected `save` function | Keeps the trickiest client logic testable without a browser or network. |
| Seeded users instead of signup | The prompt is about documents and sharing. A signup flow adds surface area without demonstrating anything new. |
| Hash routing, no router library | Two screens do not justify a dependency. |
| Editor bundle split into its own chunk, Markdown export lazy loaded | Faster first paint for the login and list screens. |

## What I intentionally left out

- **Character-level co-editing (CRDT/OT, live cursors).** Doing this properly means Yjs plus a WebSocket server and changes how persistence works. Version checks, live push and explicit conflict resolution give safe, visible collaboration at a fraction of the complexity.
- **Signup, password reset, organizations.**
- **Images and attachments inside documents.**
- **Comments and suggestion mode.**

## What I would build next with 2 to 4 more hours

1. Character-level co-editing with Yjs over WebSockets, replacing whole-document saves with incremental updates.
2. A side-by-side diff in the conflict banner and the history view.
3. End-to-end browser tests (Playwright) for the two-user flows.
4. A persistent volume or managed Postgres for the deployment, and a shared store for rate limits and events when running more than one instance.
