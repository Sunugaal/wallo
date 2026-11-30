'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createApp } = require('../src/app');
const { hashPassword } = require('../src/auth');

let server, base, dataDir, db;
// Plus petit JPEG valide (1×1 px).
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallo-test-'));
  const app = createApp({ dataDir });
  db = app.db;
  db.prepare("INSERT INTO users (username, name, pass_hash, role) VALUES ('agent', 'Agent Test', ?, 'agent')").run(hashPassword('secret123'));
  server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const post = (p, body, headers = {}) =>
  fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function login() {
  const res = await post('/api/auth/login', { username: 'agent', password: 'secret123' });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

const valid = { type: 'personne_bloquee', severity: 3, location_text: 'Keur Massar', people: 4 };

test('un citoyen crée un signalement et reçoit un code de suivi', async () => {
  const res = await post('/api/reports', { ...valid, client_id: 'c-1', phone: '77 123 45 67', photo: JPEG });
  assert.equal(res.status, 201);
  const { code } = await res.json();
  assert.match(code, /^W-[A-Z2-9]{6}$/);

  const t = await (await fetch(`${base}/api/reports/track/${code}`)).json();
  assert.equal(t.status, 'nouveau');
  assert.equal(t.phone, undefined, 'le téléphone ne doit jamais être public');
});

test('un renvoi hors-ligne (même client_id) ne crée pas de doublon', async () => {
  const a = await (await post('/api/reports', { ...valid, client_id: 'c-dup' })).json();
  const res = await post('/api/reports', { ...valid, client_id: 'c-dup' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).code, a.code);
});

test('validation : lieu obligatoire, type et gravité contrôlés, photo vérifiée', async () => {
  assert.equal((await post('/api/reports', { type: 'autre', severity: 1 })).status, 400);
  assert.equal((await post('/api/reports', { ...valid, type: 'xxx' })).status, 400);
  assert.equal((await post('/api/reports', { ...valid, severity: 9 })).status, 400);
  assert.equal((await post('/api/reports', { ...valid, photo: 'data:image/jpeg;base64,SGVsbG8=' })).status, 400);
  assert.equal((await post('/api/reports', { type: 'autre', severity: 1, lat: 14.7, lng: -17.4 })).status, 201, 'GPS seul suffit');
});

test("l'API autorités exige une connexion", async () => {
  assert.equal((await fetch(base + '/api/admin/reports')).status, 401);
  assert.equal((await post('/api/auth/login', { username: 'agent', password: 'mauvais' })).status, 401);
});

test('un agent liste, change le statut, et le citoyen voit la note publique', async () => {
  const cookie = await login();
  const { code } = await (await post('/api/reports', { ...valid, client_id: 'c-flow' })).json();

  const list = await (await fetch(base + '/api/admin/reports?status=ouverts', { headers: { cookie } })).json();
  const item = list.find((r) => r.code === code);
  assert.ok(item);
  assert.equal(list[0].severity, 3, 'tri par gravité décroissante');

  // Sans en-tête anti-CSRF : refusé.
  const csrf = await post(`/api/admin/reports/${item.id}/events`, { status: 'en_cours' }, { cookie });
  assert.equal(csrf.status, 403);

  const h = { cookie, 'X-Requested-With': 'wallo' };
  const upd = await post(`/api/admin/reports/${item.id}/events`, { status: 'en_cours', note: 'Pirogue envoyée', is_public: true }, h);
  assert.equal(upd.status, 200);
  await post(`/api/admin/reports/${item.id}/events`, { note: 'note interne' }, h);

  const detail = await (await fetch(`${base}/api/admin/reports/${item.id}`, { headers: { cookie } })).json();
  assert.equal(detail.status, 'en_cours');
  assert.equal(detail.events.length, 3);

  const t = await (await fetch(`${base}/api/reports/track/${code}`)).json();
  assert.equal(t.status, 'en_cours');
  assert.ok(t.timeline.some((e) => e.note === 'Pirogue envoyée'));
  assert.ok(!t.timeline.some((e) => e.note === 'note interne'), 'les notes internes restent privées');

  const stats = await (await fetch(base + '/api/admin/stats', { headers: { cookie } })).json();
  assert.ok(stats.critical_open >= 1);

  const csv = await fetch(base + '/api/admin/export.csv', { headers: { cookie } });
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /code;created_at/);
});

test('les photos ne sont servies qu’aux autorités connectées', async () => {
  const cookie = await login();
  const r = db.prepare('SELECT photo FROM reports WHERE photo IS NOT NULL LIMIT 1').get();
  assert.equal((await fetch(`${base}/api/admin/photos/${r.photo}`)).status, 401);
  const ok = await fetch(`${base}/api/admin/photos/${r.photo}`, { headers: { cookie } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/jpeg');
});

test('les fichiers statiques sont servis compressés et protégés contre la traversée', async () => {
  const res = await fetch(base + '/', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-encoding'), 'gzip');
  assert.equal((await fetch(base + '/admin')).status, 200);
  assert.equal((await fetch(base + '/..%2f..%2fpackage.json')).status, 404);
});
