# Architecture Note

## Shape of the system

```
Browser (React + TipTap)  --JSON/HTTPS-->  Express API  -->  SQLite (node:sqlite, WAL)
        |                                      |
   autosave hook                     zod validation, sanitize-html,
   version tracking                  role checks per request
```

One Node process serves the API and the built client. That keeps deployment to a single container and avoids CORS entirely.

## What I prioritized and why

**1. An editing experience that feels trustworthy.** A document editor fails if people lose work. So the investment went into the save path rather than more toolbar buttons:
- Debounced autosave with one request in flight at a time. Edits made during a save are merged and sent right after.
- A clear status indicator (Unsaved, Saving, Saved, Save failed with Retry).
- Optimistic concurrency: every document has a `version`. A `PATCH` must include the version it was based on, and the `UPDATE ... WHERE version = ?` either succeeds atomically or returns `409` with the current document. Two people editing the same doc can never silently clobber each other.
- Idle tabs poll every 8 seconds and pull in newer versions, so collaborators see each other's changes without real-time infrastructure.

**2. Access control that is enforced on the server, not just hidden in the UI.** There is one query that resolves a user's role (`owner`, `editor`, `viewer`) for a document, and every endpoint goes through it. Documents you cannot access return `404` instead of `403` so IDs do not leak existence. Only owners can share, change roles, revoke, or delete.

**3. Storing HTML, sanitized on the way in.** TipTap produces HTML, imports produce HTML, and the editor reads HTML. Storing it directly preserves formatting with zero translation loss. Because content comes from clients and uploaded files, the server runs it through an allow-list sanitizer (`sanitize-html`) before every write. Scripts, event handlers and `javascript:` URLs never reach the database.

**4. File import that produces a real document.** Uploading a `.txt`, `.md` or `.docx` creates a new editable document with structure preserved: Markdown goes through `marked`, Word through `mammoth`, plain text is escaped and split into paragraphs. Files are held in memory (2 MB limit) and never written to disk, so there is no storage cleanup or path traversal surface.

## Key decisions

| Decision | Reason |
| --- | --- |
| SQLite via built-in `node:sqlite` | Zero native compilation, zero external services, transactional, trivially portable. Reviewers run `npm install` and it works. |
| TipTap (ProseMirror) | Mature schema-based editor. Output is predictable HTML, which keeps sanitizing and storage simple. |
| Opaque session tokens in a table | Revocable on logout, no JWT secret management. Passwords hashed with scrypt. |
| Seeded users instead of signup | The prompt is about documents and sharing. A signup flow adds surface area without demonstrating anything new. |
| Hash routing, no router library | Two screens do not justify a dependency. |
| Editor bundle split into its own chunk, Markdown export lazy loaded | Faster first paint for the login and list screens. |

## What I intentionally left out

- **Real-time co-editing (CRDT/OT, cursors).** Doing this properly means Yjs plus a WebSocket server and changes how persistence works. Version checks plus polling give safe, visible collaboration at a fraction of the complexity.
- **Signup, password reset, organizations.**
- **Images and attachments inside documents.**
- **Comments, suggestion mode, version history UI.**

## What I would build next with 2 to 4 more hours

1. Version history: snapshot content on each save into a `document_versions` table and add a restore view. The version column is already there.
2. Live presence over Server-Sent Events: show who else has the doc open and push updates instead of polling.
3. Client-side tests for the autosave hook (merge during in-flight save, retry after failure, conflict path) with Vitest and Testing Library.
4. Rate limiting on login and import, and a persistent volume on the deployment.
