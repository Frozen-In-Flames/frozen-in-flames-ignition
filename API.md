# Frozen In Flames: Ignition — API Contract

Version 1. By Aries Drake Hilton (Frozen In Flames),
Lucid Triangulation Records.

This document is the contract between the Ignition studio client and
an Ignition server. It describes the versioned phase 3 API. The
schema behind it is the ordered migrations in `server/migrations/`;
the phase status behind it is in `ROADMAP.md`.

Honest boundary, first: this contract and those migrations do not by
themselves create a hosted cloud. There is no hosted Ignition cloud
until the artist deploys a server that implements this contract,
with a host, a domain, encrypted transport, a server secret, and a
SQL database that the artist controls. Until then the studio runs in
local mode and labels itself that way, and the included phase 2
server remains the deployable backend with its unversioned routes.
Store delivery and payouts additionally require distributor and
payout credentials held by the artist; the endpoints below model
those flows and report their real state, and never mark a delivery
or a payment done without an outside confirmation.

## Base, format, and versioning

- Base path: `/api/v1`. Every endpoint below is relative to that
  base unless it is explicitly marked as a page route.
- Requests and responses are JSON (`application/json`) except blob,
  audio, and video transfer, which move raw bytes, and the room
  event stream, which is a server-sent event stream.
- The version is in the path. Breaking changes get a new version
  segment; `/api/v1` shapes in this document do not change silently.
- Timestamps are ISO 8601 strings in UTC. Money is integer cents.
  Percentages are numbers from 0 to 100. Content hashes are
  lowercase hexadecimal SHA-256 digests (64 characters).
- Unknown fields in a request body are ignored. Missing or invalid
  required fields are a `400` with the error shape below.

### Errors

Every error response is JSON with one shape:

```json
{ "error": { "code": "invalid_credentials", "message": "Handle or passphrase is incorrect." } }
```

| Status | Meaning in this contract |
|---|---|
| 400 | Malformed body, missing field, or failed validation |
| 401 | Missing, expired, or revoked bearer token, or bad credentials |
| 403 | Authenticated, but not allowed to touch this resource |
| 404 | No such resource, or not visible to the caller |
| 409 | Conflict: handle taken, duplicate follow, version clash |
| 413 | Body or upload over the size limit for that endpoint |
| 422 | Well-formed but unprocessable: provenance mismatch, split total over 100 |
| 429 | Rate limit exceeded; see `Retry-After` |
| 503 | Server up but its SQL database is unreachable |

Error codes are stable strings the client may switch on; messages
are for humans and may be reworded.

## Authentication

Accounts are a handle plus a passphrase. There is no email address
in the account model and no email recovery in this version.

- Handle: 3 to 32 characters, lowercase letters, digits, and
  underscores (`^[a-z0-9_]{3,32}$`). Handles are unique and are
  normalized to lowercase before storage and lookup.
- Passphrase: at least 8 characters. The server stores only a
  salted, slow passphrase hash (`users.pass_hash`); the passphrase
  itself is never stored or logged.
- On signup and login the server returns an opaque bearer token.
  The server stores only the SHA-256 hash of the token
  (`sessions.token_hash`) with an expiry; the token itself is shown
  to the client once. Clients send it as
  `Authorization: Bearer <token>` on every authenticated request.
- Logout revokes the session row. Expired and revoked tokens are
  `401` everywhere.

Endpoints marked **auth** require a valid bearer token. Endpoints
marked **public** work without one; sending a token anyway is
allowed and may personalize the response (for example `likedByMe`).

