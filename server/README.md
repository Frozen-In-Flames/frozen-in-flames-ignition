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

Everything lives under `IGNITION_DATA`: `db.json`, `audio/` by hash,
`packages/` by intake id. Back up that directory and you own the
whole backend. No third-party service holds the catalog.
