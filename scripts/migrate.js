// Apply Ignition migrations. Embedded store: creates tables in the local
// database file. External SQL: set DATABASE_URL and install an SQL driver
// package, then this applies server/migrations/*.sql in order.
// By Aries Drake Hilton (Frozen In Flames).
'use strict';
const fs = require('fs');
const path = require('path');
const { createStore, databaseConfig, MIGRATIONS } = require('../server/store');

async function main() {
  const cfg = databaseConfig();
  console.log(cfg.note);
  if (cfg.mode === 'external-sql') {
    const { Client } = require('pg');
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query(
        'create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
      for (const name of MIGRATIONS) {
        const seen = await client.query('select name from schema_migrations where name = $1', [name]);
        if (seen.rows.length) { console.log('already applied: ' + name); continue; }
        const sql = fs.readFileSync(
          path.join(__dirname, '..', 'server', 'migrations', name + '.sql'), 'utf8');
        await client.query(sql);
        await client.query('insert into schema_migrations (name) values ($1)', [name]);
        console.log('applied: ' + name);
      }
    } finally {
      await client.end();
    }
    return;
  }
  const store = createStore();
  const db = store.load();
  store.save(db);
  console.log('embedded store ready at ' + store.file);
  console.log('applied migrations: ' + db.appliedMigrations.join(', '));
  console.log('tables: ' + store.TABLES.join(', '));
}

main().catch((e) => { console.error(e.message); process.exit(1); });