## Endpoint index

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /health` | public | Liveness and database reachability |
| `POST /accounts/signup` | public | Create an account, return a token |
| `POST /accounts/login` | public | Log in, return a token |
| `POST /accounts/logout` | auth | Revoke the current token |
| `GET /me` | auth | The caller's account and profile |
| `GET /profiles/:handle` | public | A public profile |
| `PATCH /profiles/me` | auth | Edit the caller's profile |
| `POST /profiles/:handle/follow` | auth | Follow an artist |
| `DELETE /profiles/:handle/follow` | auth | Unfollow an artist |
| `GET /projects` | auth | List the caller's projects |
| `POST /projects` | auth | Create or save a project |
| `GET /projects/:id` | auth | Load one project |
| `PUT /projects/:id` | auth | Replace a project document |
| `PATCH /projects/:id` | auth | Rename or change visibility |
| `DELETE /projects/:id` | auth | Delete a project and its versions |
| `GET /projects/:id/versions` | auth | List version history |
| `POST /projects/:id/versions` | auth | Snapshot a new version |
| `GET /projects/:id/versions/:version` | auth | Load one version |
| `POST /projects/:id/versions/:version/restore` | auth | Restore a version as current |
| `POST /blobs` | auth | Upload raw bytes, addressed by SHA-256 |
| `GET /blobs/:sha256` | public | Download raw bytes by hash |
| `HEAD /blobs/:sha256` | public | Existence, type, and size by hash |
| `POST /publish` | auth | Publish a song with provenance verification |
| `GET /feed` | public | Public songs, paged and searchable |
| `GET /songs/:id` | public | One song with artist and counts |
| `POST /songs/:id/play` | public | Count a play |
| `POST /songs/:id/like` | auth | Like a song |
| `DELETE /songs/:id/like` | auth | Remove a like |
| `GET /songs/:id/comments` | public | List comments |
| `POST /songs/:id/comments` | auth | Add a comment |
| `DELETE /songs/:id/comments/:commentId` | auth | Delete own comment |
| `POST /royalties/split` | auth | Preview a percentage split |
| `GET /royalties` | auth | List the caller's royalty contracts |
| `PUT /songs/:id/royalties` | auth | Set the splits for a song |
| `GET /royalties/report` | auth | Earnings and payout report |
| `GET /royalties/earnings` | auth | List earnings rows |
| `POST /royalties/withdraw` | auth | Request a withdrawal |
| `GET /royalties/withdrawals` | auth | List withdrawal requests |
| `POST /rooms/:room/ops` | auth | Post a collaboration operation |
| `GET /rooms/:room/ops` | auth | Poll operations after a cursor |
| `GET /rooms/:room/events` | auth | Event stream of ops and signals |
| `GET /rooms/:room/socket` | auth | Socket upgrade for ops and signals |
| `POST /rooms/:room/signal` | auth | Post a peer-connection signal |
| `GET /rooms/:room/signal` | auth | Poll signals after a cursor |
| `POST /video` | auth | Upload video bytes |
| `GET /video/:id` | public | Download or stream video |
| `GET /artists/:handle` | public | Artist page data: profile and songs |
| `GET /song/:id` | public | Shareable song page (HTML, outside `/api/v1`) |

## Health

`GET /health` — public.

```json
{ "ok": true, "service": "frozen-in-flames-ignition", "apiVersion": 1,
  "database": "up", "time": "2026-12-31T00:00:00.000Z" }
```

If the process is up but its SQL database is unreachable, the
response is `503` with `"ok": false` and `"database": "down"`. A
client must treat anything other than `200` with `"ok": true` as
"not connected" and stay in local mode.

## Accounts

### `POST /accounts/signup` — public

```json
{ "handle": "frozen_in_flames", "passphrase": "a long passphrase",
  "displayName": "Frozen In Flames" }
```

`displayName` is optional and defaults to the handle. Response
`201`:

```json
{ "token": "<opaque bearer token>",
  "user": { "handle": "frozen_in_flames",
            "displayName": "Frozen In Flames", "bio": "" } }
```

A taken handle is `409` with code `handle_taken`. A malformed handle
or a short passphrase is `400`.

### `POST /accounts/login` — public

```json
{ "handle": "frozen_in_flames", "passphrase": "a long passphrase" }
```

Response `200` with the same shape as signup. Unknown handle and
wrong passphrase are the same `401` (`invalid_credentials`) so the
endpoint does not reveal which handles exist.

### `POST /accounts/logout` — auth

Revokes the presented token. Response `200`:
`{ "ok": true }`. The token is `401` from then on.

### `GET /me` — auth

Returns the caller's account merged with their profile:

```json
{ "user": { "handle": "frozen_in_flames",
            "displayName": "Frozen In Flames",
            "bio": "", "location": "", "website": "",
            "avatarSha256": null, "bannerSha256": null,
            "isPublic": true,
            "followers": 0, "following": 0,
            "createdAt": "2026-12-31T00:00:00.000Z" } }
