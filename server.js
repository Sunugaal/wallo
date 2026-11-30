'use strict';
const http = require('node:http');
const path = require('node:path');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

const { handler, db } = createApp({ dataDir: DATA_DIR, trustProxy: TRUST_PROXY });
const server = http.createServer(handler);

server.listen(PORT, () => {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  console.log(`Wallo démarré sur http://localhost:${PORT}  (données : ${DATA_DIR})`);
  console.log(`  Citoyens  → http://localhost:${PORT}/`);
  console.log(`  Autorités → http://localhost:${PORT}/admin/`);
  if (!users) console.log('  ⚠ Aucun compte autorité. Créez-en un : npm run user:create -- <identifiant> "<Nom>" admin');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    db.close();
    process.exit(0);
  });
}
