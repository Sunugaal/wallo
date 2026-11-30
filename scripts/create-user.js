'use strict';
// Usage : npm run user:create -- <identifiant> "<Nom affiché>" [agent|admin]
// Le mot de passe est lu depuis WALLO_PASSWORD, sinon généré et affiché une fois.
const crypto = require('node:crypto');
const path = require('node:path');
const { openDb } = require('../src/db');
const { hashPassword } = require('../src/auth');

const [username, name, role = 'agent'] = process.argv.slice(2);
if (!username || !name || !['agent', 'admin'].includes(role)) {
  console.error('Usage : npm run user:create -- <identifiant> "<Nom affiché>" [agent|admin]');
  process.exit(1);
}
const password = process.env.WALLO_PASSWORD || crypto.randomBytes(9).toString('base64url');
const db = openDb(path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data')));
db.prepare(`INSERT INTO users (username, name, pass_hash, role) VALUES (?, ?, ?, ?)
  ON CONFLICT(username) DO UPDATE SET name = excluded.name, pass_hash = excluded.pass_hash, role = excluded.role`)
  .run(username.toLowerCase(), name, hashPassword(password), role);
console.log(`Compte « ${username.toLowerCase()} » (${role}) prêt.`);
if (!process.env.WALLO_PASSWORD) console.log(`Mot de passe : ${password}   ← à noter, il ne sera plus affiché`);