```

## Profiles and follows

### `GET /profiles/:handle` — public

The public profile for a handle, same field shape as `GET /me`
without account-only data, plus `"followedByMe": false` when a token
is presented. A private profile (`isPublic: false`) and an unknown
handle are both `404` to everyone except the owner.

### `PATCH /profiles/me` — auth

Any subset of `displayName`, `bio` (at most 1000 characters),
`location`, `website`, `avatarSha256`, `bannerSha256` (content
hashes of previously uploaded blobs, or `null` to clear), and
`isPublic`. Response `200` with the updated profile in the `GET /me`
shape. The handle itself cannot be changed in this version.

### `POST /profiles/:handle/follow` — auth

Follows that artist. Response `200`:
`{ "handle": "frozen_in_flames", "following": true, "followers": 1 }`.
Following yourself is `422`. Following twice is idempotent and
returns the same shape.

### `DELETE /profiles/:handle/follow` — auth

Removes the follow. Response `200` with `"following": false`.
Unfollowing someone you do not follow is idempotent.

## Projects and versions

A project document is the studio's project JSON. The server stores
it as given (`projects.document`) and does not interpret musical
content beyond the title, BPM, key, and mode fields it indexes.
Project documents are limited to 1.5 MB; see Limits.

### `GET /projects` — auth

The caller's projects, most recently updated first:

```json
{ "projects": [ { "id": 12, "clientProjectId": "proj-1",
                  "title": "Untitled", "visibility": "private",
                  "updatedAt": "2026-12-31T00:00:00.000Z" } ] }
```

Documents are not included in the list; load one project for its
document.

### `POST /projects` — auth

```json
{ "clientProjectId": "proj-1", "title": "Untitled",
  "document": { "...": "studio project document" },
  "bpm": 140, "key": "F#", "mode": "minor", "visibility": "private" }
```

Creates the project, or saves over the caller's existing project
with the same `clientProjectId`. Response `200`:
`{ "id": 12, "clientProjectId": "proj-1", "updatedAt": "..." }`.

### `GET /projects/:id` — auth

One project including its `document`. Only the owner can load a
project; anyone else gets `404`.

### `PUT /projects/:id` — auth

Replace the document (same body shape as `POST /projects`, minus
`clientProjectId`). Response `200` with the project summary.

### `PATCH /projects/:id` — auth

Rename (`title`) or change `visibility`
(`private`, `unlisted`, or `public`) without sending the document.

### `DELETE /projects/:id` — auth

Deletes the project and its version history. Songs published from it
keep existing; their `project_id` is cleared. Response `200`:
`{ "ok": true }`.

### Versions

- `GET /projects/:id/versions` — version summaries, newest first:
  `{ "versions": [ { "version": 3, "note": "", "documentSha256": "<hex>",
  "createdAt": "..." } ] }`.
- `POST /projects/:id/versions` — snapshot the current document, or
  a supplied one: `{ "note": "before the drop", "document": { } }`
  with `document` optional. The server assigns the next version
  number and computes `documentSha256` over the canonical document
  bytes. Response `201` with the version summary.
- `GET /projects/:id/versions/:version` — one version including its
  `document`.
- `POST /projects/:id/versions/:version/restore` — make that
  version's document the project's current document. History is not
  rewritten; restoring is itself a save. Response `200` with the
  project summary.

## Blobs

Unified content-addressed storage (`content_blobs` plus
`blob_owners`). Audio, images, and project assets all move through
this one pair of endpoints; identical bytes deduplicate to one row.

### `POST /blobs` — auth

Raw request body is the bytes. Headers:

- `Content-Type`: the media type, for example `audio/wav`.
- `X-Content-Sha256` (optional): the digest the client computed. If
  present and it does not match the bytes received, the upload is
  `422` with code `hash_mismatch` and nothing is stored.
- `X-Blob-Kind` (optional): `audio`, `video`, `image`, `project`,
  or `asset` (default). Recorded on the caller's ownership row.

Response `201` (or `200` when the bytes already existed):

```json
{ "sha256": "<64 hex characters>", "bytes": 123456,
  "contentType": "audio/wav", "deduplicated": false }
