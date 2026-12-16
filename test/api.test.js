import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/db.js';
import { DEMO_PASSWORD, seed } from '../server/seed.js';
import { TRASH_RETENTION_MS } from '../server/routes/documents.js';

let app;
let db;

beforeEach(() => {
  db = openDatabase(':memory:');
  seed(db);
  app = createApp(db, { serveClient: false, logErrors: false, limits: { loginLimit: 5, importLimit: 3 } });
});

afterEach(() => app.locals.hub.closeAll());

async function login(email) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email, password: DEMO_PASSWORD }).expect(200);
  return agent;
}

const newDoc = async (agent, body = {}) => (await agent.post('/api/documents').send(body).expect(201)).body;

describe('auth', () => {
  it('issues an httpOnly session cookie and ends it on logout', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'alice@ajaia.test', password: DEMO_PASSWORD }).expect(200);
    const cookie = res.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(res.body.token).toBeUndefined();

    const alice = await login('alice@ajaia.test');
    await alice.get('/api/auth/me').expect(200);
    await alice.post('/api/auth/logout').expect(204);
    await alice.get('/api/auth/me').expect(401);
  });

  it('rejects bad credentials and unauthenticated requests', async () => {
    await request(app).post('/api/auth/login').send({ email: 'alice@ajaia.test', password: 'nope' }).expect(401);
    await request(app).post('/api/auth/login').send({ email: 'not-an-email', password: 'x' }).expect(400);
    await request(app).get('/api/documents').expect(401);
  });

  it('rate limits repeated sign-in attempts', async () => {
    for (let i = 0; i < 5; i += 1) {
      await request(app).post('/api/auth/login').send({ email: 'alice@ajaia.test', password: 'wrong' }).expect(401);
    }
    const res = await request(app).post('/api/auth/login').send({ email: 'alice@ajaia.test', password: DEMO_PASSWORD }).expect(429);
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('blocks cross-origin writes', async () => {
    const alice = await login('alice@ajaia.test');
    await alice.post('/api/documents').set('Origin', 'https://evil.example').send({}).expect(403);
  });
});

describe('documents', () => {
  it('creates, renames, edits and reopens a document with formatting intact', async () => {
    const alice = await login('alice@ajaia.test');
    const created = await newDoc(alice);
    expect(created).toMatchObject({ title: 'Untitled document', role: 'owner', version: 1 });

    const html = '<h2>Plan</h2><p><strong>Bold</strong> <em>it</em> <u>u</u></p><ol><li><p>one</p></li></ol>';
    const updated = await alice.patch(`/api/documents/${created.id}`).send({ title: 'Q3 plan', content: html, version: 1 }).expect(200);
    expect(updated.body).toMatchObject({ version: 2, updatedBy: 'Alice Chen' });

    const reopened = await alice.get(`/api/documents/${created.id}`).expect(200);
    expect(reopened.body.title).toBe('Q3 plan');
    expect(reopened.body.content).toBe(html);
  });

  it('strips unsafe markup before persisting', async () => {
    const alice = await login('alice@ajaia.test');
    const doc = await newDoc(alice, { title: 'x', content: '<p onclick="steal()">hi</p><script>alert(1)</script><a href="javascript:x">l</a>' });
    expect(doc.content).not.toMatch(/script|onclick|javascript/);
    expect(doc.content).toContain('<p>hi</p>');
  });

  it('rejects stale writes with 409 and returns the current version', async () => {
    const alice = await login('alice@ajaia.test');
    const doc = await newDoc(alice);
    await alice.patch(`/api/documents/${doc.id}`).send({ content: '<p>a</p>', version: 1 }).expect(200);
    const stale = await alice.patch(`/api/documents/${doc.id}`).send({ content: '<p>b</p>', version: 1 }).expect(409);
    expect(stale.body.current).toMatchObject({ version: 2, content: '<p>a</p>' });
  });

  it('validates input', async () => {
    const alice = await login('alice@ajaia.test');
    const doc = await newDoc(alice);
    await alice.patch(`/api/documents/${doc.id}`).send({ title: '   ', version: 1 }).expect(400);
    await alice.patch(`/api/documents/${doc.id}`).send({ version: 1 }).expect(400);
    await alice.get('/api/documents/not-a-uuid').expect(404);
    await alice.post('/api/documents').set('Content-Type', 'application/json').send('{bad').expect(400);
  });
});

