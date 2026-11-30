'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY,
  username   TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  pass_hash  TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('agent','admin')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS reports (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,        -- code de suivi public (ex. W-7KQ3MX)
  client_id     TEXT UNIQUE,                 -- idempotence des envois hors-ligne
  type          TEXT NOT NULL,
  severity      INTEGER NOT NULL,
  people        INTEGER,
  description   TEXT,
  lat           REAL,
  lng           REAL,
  accuracy      REAL,
  location_text TEXT,
  phone         TEXT,                        -- jamais exposé publiquement
  photo         TEXT,                        -- nom de fichier dans uploads/
  status        TEXT NOT NULL DEFAULT 'nouveau',
  source        TEXT NOT NULL DEFAULT 'web',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, severity DESC, created_at);

-- Journal d'audit : chaque changement de statut ou note y est tracé.
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY,
  report_id  INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id),
  kind       TEXT NOT NULL CHECK (kind IN ('created','status','note')),
  status     TEXT,
  note       TEXT,
  is_public  INTEGER NOT NULL DEFAULT 0,     -- visible par le citoyen via son code
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_events_report ON events(report_id, created_at);
`;

function openDb(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'wallo.db'));
  db.exec(SCHEMA);
  return db;
}

/** Exécute fn dans une transaction. */
function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = { openDb, tx };