```

WAV uploads are limited to 16 MB; see Limits for every size rule.

### `GET /blobs/:sha256` — public

The raw bytes with their stored `Content-Type` and a long-lived
cache header, since bytes at a content hash never change. Range
requests are honored so audio and video can stream. Unknown hash is
`404`. Downloading a blob that is only referenced by private
projects still requires knowing the full hash; hashes are not
listable through this API.

### `HEAD /blobs/:sha256` — public

Existence, `Content-Type`, and `Content-Length` without the bytes,
so a client can skip uploading what the server already has.

## Publish

### `POST /publish` — auth

Publish a song from an uploaded mixdown, with provenance
verification. The client first uploads the WAV through `POST /blobs`,
then sends:

```json
{ "title": "Ignition", "audioSha256": "<64 hex characters>",
  "projectId": 12, "videoId": null,
  "bpm": 140, "key": "F#", "mode": "minor",
  "visibility": "public",
  "provenance": { "hash": "...", "previousHash": "genesis",
                  "sha256": "<64 hex characters>",
                  "author": "frozen_in_flames",
                  "publishedAt": "2026-12-31T00:00:00.000Z" },
  "splits": [ { "handle": "frozen_in_flames", "pct": 80 },
              { "name": "Lucid Triangulation Records", "pct": 20 } ] }
```

Server behavior, in order:

1. The audio hash must exist as a blob owned by the caller, or the
   publish is `422` (`audio_not_found`).
2. The server recomputes the provenance hash from the submitted
   packet and the canonical project document. A mismatch is `422`
   (`provenance_mismatch`) and nothing is published.
3. Split percentages must each be 0 to 100 and total at most 100,
   or the publish is `422` (`splits_over_100`).
4. On success the server creates the song, stores the packet as a
   verified ignition packet, appends a hash-chained ledger entry,
   records the royalty contract from `splits`, builds the song's
   `search_text` from title, handle, display name, key, and mode,
   and creates a release row in `received` state for delivery
   intake.

Response `201` with the song object (shape under Songs). Publishing
is idempotent under an `Idempotency-Key` header: replaying the same
key with the same body returns the original song instead of a
duplicate.

## Feed

### `GET /feed` — public

Public songs, newest first, cursor-paged:

| Query | Meaning |
|---|---|
| `limit` | Page size, default 20, maximum 100 |
| `cursor` | Opaque cursor from the previous page's `nextCursor` |
| `q` | Search text matched against title, artist, key, and mode |
| `artist` | Restrict to one artist handle |

```json
{ "songs": [ { "id": 7, "title": "Ignition",
               "artist": { "handle": "frozen_in_flames",
                           "displayName": "Frozen In Flames" },
               "audioSha256": "<hex>", "videoId": null,
               "bpm": 140, "key": "F#", "mode": "minor",
               "plays": 0, "likes": 0, "comments": 0,
               "likedByMe": false,
               "publishedAt": "2026-12-31T00:00:00.000Z" } ],
  "nextCursor": null }
```

`nextCursor` is `null` on the last page. Cursors are opaque: a
client passes them back unchanged and never constructs one. An
invalid cursor is `400`. Search matches the stored `search_text`;
it is a substring match in this version, not a ranked engine, and
the contract says so rather than implying more.

## Songs

### `GET /songs/:id` — public

One song in the feed shape, plus `provenance` (the verified packet
summary: `hash`, `previousHash`, `sha256`, `publishedAt`) and
`audioUrl` / `videoUrl` convenience paths
(`/api/v1/blobs/<sha256>` and `/api/v1/video/<id>`). Private songs
are `404` to everyone except their artist.

### `POST /songs/:id/play` — public

Counts one play and returns `{ "id": 7, "plays": 1 }`. The server
deduplicates repeat plays from the same account, or the same network
address when anonymous, for the same song inside a short window, so
refreshing does not inflate the count. The response always carries
the current total either way.

### Likes

- `POST /songs/:id/like` — auth. Idempotent. Returns
  `{ "id": 7, "likes": 1, "likedByMe": true }`.
- `DELETE /songs/:id/like` — auth. Idempotent. Returns the same
  shape with `"likedByMe": false`.

### Comments

- `GET /songs/:id/comments` — public. Oldest first, paged with
  `limit` and `cursor` like the feed:
  `{ "comments": [ { "id": 3, "author": { "handle": "...",
  "displayName": "..." }, "body": "...", "createdAt": "..." } ],
  "nextCursor": null }`.
- `POST /songs/:id/comments` — auth.
  `{ "body": "that drop" }`, 1 to 1000 characters. Response `201`
  with the comment.
- `DELETE /songs/:id/comments/:commentId` — auth. Only the comment's
  author (or the song's artist) may delete; the comment is removed
  from listings. Response `200`: `{ "ok": true }`.

## Royalties

Percentage splits paid from the first dollar. No recoupment, no
debt, at every step: the schema enforces it, and this contract
never introduces a balance owed by the artist.

### `POST /royalties/split` — auth

Preview the math without storing anything:

```json
{ "grossCents": 100000,
  "splits": [ { "handle": "frozen_in_flames", "pct": 80 },
              { "name": "Lucid Triangulation Records", "pct": 20 } ] }
