import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { HttpError, forbidden, notFound } from '../errors.js';
import { fileToHtml, MAX_UPLOAD_BYTES, sanitizeDocumentHtml, titleFromFilename } from '../convert.js';
import { transaction } from '../db.js';

const MAX_CONTENT_CHARS = 1_000_000;

const title = z.string().trim().min(1, 'Title cannot be empty').max(200, 'Title must be 200 characters or fewer');
const content = z.string().max(MAX_CONTENT_CHARS, 'Document is too large');

const createSchema = z.object({ title: title.optional(), content: content.optional() });
const updateSchema = z
  .object({ title: title.optional(), content: content.optional(), version: z.number().int().positive() })
  .refine((v) => v.title !== undefined || v.content !== undefined, 'Nothing to update');
const shareSchema = z.object({
  email: z.string().trim().email('Enter a valid email'),
  role: z.enum(['viewer', 'editor']).default('editor'),
});
const idParam = z.string().uuid();

const canEdit = (role) => role === 'owner' || role === 'editor';

export function documentsRouter(db) {
  const router = Router();

  const q = {
    owned: db.prepare(`
      SELECT d.id, d.title, d.updated_at, d.created_at,
             (SELECT COUNT(*) FROM shares s WHERE s.document_id = d.id) AS share_count
      FROM documents d WHERE d.owner_id = ? ORDER BY d.updated_at DESC
    `),
    shared: db.prepare(`
      SELECT d.id, d.title, d.updated_at, d.created_at, s.role, u.name AS owner_name, u.email AS owner_email
      FROM shares s
      JOIN documents d ON d.id = s.document_id
      JOIN users u ON u.id = d.owner_id
      WHERE s.user_id = ? ORDER BY d.updated_at DESC
    `),
    access: db.prepare(`
      SELECT d.*, u.name AS owner_name, u.email AS owner_email,
             CASE WHEN d.owner_id = ? THEN 'owner' ELSE s.role END AS role
      FROM documents d
      JOIN users u ON u.id = d.owner_id
      LEFT JOIN shares s ON s.document_id = d.id AND s.user_id = ?
      WHERE d.id = ? AND (d.owner_id = ? OR s.user_id IS NOT NULL)
    `),
    shares: db.prepare(`
      SELECT u.id AS user_id, u.email, u.name, s.role
      FROM shares s JOIN users u ON u.id = s.user_id
      WHERE s.document_id = ? ORDER BY u.name
    `),
    insert: db.prepare(`
      INSERT INTO documents (id, owner_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    `),
    update: db.prepare(`
      UPDATE documents
      SET title = COALESCE(?, title), content = COALESCE(?, content), version = version + 1, updated_at = ?
      WHERE id = ? AND version = ?
    `),
    remove: db.prepare('DELETE FROM documents WHERE id = ?'),
    userByEmail: db.prepare('SELECT id, email, name FROM users WHERE email = ?'),
    upsertShare: db.prepare(`
      INSERT INTO shares (document_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (document_id, user_id) DO UPDATE SET role = excluded.role
    `),
    removeShare: db.prepare('DELETE FROM shares WHERE document_id = ? AND user_id = ?'),
  };

  function loadAccessible(req) {
    const id = idParam.safeParse(req.params.id);
    if (!id.success) throw notFound('Document');
    const uid = req.user.id;
    const doc = q.access.get(uid, uid, id.data, uid);
    if (!doc) throw notFound('Document');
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
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
      shares: doc.role === 'owner' ? q.shares.all(doc.id) : undefined,
    };
  }

  function createDocument(ownerId, docTitle, html) {
    const id = randomUUID();
    const now = Date.now();
    q.insert.run(id, ownerId, docTitle, html, now, now);
    return id;
  }

  const reload = (req, id) => present(q.access.get(req.user.id, req.user.id, id, req.user.id));

  router.get('/', (req, res) => {
    res.json({ owned: q.owned.all(req.user.id), shared: q.shared.all(req.user.id) });
  });

  router.post('/', (req, res) => {
    const body = createSchema.parse(req.body ?? {});
    const id = createDocument(req.user.id, body.title ?? 'Untitled document', sanitizeDocumentHtml(body.content));
    res.status(201).json(reload(req, id));
  });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

  router.post('/import', upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file to upload');
    const filename = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const html = await fileToHtml(filename, req.file.buffer);
    const id = createDocument(req.user.id, titleFromFilename(filename), html);
    res.status(201).json(reload(req, id));
  });

  router.get('/:id', (req, res) => res.json(present(loadAccessible(req))));

  router.patch('/:id', (req, res) => {
    const doc = loadAccessible(req);
    if (!canEdit(doc.role)) throw forbidden('You have view-only access to this document');
    const body = updateSchema.parse(req.body);
    const html = body.content === undefined ? null : sanitizeDocumentHtml(body.content);
    const { changes } = q.update.run(body.title ?? null, html, Date.now(), doc.id, body.version);
    if (changes === 0) {
      throw new HttpError(409, 'This document was changed by someone else. Reload to get the latest version.', {
        current: reload(req, doc.id),
      });
    }
    res.json(reload(req, doc.id));
  });

  router.delete('/:id', (req, res) => {
    const doc = loadAccessible(req);
    if (doc.role !== 'owner') throw forbidden('Only the owner can delete this document');
    q.remove.run(doc.id);
    res.status(204).end();
  });

  router.put('/:id/shares', (req, res) => {
    const doc = loadAccessible(req);
    if (doc.role !== 'owner') throw forbidden('Only the owner can manage sharing');
    const { email, role } = shareSchema.parse(req.body);
    const target = q.userByEmail.get(email);
    if (!target) throw new HttpError(404, `No user found with email ${email}`);
    if (target.id === req.user.id) throw new HttpError(400, 'You already own this document');
    transaction(db, () => q.upsertShare.run(doc.id, target.id, role, Date.now()));
    res.json({ shares: q.shares.all(doc.id) });
  });

  router.delete('/:id/shares/:userId', (req, res) => {
    const doc = loadAccessible(req);
    if (doc.role !== 'owner') throw forbidden('Only the owner can manage sharing');
    q.removeShare.run(doc.id, Number(req.params.userId));
    res.json({ shares: q.shares.all(doc.id) });
  });

  return router;
}
