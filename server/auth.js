import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from './errors.js';
import { verifyPassword } from './passwords.js';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

const publicUser = ({ id, email, name }) => ({ id, email, name });

export function authMiddleware(db) {
  const findSession = db.prepare(`
    SELECT u.id, u.email, u.name FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ?
  `);

  return (req, _res, next) => {
    const match = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '');
    const user = match && findSession.get(match[1], Date.now());
    if (!user) return next(new HttpError(401, 'Please sign in'));
    req.user = user;
    req.token = match[1];
    next();
  };
}

export function authRouter(db, requireAuth) {
  const router = Router();
  const findUser = db.prepare('SELECT * FROM users WHERE email = ?');
  const createSession = db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)');
  const purgeExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token = ?');
  const listUsers = db.prepare('SELECT id, email, name FROM users ORDER BY name');

  router.post('/auth/login', (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = findUser.get(email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw new HttpError(401, 'Incorrect email or password');
    }
    purgeExpired.run(Date.now());
    const token = randomBytes(32).toString('hex');
    createSession.run(token, user.id, Date.now() + SESSION_TTL_MS);
    res.json({ token, user: publicUser(user) });
  });

  router.post('/auth/logout', requireAuth, (req, res) => {
    deleteSession.run(req.token);
    res.status(204).end();
  });

  router.get('/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));

  router.get('/users', requireAuth, (_req, res) => res.json({ users: listUsers.all() }));

  return router;
}