```

Response `200`:

```json
{ "grossCents": 100000, "poolCents": 100000,
  "payouts": [ { "handle": "frozen_in_flames", "pct": 80,
                 "amountCents": 80000 },
               { "name": "Lucid Triangulation Records", "pct": 20,
                 "amountCents": 20000 } ],
  "totalPct": 100, "recoupmentCents": 0 }
```

Rounding remainder cents go to the largest share so payouts always
sum to the pool. A split total over 100 is `422`.

### `PUT /songs/:id/royalties` — auth

Set or replace the splits for a song the caller owns:
`{ "splits": [ ... ] }` in the same shape as publish. The previous
contract is superseded, not deleted, so history stays auditable.
Response `200` with the new contract:
`{ "contractId": 4, "songId": 7, "splits": [ ... ],
"totalPct": 100, "noRecoupment": true, "effectiveAt": "..." }`.

### `GET /royalties` — auth

The caller's royalty contracts, newest first, each with its song,
splits, total percentage, and effective date.

### `GET /royalties/earnings` — auth

Earnings rows for the caller, newest first, paged with `limit` and
`cursor`. Each row carries `grossCents`, `poolCents`,
`artistCents`, `currency`, `source`, the song and release it came
from, and its period. Rows are created when earnings are reported
to the server; this endpoint never invents a row.

### `GET /royalties/report` — auth

The dashboard summary. Optional `from` and `to` date query
parameters bound the period.

```json
{ "currency": "USD", "grossCents": 100000, "poolCents": 100000,
  "artistCents": 80000, "paidCents": 0, "owedCents": 80000,
  "withdrawnCents": 0, "availableCents": 80000,
  "bySong": [ { "songId": 7, "title": "Ignition",
                "artistCents": 80000 } ] }
```

`availableCents` is owed minus withdrawn and minus pending
withdrawal requests, and never goes below zero.

### Withdrawals

- `POST /royalties/withdraw` — auth.
  `{ "amountCents": 50000, "currency": "USD" }`. The amount must be
  positive and no more than `availableCents`, or the request is
  `422` (`insufficient_available`). Response `201`:
  `{ "id": 2, "amountCents": 50000, "currency": "USD",
  "status": "requested", "requestedAt": "..." }`.
  An `Idempotency-Key` header makes retries safe.
- `GET /royalties/withdrawals` — auth. The caller's requests,
  newest first, with status `requested`, `approved`, `paid`,
  `rejected`, or `cancelled`.

A withdrawal request is a request. It becomes `paid` only when a
real payout, through a provider account and bank details held by
the artist, is confirmed outside this API. The server stores only
an opaque payout reference, never raw bank or card details.

## Rooms: operations and signaling

A room is a named collaboration space (`:room` is 1 to 128
characters, chosen by the client, for example from a share code).
Operations are the durable edit log (`collab_ops`); signals are the
short-lived peer-connection relay (`collab_signals`). Three
transports carry the same shapes, so a client can fall back without
changing its message format: polling, event stream, and socket.

Operation shape:

```json
{ "id": 101, "room": "ignition-room-1",
  "actor": { "handle": "frozen_in_flames" },
  "clientOpId": "op-9f2", "op": { "type": "note.add", "...": "..." },
  "createdAt": "2026-12-31T00:00:00.000Z" }