describe('trash', () => {
  it('moves deleted documents to the owner\'s trash and restores access on restore', async () => {
    const alice = await login('alice@ajaia.test');
    const bob = await login('bob@ajaia.test');
    const doc = await newDoc(alice, { title: 'Budget' });
    const url = `/api/documents/${doc.id}`;
    await alice.put(`${url}/shares`).send({ email: 'bob@ajaia.test', role: 'editor' }).expect(200);

    await alice.delete(url).expect(204);
    await alice.get(url).expect(404);
    await bob.get(url).expect(404);
    expect((await bob.get('/api/documents')).body.shared.map((d) => d.id)).not.toContain(doc.id);
    expect((await alice.get('/api/documents')).body.owned.map((d) => d.id)).not.toContain(doc.id);

    const { body: trash } = await alice.get('/api/documents/trash').expect(200);
    expect(trash.retentionDays).toBe(30);
    expect(trash.documents).toEqual([expect.objectContaining({ id: doc.id, title: 'Budget', share_count: 1 })]);
    expect((await bob.get('/api/documents/trash')).body.documents).toHaveLength(0);

    await bob.post(`${url}/restore`).expect(404);
    await alice.post(`${url}/restore`).expect(200);
    const back = await bob.get(url).expect(200);
    expect(back.body.role).toBe('editor');
  });

  it('only deletes permanently from the trash, and only for the owner', async () => {
    const alice = await login('alice@ajaia.test');
    const bob = await login('bob@ajaia.test');
    const doc = await newDoc(alice);
    const url = `/api/documents/${doc.id}`;

    await alice.delete(`${url}/permanent`).expect(404);
    await alice.delete(url).expect(204);
    await bob.delete(`${url}/permanent`).expect(404);
    await alice.delete(`${url}/permanent`).expect(204);
    expect((await alice.get('/api/documents/trash')).body.documents).toHaveLength(0);
    await alice.post(`${url}/restore`).expect(404);
  });

  it('purges items older than the retention window', async () => {
    const alice = await login('alice@ajaia.test');
    const doc = await newDoc(alice);
    await alice.delete(`/api/documents/${doc.id}`).expect(204);
    db.prepare('UPDATE documents SET deleted_at = ? WHERE id = ?').run(Date.now() - TRASH_RETENTION_MS - 1, doc.id);

    createApp(db, { serveClient: false, logErrors: false }).locals.hub.closeAll();
    expect(db.prepare('SELECT COUNT(*) AS n FROM documents WHERE id = ?').get(doc.id).n).toBe(0);
  });
});

describe('version history', () => {
  it('snapshots earlier states and restores them as a new version', async () => {
    const alice = await login('alice@ajaia.test');
    const doc = await newDoc(alice, { title: 'Spec', content: '<p>first draft</p>' });
    const url = `/api/documents/${doc.id}`;

    await alice.patch(url).send({ content: '<p>second draft</p>', version: 1 }).expect(200);
    // A save within the snapshot interval does not create another snapshot.
    await alice.patch(url).send({ content: '<p>third draft</p>', version: 2 }).expect(200);

    const { body: list } = await alice.get(`${url}/versions`).expect(200);
    expect(list.versions).toHaveLength(1);
    expect(list.versions[0]).toMatchObject({ version: 1, title: 'Spec', author_name: 'Alice Chen' });

    const snap = list.versions[0];
    await alice.post(`${url}/versions/${snap.id}/restore`).send({ version: 1 }).expect(409);
    const restored = await alice.post(`${url}/versions/${snap.id}/restore`).send({ version: 3 }).expect(200);
    expect(restored.body).toMatchObject({ version: 4, content: '<p>first draft</p>' });

    // The pre-restore state is kept so a restore can itself be undone.
    const after = await alice.get(`${url}/versions`).expect(200);
    expect(after.body.versions).toHaveLength(2);
    const undo = await alice.get(`${url}/versions/${after.body.versions[0].id}`).expect(200);
    expect(undo.body.content).toBe('<p>third draft</p>');
  });

  it('lets viewers read history but not restore it', async () => {
    const alice = await login('alice@ajaia.test');
    const carol = await login('carol@ajaia.test');
    const doc = await newDoc(alice, { content: '<p>v1</p>' });
    const url = `/api/documents/${doc.id}`;
    await alice.patch(url).send({ content: '<p>v2</p>', version: 1 }).expect(200);
    await alice.put(`${url}/shares`).send({ email: 'carol@ajaia.test', role: 'viewer' }).expect(200);

    const { body } = await carol.get(`${url}/versions`).expect(200);
    await carol.post(`${url}/versions/${body.versions[0].id}/restore`).send({ version: 2 }).expect(403);
    await carol.get(`${url}/versions/999999`).expect(404);
  });
});

