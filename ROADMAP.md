# Frozen In Flames: Ignition — Roadmap

Unified Music Creation Studio — create, collaborate, release, own.
By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.

This roadmap is an honest status record, not a promise sheet. Every
capability is labeled one of three ways:

- **Working** — built, and exercised by the test suite or in play.
- **Stub / in progress** — designed, contracted, or partly built, but
  not yet proven end to end. Nothing in this column may be described
  to a user as finished.
- **Needs credentials** — the code path exists or is designed, but the
  final step requires an account, secret, or credential held by the
  artist. That step is never faked, simulated, or marked done without
  the real credential and a real confirmation.

## Phase 1 — The studio (working)

The browser studio is the product's first screen: full-bleed and
immediately usable, with inspection panels behind controls rather
than in front of the music.

Working today:

- Multitrack session (drum, bass, keys, audio, and Aries TTS tracks),
  transport with BPM, key, mode, loop, and metronome; timeline with
  playhead; per-track volume, pan, mute, and solo; mixer strips;
  ice-and-fire ambience driven by measured gain, with an intensity
  control and reduced-motion respect.
- Undo and redo across the full project history.
- Patterns, channel rack, arrangement playlist, and live session
  scenes; playback follows the active pattern, the playlist, or the
  launched scene.
- Sixteen-step sequencer across eight synthesized voices, tap to
  program, each hit audible as it is placed.
- Scale-locked piano roll with ghost notes, velocity editing, slide
  notes, and chord stamps written from the scale.
- Automation lanes for volume, pan, saturation, and reverb, honored
  in playback and in the exported mixdown.
- Group buses with their own Vocal Nine chain and insert rack;
  post-fader reverb and delay sends to shared returns.
- Reorderable, bypassable plugin rack per track and bus, with saved
  rack presets and an open internal module format.
- Microphone recording, punch-in over a bar range, kept takes, and
  comping; measured output latency with manual calibration; clip
  warp by pitch-preserved granular time-stretch or direct rate.
- Audio-thread metering where the browser supports it, with an honest
  labeled fallback where it does not.
- Vocal Nine chain (gate, three-band EQ, compression, de-ess,
  saturation, doubler, reverb, delay, freeze sustain) with presets.
- Aries TTS: lyrics rendered in the author's own voice model on the
  user's device, landing as a clean layer plus a processed layer,
  quantized to the bar and fitted to the rap grid. The model
  downloads once and is cached; lyric text never leaves the device.
- Prompt starter (seeded, in-key drums, bass, and chords from a
  description), theory-driven chord progressions, beatbox-to-drums
  transcription, and a live pitch trainer.
- Measured mix analysis with suggestions derived from the measured
  values. No invented numbers.
- Export: WAV mixdown through the same graph, musical file export,
  project document export and import, and share links that carry the
  project.
- Publish with provenance: a hash-chained proof-of-origin packet
  issued at publish time and kept with the song.
- Audio-reactive visualizer, recordable to video with the mix audio.
- Royalty dashboard math: percentage splits from the first dollar,
  no recoupment, no debt.
- Distribution delivery package: one download carrying the mixdown,
  metadata, royalty splits, and provenance, ready for intake.
- Local feed with likes and comments, clearly labeled as local when
  no server is connected.
- Peer-to-peer collaboration with no server at all, through
  copy-paste connection codes.

Known honest limits inside phase 1:

- Share links carry project structure and patterns; recorded audio
  moves through project export, cloud storage, and the saved-project
  store.
- Gate and de-ess are musical approximations tuned by preset, not
  studio hardware models.
- External plugin loading is future work; the internal rack format is
  open and documented in the product.

## Phase 2 — The included server (working, self-hosted)

The repository ships a deployable server with zero dependencies.
Run it on any host you control, put it behind encrypted transport,
enter its address in the studio Cloud tab, and the studio gains
accounts, sync, public publishing, and live rooms. Without a server,
everything in phase 1 still works in local mode and says so.

Working today, covered by server integration tests against the real
server:

- Accounts with salted, slow-hashed passwords and signed bearer
  tokens.
- Per-account project save, list, and load.
- Content-addressed audio storage by SHA-256 hash.
- Public feed: publish, like, and comment.
- Collaboration room relay: edits post as operations and stream to
  everyone present in the room.
- Distribution package intake: accepts a delivery package and stores
  it for delivery, returning an honest receipt.

Current phase 2 limits, stated plainly:

- Storage is a data directory owned by the operator (one document
  store plus audio and package files). Backing up that directory
  backs up the whole backend; there is no managed database yet.
- The phase 2 routes are unversioned. Phase 3 replaces them with the
  versioned contract in `API.md`; until a phase 3 server is deployed,
  the phase 2 routes are the live ones and the client uses them.
- There is no hosted cloud. The live site is static, and accounts,
  cloud storage, the public feed, and rooms activate only when the
  included server is deployed and connected. The product labels
  local versus connected state plainly and never simulates a cloud.

## Phase 3 — Ignition cloud (working, embedded store proven)

Phase 3 merges the author's full-stack starting and current code
into Ignition: a versioned API, a real SQL database schema, public
profiles, video, room signaling, unified content-addressed storage,
project version history, publish packets, and royalty contracts
with per-payee payouts. The contract is `API.md`; the schema is the
ordered migrations in `server/migrations/`.

Working, proven by the test suite against the real server:

- `/api/v1` implementation: handle and passphrase accounts with
  hashed bearer sessions, profiles and follows, project CRUD with
  appended version history, content-addressed audio and video blobs
  (private until published), publish with server-side provenance
  recompute and hash-chain check, feed with search, artist filter,
  and cursor pagination, songs with plays, likes, and comments,
  royalty split, report, earnings, and withdrawal endpoints with
  balance-never-negative refusal, room operations over socket,
  event stream, and polling, peer signaling, artist pages, and the
  shareable song page with reactive canvas.
- Embedded store mirroring the SQL schema table for table, with
  migrations applied and reported by the health endpoint;
  `scripts/migrate.js` applies the SQL migrations to an external
  SQL database when `DATABASE_URL` and an operator-installed SQL
  driver are present, and says plainly when they are not.
- Client wiring: `js/fif-cloud.js` zero-dependency client, handle
  signup and login in the Cloud tab, offline save queue with flush,
  feed search and artist filter, song view, profile view with
  follow, server royalty ledger dashboard, guest listen versus
  account-gated publish, like, comment, follow, and cloud save.
- Instruments and DSP from the starting code: marxophone track
  with microtonal tunings, flame saturation curves as a named
  module, spectral freeze module, pitch correction and doubling
  on the audio thread, TTS emotion as speaking pace, labeled.
- Rate limits (auth 20/min, other 120/min per address), origin
  allowlist, and request size limits enforced at the server edge.
- `NOTICE` per-repository license attribution.

Stub / in progress — honest remainder:

- External SQL database proof: migrations and server are proven
  against the embedded store; applying them to a live external SQL
  database needs the artist's database credentials and driver.
- Play-count deduplication, search under load, signaling expiry
  cleanup, moderation, and account recovery (handle-and-passphrase
  accounts have no email recovery; adding it is a deliberate
  design step, not a silent assumption).
- Backup and restore rehearsal on real-shaped data before a real
  catalog depends on the server.

## Needs credentials — never faked

These steps are real only when the artist supplies the credential
and the outside system confirms. The product builds everything up to
that line and labels the line honestly.

- **Hosted cloud.** A public Ignition cloud needs a host the artist
  controls, a domain, encrypted transport, a server secret, a SQL
  database, and backups. The server, schema, and contract are in
  this repository; the hosting account and its credentials are the
  artist's. Until then there is no hosted cloud, and local mode is
  the truthful default.
- **Store delivery.** The delivery package and the server intake are
  built. Delivering a release to stores requires distributor
  credentials held by the artist; a release honestly sits in a
  received state until that credential step happens and delivery is
  confirmed.
- **Payouts.** Royalty contracts, earnings rows, per-payee payout
  rows, and withdrawal requests are modeled end to end. Moving money
  requires a payout provider account, tax information, and bank
  details held by the artist or the provider. Raw bank or card
  details are never stored in this system; only an opaque payout
  reference is kept. A withdrawal is only marked paid on a real
  provider confirmation.
- **Voice model distribution.** The synthesis code is licensed as
  described in `NOTICE`; the voice model, corpus, and recordings
  remain the author's property, and publishing or updating the model
  is the author's step alone.

## Standing rules

- Nothing is faked: no simulated cloud, no invented numbers, no
  delivery or payout marked done without a real confirmation.
- Local-first forever: the studio is complete with no server, and
  the server only adds accounts, sync, public publishing, and rooms.
- Splits are paid from the first dollar. No recoupment, no debt, at
  every phase, enforced in the schema as well as the interface.
- Songs made in the studio belong to their makers. Provenance
  packets prove origin; they never transfer ownership.
- The author's estate is the supply chain. New capability is
  assembled from his repositories first, with attribution in
  `NOTICE`, before anything outside the estate is considered.


## Phase 4 — Design pass, multi-framework rebuild (working)

The interface now follows the studio UI specification: sound is the
source of all motion, one mapping everywhere (pitch class to a fixed
twelve-step hue wheel, level to brightness and size, band to fire-low and
ice-high warmth, transients to bursts and smoke, pan to placement,
harmony to kaleidoscope and color melt, gain to smoothed intensity,
silence to dim idle). Layout: transport with CPU, latency, history menu,
and swing; left browser with drag-in samples; three views of one project
(arrangement timeline with colored waveform and note clips and a glowing
playhead trail, session scenes with follow actions, patterns rack and
playlist); slide-up drawers for piano roll, mixer, effects rack, and
automation; mixer strips with faders, pan knobs, meters, sends, and bus
routing; rotary knobs throughout. Interaction animation: pad bursts,
note ignite, clip pulse, knob glow, ember recording room, TTS text
dissolving into glowing syllables that land as clips, publish burst with
provenance seal flash. Feed cards carry seeded cover art, waveform
players in the same mapping, avatars, and provenance seals. Safety:
flashes capped at three per second, reduced-motion and disable-flashing
in Settings only, system preference honored. The hosted cloud is live
and default; store delivery and payouts remain credential-gated.

The frontend is rebuilt as a full-power multi-framework app:
TypeScript strict everywhere, Svelte 5 shell and studio frame, React 19
islands for mixer strips, effects rack, and device chains, one shared
typed store between frameworks, Vite bundle with no runtime CDN
dependence, WebGL2/GLSL reactive field with fallbacks, AudioWorklet
engine thread. Project JSON compatibility is preserved across phases.
CI runs typecheck, tests, build, and brand scan, then deploys the built
output to GitHub Pages.