```

Signal shape:

```json
{ "id": 55, "room": "ignition-room-1",
  "sender": { "handle": "frozen_in_flames" },
  "recipientHandle": null, "kind": "offer",
  "payload": { "...": "..." },
  "createdAt": "2026-12-31T00:00:00.000Z" }
```

Signal `kind` is one of `offer`, `answer`, `candidate`, `presence`,
or `leave`. Signals expire (one hour by default) and are then
deleted; operations are kept.

### `POST /rooms/:room/ops` — auth

Body: `{ "clientOpId": "op-9f2", "op": { "type": "note.add" } }`.
The server appends the operation, assigns its `id`, and relays it to
everyone connected to the room. A repeated `clientOpId` in the same
room returns the original operation instead of duplicating it.
Response `201` with the stored operation and
`"delivered": <count of live listeners reached>`.

### `GET /rooms/:room/ops` — auth

Polling transport. `?after=<id>` returns operations with a greater
id, oldest first, up to `limit` (default 100, maximum 500):
`{ "ops": [ ... ], "nextAfter": 101 }`. A client with no cursor
starts at `after=0` and replays the room log to catch up.

### `GET /rooms/:room/events` — auth

Event-stream transport. The response is a server-sent event stream.
Events: `hello` (room and listener count on connect), `presence`
(listener count changes), `op` (one operation, same shape as
polling), `signal` (one signal), and a periodic comment heartbeat
so idle connections stay open. Because a browser event stream
cannot set an authorization header, this endpoint also accepts the
token as `?token=<token>`; that form is accepted nowhere else.

### `GET /rooms/:room/socket` — auth

Socket transport. The client requests a protocol upgrade on this
path with its bearer token in the authorization header. After the
upgrade, each message is one JSON object:
`{ "type": "op", "clientOpId": "...", "op": { } }` or
`{ "type": "signal", "kind": "offer", "payload": { } }` inbound, and
`{ "type": "op", ... }`, `{ "type": "signal", ... }`, or
`{ "type": "presence", "peers": 2 }` outbound, with the same fields
as the polling shapes. Operations and signals received over the
socket are stored and relayed exactly as if posted over HTTP, so
clients on different transports share one room.

### Signaling over HTTP

- `POST /rooms/:room/signal` — auth.
  `{ "kind": "offer", "recipientHandle": null, "payload": { } }`.
  Stored, relayed to the room (or only to the recipient when
  `recipientHandle` names one), and returned with its `id`.
  Response `201`.
- `GET /rooms/:room/signal` — auth. Polling form:
  `?after=<id>` returns unexpired signals addressed to the caller or
  to the whole room, oldest first:
  `{ "signals": [ ... ], "nextAfter": 55 }`.

Peer-to-peer collaboration with copy-paste connection codes needs
no server at all and keeps working when no server is connected;
rooms and signaling are the server-assisted path, not a requirement.

## Video

### `POST /video` — auth

Raw request body is the video bytes, with `Content-Type` set to the
video media type and the same optional `X-Content-Sha256` check as
blobs. Optional query parameters `durationMs`, `width`, and
`height` describe the render. The bytes are stored in the unified
blob store and indexed as a video row. Response `201`:

```json
{ "id": 9, "sha256": "<64 hex characters>", "bytes": 2345678,
  "contentType": "video/mp4", "url": "/api/v1/video/9" }
