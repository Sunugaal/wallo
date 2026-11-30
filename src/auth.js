'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // une garde de 12 h
const COOKIE = 'wallo_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [algo, saltHex, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 32);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

function loadSecret(dataDir) {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(dataDir, 'session.secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

function createSessions(secret) {
  const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64url');

  return {
    issue(userId) {
      const payload = `${userId}.${Date.now() + SESSION_TTL_MS}`;
      return `${payload}.${sign(payload)}`;
    },
    /** Retourne l'id utilisateur ou null. */
    read(token) {
      if (!token) return null;
      const i = token.lastIndexOf('.');
      if (i < 0) return null;
      const payload = token.slice(0, i);
      const sig = Buffer.from(token.slice(i + 1));
      const expected = Buffer.from(sign(payload));
      if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return null;
      const [uid, exp] = payload.split('.').map(Number);
      if (!uid || !exp || exp < Date.now()) return null;
      return uid;
    },
  };
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sessionCookie(token, { secure }) {
  const maxAge = token ? Math.floor(SESSION_TTL_MS / 1000) : 0;
  return `${COOKIE}=${token || ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

module.exports = { hashPassword, verifyPassword, loadSecret, createSessions, parseCookies, sessionCookie, COOKIE };
