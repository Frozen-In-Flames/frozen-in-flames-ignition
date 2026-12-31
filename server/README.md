# Ignition Server

Deployable backend for Frozen In Flames: Ignition. Zero dependencies,
Node 18 or newer. By Aries Drake Hilton (Frozen In Flames).

## Run

```sh
IGNITION_SECRET=change-this-to-a-long-random-string \
IGNITION_DATA=/var/lib/ignition \
PORT=8787 node server/server.js
```

Put it behind HTTPS on any host you control, then enter its address in
the studio Cloud tab. The studio works fully without it in local mode;
the server adds accounts, sync, public feed, live collaboration relay,
and distribution package intake.

## What it provides

- Accounts: register and login, passwords hashed with scrypt and a
  per-user salt, signed bearer tokens.
- Projects: save, list, and load project documents per account.
- Audio: content-addressed storage by SHA-256 hash.
- Public feed: publish, like, comment.
- Collaboration: room relay over server-sent events; studio edits post
  as operations and stream to everyone in the room.
- Distribution intake: accepts delivery packages (audio reference,
  metadata, splits, provenance) and stores them for delivery.
  Store delivery itself requires distributor credentials held by the
  artist; this server never invents that step.

## Data

Default embedded store mirrors the SQL schema in `migrations/`
(001, 002, 003; twenty-one tables) in `IGNITION_DATA/db.json`, with
`audio/` and `video/` blobs by hash and `packages/` by intake id.
Set `DATABASE_URL` and install an SQL driver package to run against an
external SQL database; `node scripts/migrate.js` applies the migrations.
Back up the data directory or the database and you own the whole
backend. No third-party service holds the catalog. Hosted cloud, store
delivery, and payouts need the artist's own hosting, distributor, and
payment credentials; this server never fakes those steps.
