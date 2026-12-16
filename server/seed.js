import { randomUUID } from 'node:crypto';
import { hashPassword } from './passwords.js';
import { transaction } from './db.js';

export const DEMO_PASSWORD = 'demo1234';

export const DEMO_USERS = [
  { email: 'alice@ajaia.test', name: 'Alice Chen' },
  { email: 'bob@ajaia.test', name: 'Bob Rivera' },
  { email: 'carol@ajaia.test', name: 'Carol Okafor' },
];

const WELCOME = `
<h1>Welcome to Inkwell</h1>
<p>This document is owned by <strong>Alice</strong> and shared with <strong>Bob</strong> as an editor.</p>
<h2>Try these</h2>
<ul>
  <li><strong>Bold</strong>, <em>italic</em> and <u>underline</u> from the toolbar or with Ctrl/Cmd + B, I, U</li>
  <li>Headings, bulleted and numbered lists</li>
  <li>Import a .txt, .md or .docx file from the documents page</li>
  <li>Open History to preview and restore earlier versions</li>
</ul>
<ol>
  <li>Open the Share dialog to grant Carol access</li>
  <li>Sign in as Carol to see it under "Shared with me"</li>
  <li>Open this doc as Alice and Bob in two browsers to see live presence and updates</li>
</ol>
`.trim();

export function seed(db) {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (count > 0) return;

  transaction(db, () => {
    const insertUser = db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)');
    const ids = DEMO_USERS.map((u) => Number(insertUser.run(u.email, u.name, hashPassword(DEMO_PASSWORD)).lastInsertRowid));

    const now = Date.now();
    const docId = randomUUID();
    db.prepare('INSERT INTO documents (id, owner_id, title, content, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(docId, ids[0], 'Welcome to Inkwell', WELCOME, ids[0], now, now);
    db.prepare('INSERT INTO shares (document_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run(docId, ids[1], 'editor', now);
  });
}
