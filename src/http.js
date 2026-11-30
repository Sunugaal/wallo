'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

function readJson(req, limitBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new HttpError(413, 'Requête trop volumineuse'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'JSON invalide'));
      }
    });
    req.on('error', reject);
  });
}

/** Limiteur en mémoire à fenêtre fixe (suffisant pour une instance unique). */
function rateLimiter({ max, windowMs }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (key) => {
    const now = Date.now();
    let e = hits.get(key);
    if (!e || e.reset < now) hits.set(key, (e = { n: 0, reset: now + windowMs }));
    e.n += 1;
    return e.n <= max;
  };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg']);

/**
 * Fichiers statiques avec gzip mis en cache mémoire : sur une connexion 2G/3G,
 * chaque kilo-octet compte.
 */
function staticServer(rootDir) {
  const root = path.resolve(rootDir);
  const cache = new Map();

  return (req, res, pathname) => {
    let rel = decodeURIComponent(pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep)) return false;
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      return false;
    }
    if (!stat.isFile()) return false;

    const ext = path.extname(file);
    const key = `${file}:${stat.mtimeMs}`;
    let entry = cache.get(file);
    if (!entry || entry.key !== key) {
      const raw = fs.readFileSync(file);
      entry = { key, raw, gz: COMPRESSIBLE.has(ext) ? zlib.gzipSync(raw, { level: 9 }) : null, etag: `"${stat.size}-${Math.floor(stat.mtimeMs)}"` };
      cache.set(file, entry);
    }

    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ETag: entry.etag,
      // HTML et service worker toujours revalidés ; le reste brièvement mis en cache.
      'Cache-Control': ext === '.html' || rel.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600',
      Vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === entry.etag) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }
    const useGz = entry.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (useGz) headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : useGz ? entry.gz : entry.raw);
    return true;
  };
}

module.exports = { HttpError, sendJson, readJson, rateLimiter, staticServer };
