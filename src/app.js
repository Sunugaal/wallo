'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../public/shared/constants');
const { openDb, tx } = require('./db');
const { HttpError, sendJson, readJson, rateLimiter, staticServer } = require('./http');
const auth = require('./auth');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O, 1/I : lisible au téléphone

function newCode() {
  const bytes = crypto.randomBytes(6);
  let s = '';
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `W-${s}`;
}

const now = () => new Date().toISOString();
const str = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

/** Valide et normalise un signalement citoyen. Lève HttpError(400) si invalide. */
function validateReport(body) {
  const L = C.LIMITS;
  const r = {
    client_id: str(body.client_id, 64),
    type: String(body.type || ''),
    severity: Number(body.severity),
    people: num(body.people),
    description: str(body.description, L.description),
    lat: num(body.lat),
    lng: num(body.lng),
    accuracy: num(body.accuracy),
    location_text: str(body.location_text, L.location_text),
    phone: str(body.phone, L.phone),
  };
  if (!C.isType(r.type)) throw new HttpError(400, 'Type de signalement invalide');
  if (!C.isSeverity(r.severity)) throw new HttpError(400, 'Gravité invalide');
  if (r.people != null) r.people = Math.max(0, Math.min(L.people, Math.round(r.people)));
  const hasGps = r.lat != null && r.lng != null && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180;
  if (!hasGps) r.lat = r.lng = r.accuracy = null;
  if (!hasGps && !r.location_text) throw new HttpError(400, 'Indiquez votre position GPS ou un lieu / repère');
  if (r.phone && !/^[+0-9 ()-]{6,20}$/.test(r.phone)) throw new HttpError(400, 'Numéro de téléphone invalide');
  return r;
}

/** Décode une photo en data URL et vérifie qu'il s'agit bien d'une image. */
function decodePhoto(dataUrl) {
  if (!dataUrl) return null;
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) throw new HttpError(400, 'Photo invalide');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > C.LIMITS.photoBytes) throw new HttpError(413, 'Photo trop lourde');
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const isPng = buf.subarray(0, 4).toString('hex') === '89504e47';
  const isWebp = buf.subarray(8, 12).toString() === 'WEBP';
  if (!isJpeg && !isPng && !isWebp) throw new HttpError(400, 'Photo invalide');
  return { buf, ext: isJpeg ? 'jpg' : isPng ? 'png' : 'webp' };
}

