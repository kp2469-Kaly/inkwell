import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { HttpError, forbidden, notFound } from '../errors.js';
import { fileToHtml, MAX_UPLOAD_BYTES, sanitizeDocumentHtml, titleFromFilename } from '../convert.js';
import { transaction } from '../db.js';
import { rateLimit } from '../rateLimit.js';

const MAX_CONTENT_CHARS = 1_000_000;
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const MAX_SNAPSHOTS = 50;
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const title = z.string().trim().min(1, 'Title cannot be empty').max(200, 'Title must be 200 characters or fewer');
const content = z.string().max(MAX_CONTENT_CHARS, 'Document is too large');
const version = z.number().int().positive();

const createSchema = z.object({ title: title.optional(), content: content.optional() });
const updateSchema = z
  .object({ title: title.optional(), content: content.optional(), version })
  .refine((v) => v.title !== undefined || v.content !== undefined, 'Nothing to update');
const restoreSchema = z.object({ version });
const shareSchema = z.object({
  email: z.string().trim().email('Enter a valid email'),
  role: z.enum(['viewer', 'editor']).default('editor'),
});
const uuid = z.string().uuid();
const intId = z.coerce.number().int().positive();

const canEdit = (role) => role === 'owner' || role === 'editor';

export function documentsRouter(db, hub, { importLimit = 20 } = {}) {
  const router = Router();

  const q = {
    owned: db.prepare(`
      SELECT d.id, d.title, d.updated_at, d.created_at,
             (SELECT COUNT(*) FROM shares s WHERE s.document_id = d.id) AS share_count
      FROM documents d WHERE d.owner_id = ? AND d.deleted_at IS NULL ORDER BY d.updated_at DESC
    `),
    trashed: db.prepare(`
      SELECT d.id, d.title, d.updated_at, d.deleted_at,
             (SELECT COUNT(*) FROM shares s WHERE s.document_id = d.id) AS share_count
      FROM documents d WHERE d.owner_id = ? AND d.deleted_at IS NOT NULL ORDER BY d.deleted_at DESC
    `),
    trashedById: db.prepare('SELECT id FROM documents WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL'),
    setDeleted: db.prepare('UPDATE documents SET deleted_at = ? WHERE id = ?'),
    purgeTrash: db.prepare('DELETE FROM documents WHERE deleted_at IS NOT NULL AND deleted_at <= ?'),
    shared: db.prepare(`
      SELECT d.id, d.title, d.updated_at, d.created_at, s.role, u.name AS owner_name, u.email AS owner_email
      FROM shares s
      JOIN documents d ON d.id = s.document_id
      JOIN users u ON u.id = d.owner_id
      WHERE s.user_id = ? AND d.deleted_at IS NULL ORDER BY d.updated_at DESC
    `),
    access: db.prepare(`
      SELECT d.*, u.name AS owner_name, u.email AS owner_email,
             CASE WHEN d.owner_id = ? THEN 'owner' ELSE s.role END AS role
      FROM documents d
      JOIN users u ON u.id = d.owner_id
      LEFT JOIN shares s ON s.document_id = d.id AND s.user_id = ?
      WHERE d.id = ? AND d.deleted_at IS NULL AND (d.owner_id = ? OR s.user_id IS NOT NULL)
    `),
    shares: db.prepare(`
      SELECT u.id AS user_id, u.email, u.name, s.role
      FROM shares s JOIN users u ON u.id = s.user_id
      WHERE s.document_id = ? ORDER BY u.name
    `),
    insert: db.prepare(`
      INSERT INTO documents (id, owner_id, title, content, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    update: db.prepare(`
      UPDATE documents
      SET title = COALESCE(?, title), content = COALESCE(?, content),
          version = version + 1, updated_by = ?, updated_at = ?
      WHERE id = ? AND version = ?
    `),
    remove: db.prepare('DELETE FROM documents WHERE id = ?'),
    userByEmail: db.prepare('SELECT id, email, name FROM users WHERE email = ?'),
    upsertShare: db.prepare(`
      INSERT INTO shares (document_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (document_id, user_id) DO UPDATE SET role = excluded.role
    `),
    removeShare: db.prepare('DELETE FROM shares WHERE document_id = ? AND user_id = ?'),
    lastSnapshot: db.prepare('SELECT created_at FROM document_versions WHERE document_id = ? ORDER BY id DESC LIMIT 1'),
    insertSnapshot: db.prepare(`
      INSERT INTO document_versions (document_id, version, title, content, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?)
    `),
    pruneSnapshots: db.prepare(`
      DELETE FROM document_versions WHERE document_id = ? AND id NOT IN (
        SELECT id FROM document_versions WHERE document_id = ? ORDER BY id DESC LIMIT ?
      )
    `),
    listSnapshots: db.prepare(`
      SELECT v.id, v.version, v.title, v.created_at, u.name AS author_name
      FROM document_versions v LEFT JOIN users u ON u.id = v.author_id
      WHERE v.document_id = ? ORDER BY v.id DESC
    `),
    getSnapshot: db.prepare(`
      SELECT v.id, v.version, v.title, v.content, v.created_at, u.name AS author_name
      FROM document_versions v LEFT JOIN users u ON u.id = v.author_id
      WHERE v.document_id = ? AND v.id = ?
    `),
    userName: db.prepare('SELECT name FROM users WHERE id = ?'),
  };

  // Trashed documents are removed for good once the retention window passes.
  const purge = () => q.purgeTrash.run(Date.now() - TRASH_RETENTION_MS);
  purge();
  setInterval(purge, 60 * 60 * 1000).unref();

  function loadTrashed(req) {
    const id = uuid.safeParse(req.params.id);
    const doc = id.success && q.trashedById.get(id.data, req.user.id);
    if (!doc) throw notFound('Document in trash');
    return doc;
  }

  function loadAccessible(req) {
    const id = uuid.safeParse(req.params.id);
    if (!id.success) throw notFound('Document');
    const uid = req.user.id;
    const doc = q.access.get(uid, uid, id.data, uid);
    if (!doc) throw notFound('Document');
    return doc;
  }

  function loadEditable(req) {
    const doc = loadAccessible(req);
    if (!canEdit(doc.role)) throw forbidden('You have view-only access to this document');
    return doc;
  }

  function loadOwned(req, message) {
    const doc = loadAccessible(req);
    if (doc.role !== 'owner') throw forbidden(message);
    return doc;
  }

  function present(doc) {
    return {
      id: doc.id,
      title: doc.title,
      content: doc.content,
      version: doc.version,
      role: doc.role,
      owner: { id: doc.owner_id, name: doc.owner_name, email: doc.owner_email },
      updatedBy: doc.updated_by ? q.userName.get(doc.updated_by)?.name ?? null : null,
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
      shares: doc.role === 'owner' ? q.shares.all(doc.id) : undefined,
    };
  }

  const reload = (req, id) => present(q.access.get(req.user.id, req.user.id, id, req.user.id));

  function snapshot(doc) {
    q.insertSnapshot.run(doc.id, doc.version, doc.title, doc.content, doc.updated_by, doc.updated_at);
    q.pruneSnapshots.run(doc.id, doc.id, MAX_SNAPSHOTS);
  }

  /** Atomically applies a versioned update, snapshotting the prior state when due. */
  function applyUpdate(req, doc, { title: nextTitle, content: nextContent, expectedVersion, forceSnapshot }) {
    const now = Date.now();
    const changed = transaction(db, () => {
      const last = q.lastSnapshot.get(doc.id);
      const due = forceSnapshot || (nextContent !== null && (!last || now - last.created_at >= SNAPSHOT_INTERVAL_MS));
      const { changes } = q.update.run(nextTitle, nextContent, req.user.id, now, doc.id, expectedVersion);
      if (changes > 0 && due && doc.version === expectedVersion) snapshot(doc);
      return changes > 0;
    });
    if (!changed) {
      throw new HttpError(409, 'This document was changed by someone else.', { current: reload(req, doc.id) });
    }
    const fresh = reload(req, doc.id);
    hub.publish(doc.id, 'update', { version: fresh.version, by: { id: req.user.id, name: req.user.name } });
    return fresh;
  }

  function createDocument(ownerId, docTitle, html) {
    const id = randomUUID();
    const now = Date.now();
    q.insert.run(id, ownerId, docTitle, html, ownerId, now, now);
    return id;
  }

  router.get('/', (req, res) => {
    res.json({ owned: q.owned.all(req.user.id), shared: q.shared.all(req.user.id) });
  });

  router.get('/trash', (req, res) => {
    res.json({ documents: q.trashed.all(req.user.id), retentionDays: TRASH_RETENTION_MS / 86_400_000 });
  });

  router.post('/', (req, res) => {
    const body = createSchema.parse(req.body ?? {});
    const id = createDocument(req.user.id, body.title ?? 'Untitled document', sanitizeDocumentHtml(body.content));
    res.status(201).json(reload(req, id));
  });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });
  const importLimiter = rateLimit({
    windowMs: 60_000,
    max: importLimit,
    key: (req) => `import:${req.user.id}`,
    message: 'Too many uploads. Wait a minute and try again.',
  });

  router.post('/import', importLimiter, upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file to upload');
    const filename = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const html = await fileToHtml(filename, req.file.buffer);
    const id = createDocument(req.user.id, titleFromFilename(filename), html);
    res.status(201).json(reload(req, id));
  });

  router.get('/:id', (req, res) => res.json(present(loadAccessible(req))));

  router.get('/:id/events', (req, res) => {
    const doc = loadAccessible(req);
    hub.subscribe(doc.id, { id: req.user.id, name: req.user.name }, req, res);
  });

  router.patch('/:id', (req, res) => {
    const doc = loadEditable(req);
    const body = updateSchema.parse(req.body);
    res.json(applyUpdate(req, doc, {
      title: body.title ?? null,
      content: body.content === undefined ? null : sanitizeDocumentHtml(body.content),
      expectedVersion: body.version,
    }));
  });

  router.delete('/:id', (req, res) => {
    const doc = loadOwned(req, 'Only the owner can delete this document');
    q.setDeleted.run(Date.now(), doc.id);
    hub.publish(doc.id, 'deleted', {});
    res.status(204).end();
  });

  router.post('/:id/restore', (req, res) => {
    const { id } = loadTrashed(req);
    q.setDeleted.run(null, id);
    res.json(reload(req, id));
  });

  router.delete('/:id/permanent', (req, res) => {
    const { id } = loadTrashed(req);
    q.remove.run(id);
    res.status(204).end();
  });

  router.get('/:id/versions', (req, res) => {
    const doc = loadAccessible(req);
    res.json({ versions: q.listSnapshots.all(doc.id) });
  });

  router.get('/:id/versions/:versionId', (req, res) => {
    const doc = loadAccessible(req);
    const snap = q.getSnapshot.get(doc.id, intId.parse(req.params.versionId));
    if (!snap) throw notFound('Version');
    res.json(snap);
  });

  router.post('/:id/versions/:versionId/restore', (req, res) => {
    const doc = loadEditable(req);
    const snap = q.getSnapshot.get(doc.id, intId.parse(req.params.versionId));
    if (!snap) throw notFound('Version');
    const { version: expectedVersion } = restoreSchema.parse(req.body);
    res.json(applyUpdate(req, doc, { title: snap.title, content: snap.content, expectedVersion, forceSnapshot: true }));
  });

  router.put('/:id/shares', (req, res) => {
    const doc = loadOwned(req, 'Only the owner can manage sharing');
    const { email, role } = shareSchema.parse(req.body);
    const target = q.userByEmail.get(email);
    if (!target) throw new HttpError(404, `No user found with email ${email}`);
    if (target.id === req.user.id) throw new HttpError(400, 'You already own this document');
    q.upsertShare.run(doc.id, target.id, role, Date.now());
    hub.publish(doc.id, 'access', { role }, { onlyUserId: target.id });
    res.json({ shares: q.shares.all(doc.id) });
  });

  router.delete('/:id/shares/:userId', (req, res) => {
    const doc = loadOwned(req, 'Only the owner can manage sharing');
    const userId = intId.parse(req.params.userId);
    q.removeShare.run(doc.id, userId);
    hub.disconnect(doc.id, userId);
    res.json({ shares: q.shares.all(doc.id) });
  });

  return router;
}
