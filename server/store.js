// Frozen In Flames: Ignition — persistence layer.
// Default: embedded JSON store mirroring the SQL schema in
// server/migrations, so the server runs anywhere with zero dependencies.
// Set DATABASE_URL to point at an external SQL database; when an SQL
// driver package is installed by the operator, scripts/migrate.js applies
// the migrations there. Without a driver the server says so plainly and
// keeps running on the embedded store. By Aries Drake Hilton.
'use strict';
const fs = require('fs');
const path = require('path');

const TABLES = [
  'users', 'sessions', 'projects', 'audio_blobs', 'songs', 'likes',
  'comments', 'collab_ops', 'ledger', 'releases', 'earnings',
  'withdrawals', 'video_blobs', 'collab_signals', 'content_blobs',
  'blob_owners', 'project_versions', 'follows', 'ignition_packets',
  'royalty_contracts', 'royalty_payouts',
];
const MIGRATIONS = ['001_init', '002_profiles_video_signal', '003_ignition_cloud'];

function emptyDb() {
  const db = { schemaVersion: 0, appliedMigrations: [], seq: 0 };
  for (const t of TABLES) db[t] = [];
  // Legacy phase-2 shapes kept for backward-compatible routes.
  db.legacyUsers = {};
  db.legacyProjects = {};
  db.legacyFeed = [];
  db.packages = [];
  return db;
}

// Embedded migrations: each step ensures its tables exist. Mirrors the SQL
// files so schema evolution is identical in both stores.
function applyMigrations(db) {
  const steps = {
    '001_init': ['users', 'sessions', 'projects', 'audio_blobs', 'songs', 'likes',
      'comments', 'collab_ops', 'ledger', 'releases', 'earnings', 'withdrawals'],
    '002_profiles_video_signal': ['video_blobs', 'collab_signals'],
    '003_ignition_cloud': ['content_blobs', 'blob_owners', 'project_versions',
      'follows', 'ignition_packets', 'royalty_contracts', 'royalty_payouts'],
  };
  for (const name of MIGRATIONS) {
    if (db.appliedMigrations.includes(name)) continue;
    for (const t of steps[name]) if (!Array.isArray(db[t])) db[t] = [];
    db.appliedMigrations.push(name);
    db.schemaVersion = db.appliedMigrations.length;
  }
  for (const t of TABLES) if (!Array.isArray(db[t])) db[t] = [];
  if (!db.legacyUsers) db.legacyUsers = {};
  if (!db.legacyProjects) db.legacyProjects = {};
  if (!db.legacyFeed) db.legacyFeed = [];
  if (!db.packages) db.packages = [];
  if (typeof db.seq !== 'number') db.seq = 0;
  return db;
}

function createStore(dataDir) {
  const dir = dataDir || process.env.IGNITION_DATA || path.join(__dirname, 'data');
  const file = path.join(dir, 'db.json');
  function ensureDirs() {
    for (const d of ['', 'audio', 'video', 'packages']) {
      fs.mkdirSync(path.join(dir, d), { recursive: true });
    }
  }
  function load() {
    ensureDirs();
    let db;
    try { db = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { db = emptyDb(); }
    // Migrate a phase-2 database forward without losing rows.
    if (db.users && !Array.isArray(db.users)) {
      const legacy = db;
      db = emptyDb();
      db.legacyUsers = legacy.users || {};
      db.legacyProjects = legacy.projects || {};
      db.legacyFeed = legacy.feed || [];
    }
    return applyMigrations(db);
  }
  function save(db) {
    ensureDirs();
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, file);
  }
  return { dir, file, load, save, ensureDirs, TABLES, MIGRATIONS };
}

function databaseConfig() {
  const url = process.env.DATABASE_URL || '';
  if (!url) return { mode: 'embedded', note: 'Embedded store. Set DATABASE_URL and install an SQL driver to use an external SQL database.' };
  let driver = null;
  try { driver = require.resolve('pg'); } catch (e) { driver = null; }
  return {
    mode: driver ? 'external-sql' : 'embedded-fallback',
    url: url.replace(/:[^:@/]+@/, ':***@'),
    note: driver
      ? 'External SQL database configured; run scripts/migrate.js to apply migrations.'
      : 'DATABASE_URL is set but no SQL driver package is installed; running on the embedded store. Install the driver and run scripts/migrate.js to switch.',
  };
}

module.exports = { createStore, emptyDb, applyMigrations, databaseConfig, TABLES, MIGRATIONS };