function createApp({ dataDir, trustProxy = false }) {
  const db = openDb(dataDir);
  const uploadsDir = path.join(dataDir, 'uploads');
  const sessions = auth.createSessions(auth.loadSecret(dataDir));
  const serveStatic = staticServer(PUBLIC_DIR);
  const reportLimit = rateLimiter({ max: 10, windowMs: 10 * 60 * 1000 });
  const loginLimit = rateLimiter({ max: 10, windowMs: 15 * 60 * 1000 });

  const q = {
    insertReport: db.prepare(`INSERT INTO reports
      (code, client_id, type, severity, people, description, lat, lng, accuracy, location_text, phone, photo, source)
      VALUES (:code, :client_id, :type, :severity, :people, :description, :lat, :lng, :accuracy, :location_text, :phone, :photo, :source)`),
    insertEvent: db.prepare(`INSERT INTO events (report_id, user_id, kind, status, note, is_public)
      VALUES (?, ?, ?, ?, ?, ?)`),
    byClientId: db.prepare('SELECT code FROM reports WHERE client_id = ?'),
    byCode: db.prepare('SELECT id, code, status, type, created_at, updated_at FROM reports WHERE code = ?'),
    byId: db.prepare('SELECT * FROM reports WHERE id = ?'),
    publicEvents: db.prepare(`SELECT status, note, created_at FROM events
      WHERE report_id = ? AND (kind = 'status' OR is_public = 1) ORDER BY created_at, id`),
    allEvents: db.prepare(`SELECT e.*, u.name AS user_name FROM events e LEFT JOIN users u ON u.id = e.user_id
      WHERE report_id = ? ORDER BY e.created_at, e.id`),
    setStatus: db.prepare('UPDATE reports SET status = ?, updated_at = ? WHERE id = ?'),
    touch: db.prepare('UPDATE reports SET updated_at = ? WHERE id = ?'),
    userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
    userById: db.prepare('SELECT id, username, name, role FROM users WHERE id = ?'),
    stats: db.prepare(`SELECT status, severity, COUNT(*) AS n, SUM(COALESCE(people,0)) AS people
      FROM reports GROUP BY status, severity`),
  };

  const clientIp = (req) =>
    (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '?';

  function currentUser(req) {
    const uid = sessions.read(auth.parseCookies(req.headers.cookie)[auth.COOKIE]);
    return uid ? q.userById.get(uid) || null : null;
  }

  function requireUser(req) {
    const user = currentUser(req);
    if (!user) throw new HttpError(401, 'Connexion requise');
    // Défense CSRF en plus de SameSite=Strict : un formulaire tiers ne peut pas poser cet en-tête.
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'wallo') throw new HttpError(403, 'Requête refusée');
    return user;
  }

  // ---------- Handlers citoyens ----------

  async function createReport(req, res) {
    if (!reportLimit(clientIp(req))) throw new HttpError(429, 'Trop de signalements. Réessayez dans quelques minutes ou appelez le 18.');
    const body = await readJson(req, 1024 * 1024);
    const r = validateReport(body);

    // Un renvoi hors-ligne du même signalement ne crée pas de doublon.
    if (r.client_id) {
      const existing = q.byClientId.get(r.client_id);
      if (existing) return sendJson(res, 200, { code: existing.code, duplicate: true });
    }

    const photo = decodePhoto(body.photo);
    let photoName = null;
    if (photo) {
      photoName = `${crypto.randomUUID()}.${photo.ext}`;
      fs.writeFileSync(path.join(uploadsDir, photoName), photo.buf);
    }

    const code = tx(db, () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const c = newCode();
        try {
          const info = q.insertReport.run({ ...r, code: c, photo: photoName, source: 'web' });
          q.insertEvent.run(info.lastInsertRowid, null, 'created', 'nouveau', null, 0);
          return c;
        } catch (e) {
          if (!/UNIQUE constraint failed: reports.code/.test(e.message)) throw e;
        }
      }
      throw new Error('Impossible de générer un code unique');
    });
    sendJson(res, 201, { code });
  }

  function trackReport(req, res, code) {
    const r = q.byCode.get(String(code).toUpperCase());
    if (!r) throw new HttpError(404, 'Code introuvable');
    sendJson(res, 200, {
      code: r.code,
      type: r.type,
      status: r.status,
      created_at: r.created_at,
      updated_at: r.updated_at,
      timeline: q.publicEvents.all(r.id),
    });
  }

  // ---------- Handlers autorités ----------

  async function login(req, res) {
    if (!loginLimit(clientIp(req))) throw new HttpError(429, 'Trop de tentatives. Réessayez plus tard.');
    const { username, password } = await readJson(req, 4096);
    const u = q.userByName.get(String(username || '').trim().toLowerCase());
    if (!u || !auth.verifyPassword(String(password || ''), u.pass_hash)) throw new HttpError(401, 'Identifiants incorrects');
    sendJson(res, 200, { id: u.id, username: u.username, name: u.name, role: u.role }, {
      'Set-Cookie': auth.sessionCookie(sessions.issue(u.id), { secure: trustProxy }),
    });
  }

  function listReports(req, res, url) {
    const p = url.searchParams;
    const where = [];
    const args = {};
    if (p.get('status') === 'ouverts') where.push(`status IN ('nouveau','pris_en_charge','en_cours')`);
    else if (C.isStatus(p.get('status'))) (where.push('status = :status'), (args.status = p.get('status')));
    if (C.isType(p.get('type'))) (where.push('type = :type'), (args.type = p.get('type')));
    if (C.isSeverity(Number(p.get('severity')))) (where.push('severity = :severity'), (args.severity = Number(p.get('severity'))));
    if (p.get('q')) {
      where.push('(code LIKE :q OR location_text LIKE :q OR description LIKE :q OR phone LIKE :q)');
      args.q = `%${p.get('q').slice(0, 100)}%`;
    }
    const sql = `SELECT id, code, type, severity, people, lat, lng, accuracy, location_text, status, photo IS NOT NULL AS has_photo,
        substr(description, 1, 140) AS excerpt, created_at, updated_at
      FROM reports ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY CASE WHEN status IN ('resolu','rejete') THEN 1 ELSE 0 END, severity DESC, created_at ASC
      LIMIT 500`;
    sendJson(res, 200, db.prepare(sql).all(args));
  }

  function getReport(req, res, id) {
    const r = q.byId.get(id);
    if (!r) throw new HttpError(404, 'Signalement introuvable');
    sendJson(res, 200, { ...r, events: q.allEvents.all(id) });
  }

  async function addEvent(req, res, id, user) {
    const r = q.byId.get(id);
    if (!r) throw new HttpError(404, 'Signalement introuvable');
    const body = await readJson(req, 16 * 1024);
    const note = str(body.note, 1000);
    const isPublic = body.is_public ? 1 : 0;
    const status = body.status == null ? null : String(body.status);
    if (status != null && !C.isStatus(status)) throw new HttpError(400, 'Statut invalide');
    if (status == null && !note) throw new HttpError(400, 'Note vide');

    tx(db, () => {
      const t = now();
      if (status && status !== r.status) {
        q.setStatus.run(status, t, id);
        q.insertEvent.run(id, user.id, 'status', status, note, isPublic);
      } else {
        q.touch.run(t, id);
        q.insertEvent.run(id, user.id, 'note', null, note, isPublic);
      }
    });
    getReport(req, res, id);
  }

  function stats(req, res) {
    const rows = q.stats.all();
    const open = new Set(['nouveau', 'pris_en_charge', 'en_cours']);
    const out = { total: 0, open: 0, critical_open: 0, people_open: 0, by_status: {}, by_severity: {} };
    for (const r of rows) {
      out.total += r.n;
      out.by_status[r.status] = (out.by_status[r.status] || 0) + r.n;
      if (open.has(r.status)) {
        out.open += r.n;
        out.people_open += r.people;
        out.by_severity[r.severity] = (out.by_severity[r.severity] || 0) + r.n;
        if (r.severity === 3) out.critical_open += r.n;
      }
    }
    sendJson(res, 200, out);
  }

  function exportCsv(req, res) {
    const rows = db.prepare('SELECT id, code, created_at, updated_at, status, type, severity, people, lat, lng, location_text, phone, description FROM reports ORDER BY created_at').all();
    const cols = Object.keys(rows[0] || { id: 0 });
    const esc = (v) => {
      let s = v == null ? '' : String(v);
      if (/^[=+\-@]/.test(s)) s = "'" + s; // neutralise l'injection de formules Excel
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = '﻿' + [cols.join(';'), ...rows.map((r) => cols.map((c) => esc(r[c])).join(';'))].join('\n');
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="wallo-${now().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store',
    });
    res.end(csv);
  }

  function servePhoto(req, res, name) {
    if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(name)) throw new HttpError(404, 'Introuvable');
    const file = path.join(uploadsDir, name);
    if (!fs.existsSync(file)) throw new HttpError(404, 'Introuvable');
    const type = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[name.split('.').pop()];
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' });
    fs.createReadStream(file).pipe(res);
  }

  // ---------- Routage ----------

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const m = req.method;
    let match;

    if (p === '/api/health') return sendJson(res, 200, { ok: true });
    if (p === '/api/reports' && m === 'POST') return createReport(req, res);
    if ((match = /^\/api\/reports\/track\/([A-Za-z0-9-]{3,20})$/.exec(p)) && m === 'GET') return trackReport(req, res, match[1]);

    if (p === '/api/auth/login' && m === 'POST') return login(req, res);
    if (p === '/api/auth/logout' && m === 'POST')
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.sessionCookie(null, { secure: trustProxy }) });
    if (p === '/api/auth/me' && m === 'GET') {
      const u = currentUser(req);
      return u ? sendJson(res, 200, u) : sendJson(res, 401, { error: 'Non connecté' });
    }

    if (p.startsWith('/api/admin/')) {
      const user = requireUser(req);
      if (p === '/api/admin/reports' && m === 'GET') return listReports(req, res, url);
      if (p === '/api/admin/stats' && m === 'GET') return stats(req, res);
      if (p === '/api/admin/export.csv' && m === 'GET') return exportCsv(req, res);
      if ((match = /^\/api\/admin\/reports\/(\d+)$/.exec(p)) && m === 'GET') return getReport(req, res, Number(match[1]));
      if ((match = /^\/api\/admin\/reports\/(\d+)\/events$/.exec(p)) && m === 'POST') return addEvent(req, res, Number(match[1]), user);
      if ((match = /^\/api\/admin\/photos\/([^/]+)$/.exec(p)) && m === 'GET') return servePhoto(req, res, match[1]);
    }

    if (p.startsWith('/api/')) throw new HttpError(404, 'Route inconnue');
    if ((m === 'GET' || m === 'HEAD') && serveStatic(req, res, p === '/admin' ? '/admin/' : p)) return;
    throw new HttpError(404, 'Page introuvable');
  }

  async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      await route(req, res);
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Erreur serveur' : e.message });
      else res.end();
    }
  }

  return { handler, db };
}

module.exports = { createApp, validateReport };
