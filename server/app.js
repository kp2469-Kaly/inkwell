import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { ZodError } from 'zod';
import { authMiddleware, authRouter } from './auth.js';
import { createHub } from './events.js';
import { HttpError } from './errors.js';
import { documentsRouter } from './routes/documents.js';

const CLIENT_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client/dist');

export function createApp(db, { serveClient = true, logErrors = true, limits = {} } = {}) {
  const app = express();
  const hub = createHub();
  app.locals.hub = hub;
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', sameOriginOnly);

  const requireAuth = authMiddleware(db);
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api', authRouter(db, requireAuth, limits));
  app.use('/api/documents', requireAuth, documentsRouter(db, hub, limits));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint not found')));

  if (serveClient && fs.existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST, { maxAge: '1y', immutable: true, index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.set('Cache-Control', 'no-cache').sendFile(path.join(CLIENT_DIST, 'index.html'));
    });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof ZodError) {
      return res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid request', issues: err.issues });
    }
    if (err instanceof multer.MulterError) {
      const tooLarge = err.code === 'LIMIT_FILE_SIZE';
      return res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'File is larger than 2 MB' : err.message });
    }
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.details });

    if (logErrors) console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side' });
  });

  return app;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Defense in depth on top of SameSite cookies: reject cross-origin writes. */
function sameOriginOnly(req, _res, next) {
  const origin = req.get('origin');
  if (SAFE_METHODS.has(req.method) || !origin) return next();
  let host;
  try { host = new URL(origin).host; } catch { host = null; }
  if (host !== req.get('host')) return next(new HttpError(403, 'Cross-origin request blocked'));
  next();
}
