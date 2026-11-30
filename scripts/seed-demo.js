'use strict';
// Insère des signalements fictifs (région de Dakar) pour tester le tableau de bord.
const path = require('node:path');
const { createApp } = require('../src/app');

const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const { db } = createApp({ dataDir });
const samples = [
  ['personne_bloquee', 3, 4, 'Famille sur le toit, eau à 1m50', 14.7645, -17.3660, 'Keur Massar, près du marché'],
  ['evacuation', 3, 12, 'Personnes âgées à évacuer', 14.7810, -17.3150, 'Thiaroye, derrière la mosquée'],
  ['maison_inondee', 2, 6, "L'eau rentre dans les chambres", 14.7550, -17.3900, 'Pikine Icotaf'],
  ['route_coupee', 2, null, 'Route impraticable pour les voitures', 14.7400, -17.4300, 'Rond-point Liberté 6'],
  ['canal_bouche', 1, null, 'Canal plein de déchets, déborde', 14.7700, -17.4000, 'Guédiawaye, canal de Wakhinane'],
  ['maison_inondee', 1, 3, 'Cour inondée', null, null, 'Yeumbeul Nord, école Sam Sam'],
];
const ins = db.prepare(`INSERT INTO reports (code, type, severity, people, description, lat, lng, accuracy, location_text, source, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, 30, ?, 'demo', ?, ?)`);
const ev = db.prepare(`INSERT INTO events (report_id, kind, status, created_at) VALUES (?, 'created', 'nouveau', ?)`);
samples.forEach((s, i) => {
  const t = new Date(Date.now() - (i + 1) * 17 * 60000).toISOString();
  const code = 'W-DEMO' + String(i + 1).padStart(2, '0');
  try {
    const info = ins.run(code, ...s, t, t);
    ev.run(info.lastInsertRowid, t);
  } catch { /* déjà présent */ }
});
console.log(`${samples.length} signalements de démonstration insérés (codes W-DEMO01…).`);