describe('sharing', () => {
  it('enforces owner, editor and viewer permissions', async () => {
    const alice = await login('alice@ajaia.test');
    const bob = await login('bob@ajaia.test');
    const carol = await login('carol@ajaia.test');
    const doc = await newDoc(alice, { title: 'Roadmap' });
    const url = `/api/documents/${doc.id}`;

    await carol.get(url).expect(404);

    const granted = await alice.put(`${url}/shares`).send({ email: 'carol@ajaia.test', role: 'viewer' }).expect(200);
    const carolId = granted.body.shares.find((s) => s.email === 'carol@ajaia.test').user_id;
    await alice.put(`${url}/shares`).send({ email: 'bob@ajaia.test', role: 'editor' }).expect(200);

    const carolList = await carol.get('/api/documents').expect(200);
    expect(carolList.body.shared.map((d) => d.title)).toContain('Roadmap');
    expect(carolList.body.owned).toHaveLength(0);

    const asViewer = await carol.get(url).expect(200);
    expect(asViewer.body.role).toBe('viewer');
    expect(asViewer.body.shares).toBeUndefined();
    await carol.patch(url).send({ content: '<p>x</p>', version: 1 }).expect(403);

    await bob.patch(url).send({ content: '<p>edited by bob</p>', version: 1 }).expect(200);
    await bob.put(`${url}/shares`).send({ email: 'carol@ajaia.test', role: 'editor' }).expect(403);
    await bob.delete(url).expect(403);

    await alice.put(`${url}/shares`).send({ email: 'alice@ajaia.test' }).expect(400);
    await alice.put(`${url}/shares`).send({ email: 'nobody@ajaia.test' }).expect(404);

    await alice.delete(`${url}/shares/${carolId}`).expect(200);
    await carol.get(url).expect(404);
  });
});

describe('live events', () => {
  it('streams presence and update notifications to collaborators', async () => {
    const alice = await login('alice@ajaia.test');
    const bob = await login('bob@ajaia.test');
    const doc = await newDoc(alice);
    await alice.put(`/api/documents/${doc.id}/shares`).send({ email: 'bob@ajaia.test', role: 'editor' }).expect(200);

    const server = app.listen(0);
    const { port } = server.address();
    const cookie = bob.jar.getCookies({ path: '/', domain: '127.0.0.1', secure: false, script: false })
      .map((c) => c.toValueString()).join('; ');

    const received = await new Promise((resolve, reject) => {
      const events = [];
      const req = http.get({ port, path: `/api/documents/${doc.id}/events`, headers: { cookie } }, (res) => {
        expect(res.headers['content-type']).toBe('text/event-stream');
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          for (const m of chunk.matchAll(/event: (\w+)\ndata: (.*)\n/g)) events.push({ type: m[1], data: JSON.parse(m[2]) });
          if (events.some((e) => e.type === 'presence') && !events.sent) {
            events.sent = true;
            alice.patch(`/api/documents/${doc.id}`).send({ content: '<p>hello</p>', version: 1 }).catch(reject);
          }
          if (events.some((e) => e.type === 'update')) { req.destroy(); resolve(events); }
        });
      });
      req.on('error', (e) => (e.code === 'ECONNRESET' ? null : reject(e)));
    });
    server.close();

    expect(received.find((e) => e.type === 'presence').data.users).toEqual([{ id: expect.any(Number), name: 'Bob Rivera' }]);
    expect(received.find((e) => e.type === 'update').data).toMatchObject({ version: 2, by: { name: 'Alice Chen' } });
  });
});

describe('file import', () => {
  it('turns a markdown file into a formatted document', async () => {
    const alice = await login('alice@ajaia.test');
    const res = await alice.post('/api/documents/import')
      .attach('file', Buffer.from('# Notes\n\n- **one**\n- two\n'), 'meeting_notes.md')
      .expect(201);
    expect(res.body.title).toBe('meeting notes');
    expect(res.body.content).toContain('<h1>Notes</h1>');
    expect(res.body.content).toContain('<strong>one</strong>');
  });

  it('escapes plain text and rejects unsupported or broken files', async () => {
    const alice = await login('alice@ajaia.test');
    const txt = await alice.post('/api/documents/import').attach('file', Buffer.from('a <b> c\nline 2\n\npara 2'), 'raw.txt').expect(201);
    expect(txt.body.content).toBe('<p>a &lt;b&gt; c<br />line 2</p><p>para 2</p>');

    await alice.post('/api/documents/import').attach('file', Buffer.from('x'), 'image.png').expect(415);
    await alice.post('/api/documents/import').attach('file', Buffer.from('not a zip'), 'bad.docx').expect(422);
    await alice.post('/api/documents/import').expect(429);
  });
});
