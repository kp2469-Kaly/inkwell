import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from './errors.js';
import { verifyPassword } from './passwords.js';
import { rateLimit } from './rateLimit.js';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_COOKIE = 'inkwell_sid';

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
});

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

const publicUser = ({ id, email, name }) => ({ id, email, name });

function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function authMiddleware(db) {
  const findSession = db.prepare(`
    SELECT u.id, u.email, u.name FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ?
  `);

  return (req, _res, next) => {
    const token = readCookie(req, SESSION_COOKIE);
    const user = token && findSession.get(token, Date.now());
    if (!user) return next(new HttpError(401, 'Please sign in'));
    req.user = user;
    req.token = token;
    next();
  };
}

export function authRouter(db, requireAuth, { loginLimit = 10 } = {}) {
  const router = Router();
  const findUser = db.prepare('SELECT * FROM users WHERE email = ?');
  const createSession = db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)');
  const purgeExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token = ?');
  const listUsers = db.prepare('SELECT id, email, name FROM users ORDER BY name');

  const loginLimiter = rateLimit({
    windowMs: 60_000,
    max: loginLimit,
    key: (req) => req.ip,
    message: 'Too many sign-in attempts. Wait a minute and try again.',
  });

  router.post('/auth/login', loginLimiter, (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = findUser.get(email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw new HttpError(401, 'Incorrect email or password');
    }
    const now = Date.now();
    purgeExpired.run(now);
    const token = randomBytes(32).toString('hex');
    createSession.run(token, user.id, now + SESSION_TTL_MS);
    res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge: SESSION_TTL_MS });
    res.json({ user: publicUser(user) });
  });

  router.post('/auth/logout', requireAuth, (req, res) => {
    deleteSession.run(req.token);
    res.clearCookie(SESSION_COOKIE, cookieOptions());
    res.status(204).end();
  });

  router.get('/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));

  router.get('/users', requireAuth, (_req, res) => res.json({ users: listUsers.all() }));

  return router;
}
