import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/db.js';
import { DEMO_PASSWORD, seed } from '../server/seed.js';

let app;

beforeEach(() => {
  const db = openDatabase(':memory:');
  seed(db);
  app = createApp(db, { serveClient: false, logErrors: false });
});

async function login(email) {
  const res = await request(app).post('/api/auth/login').send({ email, password: DEMO_PASSWORD }).expect(200);
  return (req) => req.set('Authorization', `Bearer ${res.body.token}`);
}

describe('auth', () => {
  it('rejects bad credentials and unauthenticated requests', async () => {
    await request(app).post('/api/auth/login').send({ email: 'alice@ajaia.test', password: 'nope' }).expect(401);
    await request(app).post('/api/auth/login').send({ email: 'not-an-email', password: 'x' }).expect(400);
    await request(app).get('/api/documents').expect(401);
  });
});

describe('documents', () => {
  it('creates, renames, edits and reopens a document with formatting intact', async () => {
    const alice = await login('alice@ajaia.test');
    const created = await alice(request(app).post('/api/documents')).send({}).expect(201);
    expect(created.body).toMatchObject({ title: 'Untitled document', role: 'owner', version: 1 });

    const html = '<h2>Plan</h2><p><strong>Bold</strong> <em>it</em> <u>u</u></p><ol><li><p>one</p></li></ol>';
    const updated = await alice(request(app).patch(`/api/documents/${created.body.id}`))
      .send({ title: 'Q3 plan', content: html, version: 1 })
      .expect(200);
    expect(updated.body.version).toBe(2);

    const reopened = await alice(request(app).get(`/api/documents/${created.body.id}`)).expect(200);
    expect(reopened.body.title).toBe('Q3 plan');
    expect(reopened.body.content).toBe(html);
  });

  it('strips unsafe markup before persisting', async () => {
    const alice = await login('alice@ajaia.test');
    const res = await alice(request(app).post('/api/documents'))
      .send({ title: 'x', content: '<p onclick="steal()">hi</p><script>alert(1)</script><a href="javascript:x">l</a>' })
      .expect(201);
    expect(res.body.content).not.toMatch(/script|onclick|javascript/);
    expect(res.body.content).toContain('<p>hi</p>');
  });

  it('rejects stale writes with 409 and returns the current version', async () => {
    const alice = await login('alice@ajaia.test');
    const { body: doc } = await alice(request(app).post('/api/documents')).send({}).expect(201);
    await alice(request(app).patch(`/api/documents/${doc.id}`)).send({ content: '<p>a</p>', version: 1 }).expect(200);
    const stale = await alice(request(app).patch(`/api/documents/${doc.id}`)).send({ content: '<p>b</p>', version: 1 }).expect(409);
    expect(stale.body.current).toMatchObject({ version: 2, content: '<p>a</p>' });
  });

  it('validates input', async () => {
    const alice = await login('alice@ajaia.test');
    const { body: doc } = await alice(request(app).post('/api/documents')).send({}).expect(201);
    await alice(request(app).patch(`/api/documents/${doc.id}`)).send({ title: '   ', version: 1 }).expect(400);
    await alice(request(app).patch(`/api/documents/${doc.id}`)).send({ version: 1 }).expect(400);
    await alice(request(app).get('/api/documents/not-a-uuid')).expect(404);
  });
});

describe('sharing', () => {
  it('enforces owner, editor and viewer permissions', async () => {
    const alice = await login('alice@ajaia.test');
    const bob = await login('bob@ajaia.test');
    const carol = await login('carol@ajaia.test');
    const { body: doc } = await alice(request(app).post('/api/documents')).send({ title: 'Roadmap' }).expect(201);
    const url = `/api/documents/${doc.id}`;

    // Not shared yet: invisible to others.
    await carol(request(app).get(url)).expect(404);

    const granted = await alice(request(app).put(`${url}/shares`)).send({ email: 'carol@ajaia.test', role: 'viewer' }).expect(200);
    const carolId = granted.body.shares.find((s) => s.email === 'carol@ajaia.test').user_id;
    await alice(request(app).put(`${url}/shares`)).send({ email: 'bob@ajaia.test', role: 'editor' }).expect(200);

    const carolList = await carol(request(app).get('/api/documents')).expect(200);
    expect(carolList.body.shared.map((d) => d.title)).toContain('Roadmap');
    expect(carolList.body.owned).toHaveLength(0);

    const asViewer = await carol(request(app).get(url)).expect(200);
    expect(asViewer.body.role).toBe('viewer');
    expect(asViewer.body.shares).toBeUndefined();
    await carol(request(app).patch(url)).send({ content: '<p>x</p>', version: 1 }).expect(403);

    await bob(request(app).patch(url)).send({ content: '<p>edited by bob</p>', version: 1 }).expect(200);
    await bob(request(app).put(`${url}/shares`)).send({ email: 'carol@ajaia.test', role: 'editor' }).expect(403);
    await bob(request(app).delete(url)).expect(403);

    await alice(request(app).put(`${url}/shares`)).send({ email: 'alice@ajaia.test' }).expect(400);
    await alice(request(app).put(`${url}/shares`)).send({ email: 'nobody@ajaia.test' }).expect(404);

    await alice(request(app).delete(`${url}/shares/${carolId}`)).expect(200);
    await carol(request(app).get(url)).expect(404);
  });
});

describe('file import', () => {
  it('turns a markdown file into a formatted document', async () => {
    const alice = await login('alice@ajaia.test');
    const res = await alice(request(app).post('/api/documents/import'))
      .attach('file', Buffer.from('# Notes\n\n- **one**\n- two\n'), 'meeting_notes.md')
      .expect(201);
    expect(res.body.title).toBe('meeting notes');
    expect(res.body.content).toContain('<h1>Notes</h1>');
    expect(res.body.content).toContain('<strong>one</strong>');
  });

  it('escapes plain text and rejects unsupported or broken files', async () => {
    const alice = await login('alice@ajaia.test');
    const txt = await alice(request(app).post('/api/documents/import'))
      .attach('file', Buffer.from('a <b> c\nline 2\n\npara 2'), 'raw.txt')
      .expect(201);
    expect(txt.body.content).toBe('<p>a &lt;b&gt; c<br />line 2</p><p>para 2</p>');

    await alice(request(app).post('/api/documents/import')).attach('file', Buffer.from('x'), 'image.png').expect(415);
    await alice(request(app).post('/api/documents/import')).attach('file', Buffer.from('not a zip'), 'bad.docx').expect(422);
    await alice(request(app).post('/api/documents/import')).expect(400);
  });
});