```

Attach the returned `id` as `videoId` at publish time, or set it on
an existing song by republishing metadata through the publish path
for a new version of the release. Video size limits are in Limits.

### `GET /video/:id` — public

The video bytes with their stored `Content-Type`. Range requests
are honored so players can stream and seek. Unknown id is `404`.

## Artist and song pages

### `GET /artists/:handle` — public

Artist page data in one response: the public profile (same shape as
`GET /profiles/:handle`), follower and following counts, and the
artist's public songs newest first, paged with `limit` and
`cursor` like the feed. A private or unknown artist is `404`.

### `GET /song/:id` — public, page route

Outside `/api/v1`: a shareable HTML page for one public song, with
the title, artist, cover or video, an audio player pointing at
`/api/v1/blobs/<audioSha256>`, like and comment counts, and the
provenance hash, so a shared link shows the song and its proof of
origin without opening the full studio. Machine-readable metadata
for link previews is included in the page head. A private or
unknown song is `404`. The JSON form of the same song is
`GET /api/v1/songs/:id`.

## Limits

Enforced at the server edge. Over-limit requests are rejected whole;
nothing is truncated or partially stored.

| Limit | Value | Rejection |
|---|---|---|
| WAV upload (`POST /blobs`, `audio/wav`) | 16 MB | `413` |
| Project document (`POST` / `PUT /projects`, versions) | 1.5 MB | `413` |
| Video upload (`POST /video`) | 64 MB | `413` |
| Other blob upload | 16 MB | `413` |
| JSON request body, general | 2 MB | `413` |
| Comment body | 1000 characters | `400` |
| Bio | 1000 characters | `400` |
| Feed and list page size | default 20, maximum 100 | clamped |
| Room ops and signal poll page | default 100, maximum 500 | clamped |

Rate limits, per minute, counted per network address and, when a
token is presented, per account:

| Traffic | Limit | Rejection |
|---|---|---|
| Auth endpoints (`/accounts/signup`, `/accounts/login`) | 20 per minute | `429` with `Retry-After` |
| All other endpoints | 120 per minute | `429` with `Retry-After` |

Responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and
`X-RateLimit-Reset` headers so a client can slow down before it is
rejected. A `429` body uses the standard error shape with code
`rate_limited`.

## Cross-origin rule

The studio client and the server usually live on different origins,
so cross-origin access is governed by an allowlist, never by a
wildcard:

- The operator configures the exact client origins allowed, for
  example the studio's own origin, in the server configuration.
- A request whose `Origin` header exactly matches an allowlisted
  origin gets that origin echoed in
  `Access-Control-Allow-Origin`, with
  `Access-Control-Allow-Headers: Content-Type, Authorization,
  X-Content-Sha256, X-Blob-Kind, Idempotency-Key` and
  `Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE,
  OPTIONS`.
- Any other origin gets no cross-origin headers, so a browser
  blocks the response. Non-browser clients are unaffected.
- Preflight `OPTIONS` requests follow the same allowlist.
- Credentials are bearer tokens in a header, not cookies, so no
  credentialed cross-origin mode is enabled.

## Connecting a client

For the artist deploying a server, then connecting the studio:

1. Provision a host you control and a SQL database. Set the server
   secret (a long random string), the database connection, and the
   cross-origin allowlist containing your studio's exact origin.
2. Apply the migrations in filename order —
   `001_init.sql`, then `002_profiles_video_signal.sql`, then
   `003_ignition_cloud.sql` — and record that they were applied.
   Each file runs in one transaction.
3. Start the server behind encrypted transport on your domain.
4. Check `GET /api/v1/health`. It must return `200` with
   `"ok": true` and `"database": "up"` before any client connects.
5. In the studio Cloud tab, enter the server address. The studio
   calls the health endpoint, and only then offers signup and login.
6. Sign up with a handle and passphrase. The returned token is kept
   by the client and sent as a bearer token; logging out revokes it
   on the server.
7. Save a project, upload a mixdown, and publish. The song appears
   in the feed, on the artist page, and at its `/song/:id` page,
   with its provenance packet verified by the server.
8. Back up the database on a schedule and rehearse a restore. The
   database is the catalog: accounts, projects, blobs, songs,
   ledger, and royalty rows all live there.

If any step before the health check fails, the studio stays in local
mode. That is the designed behavior, not an error state: the studio
is complete without a server, and the server adds accounts, sync,
public publishing, rooms, and royalty reporting on top.

## What this contract does not claim

- No hosted cloud exists until the artist deploys one. This
  document, the migrations, and the client together are everything
  needed to run one; they are not themselves a running service.
- Store delivery is modeled (release rows, intake state) and
  completed only with distributor credentials held by the artist.
  A release in `received` state has been received, not delivered.
- Payouts are modeled (contracts, earnings, per-payee rows,
  withdrawal requests) and completed only through a payout provider
  and bank details held by the artist. A withdrawal in `requested`
  state has been requested, not paid.
- Search is a substring match over stored search text in this
  version. Play counts are deduplicated best-effort. Neither is
  presented as more than it is.
