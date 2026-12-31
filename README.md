# Frozen In Flames: Ignition

Unified Music Creation Studio — create, collaborate, release, own.

A complete browser music studio by **Aries Drake Hilton (Frozen In Flames)**,
Lucid Triangulation Records. Create, collaborate, release, own — in one
product, assembled from his own estate of tools.

Live: https://frozen-in-flames.github.io/frozen-in-flames-ignition/

## The studio

- **Design: sound is the source of all motion** — one mapping everywhere.
  Pitch class is a fixed twelve-step hue wheel; level and velocity are
  brightness, size, and glow; frequency band is warmth and position (fire
  lows, ice highs); transients burst and stir smoke; pan places particles
  left and right; harmony unfolds kaleidoscope symmetry and melts color on
  chord and key changes; low end breathes depth; smoothed gain is the only
  intensity dial, calm to vivid to full immersion; silence settles to a
  dim idle. There are no visual controls on screen: Settings holds only a
  reduced-motion option (the system preference is honored) and a
  disable-flashing option, with full-screen flashes capped at three per
  second. The full-bleed WebGL field (2D fallback) runs smoke, echo
  trails, and kaleidoscope behind the work, capped pixel ratio, paused
  when the tab hides.
- **Layout** — transport bar on top (play, stop, record, loop, metronome,
  BPM, time signature, key and scale, position, CPU and latency, undo and
  redo with a history menu, swing); browser on the left (instruments,
  Aries TTS, creative tools, effects, presets; drop audio files in to
  place samples); three views of one project in the center (arrangement
  timeline with colored track headers, arm/mute/solo, waveform and note
  clips, bar ruler, zoom, glowing playhead trail; session clip-launch
  scenes with follow actions; patterns channel rack and playlist); slide-up
  drawers below for piano roll, mixer, effects rack, and automation.
  Mixer channel strips carry faders, pan knobs, meters, reverb and delay
  sends, and bus routing; every knob drags, wheels, and keys with a value
  readout and glow ring. The phone layout collapses the browser to a
  sheet and keeps the timeline usable.
- **Undo and redo** — full project history, buttons and keyboard.
- **Patterns, playlist, session** — pattern length 1, 2, 4, or 8 bars;
  a channel rack holding every pattern; patterns placed on an
  arrangement playlist; session scenes launched live. Playback follows
  the active pattern, the playlist, or the launched scene.
- **808 sequencer** — sixteen steps per bar across eight synthesized
  voices (kick, snare, clap, hats, tom, rim, shaker), tap to program,
  hear each hit as you place it.
- **Piano roll** — scale-locked rows in the project key and mode, ghost
  notes from other tracks, velocity editing, slide notes that glide to
  the next pitch, and chord stamps (triad, seventh, ninth, suspended,
  power) written from the scale.
- **Automation** — draw volume, pan, saturation, and reverb lanes per
  track; they move in playback and in the exported mixdown.
- **Buses and sends** — group buses with their own Vocal Nine chain and
  insert rack; post-fader reverb and delay sends to shared returns.
- **Plugin rack** — reorderable, bypassable insert modules per track or
  bus: gain, three-band EQ, compressor, saturation, flame saturation
  (ember, blaze, inferno, cinder curves), filter, doubler, delay,
  reverb, freeze sustain, spectral freeze, pitch correction with
  doubling on the audio thread. Rack presets save and load. The module
  format is open (type, bypass, parameters, in order); external plugin
  loading is a documented future step.
- **Recording, punch-in, takes, comping** — microphone recording to a
  track; punch-in over a chosen bar range; every take kept; select the
  best region from each take and the comp plays as one vocal.
- **Latency compensation** — output and base latency measured from the
  audio device, manual calibration on top, recorded and punched clips
  shifted earlier by the measured amount, readout in the transport.
- **Clip warp** — fit any audio clip to bars with pitch-preserved
  granular time-stretch, or set rate directly.
- **Audio thread processor** — metering runs on the audio rendering
  thread where the browser supports it, with an honest labeled fallback
  to the analyser where it does not.
- **Vocal Nine chain** — gate, three-band EQ, compression, de-ess,
  saturation, doubler, reverb, delay, and freeze sustain on every track
  and bus, with presets: Clean, Vocal Nine, Frozen, Flames, Rage Crunk,
  Telephone.
- **Aries TTS** — type lyrics and they render in Aries Hilton's own voice
  model, synthesized on your device. Each render lands as two tracks the
  way he builds covers: one clean layer with no effect, one processed
  layer, on the Vocal Bus. Quantize trims silence, snaps to the bar, and
  time-stretches inside the quantize so phrases fit the rap grid.
  Emotion control changes speaking pace only, and says so.
- **Marxophone** — hammer-strike additive voice (saw, shimmer, chime,
  noise hammer transient, sweeping body filter, tube waveshaper) with
  microtonal tunings: 12/19/24/31 equal divisions, just intonation,
  and Pythagorean, selectable per note track.
- **Prompt starter** — describe the record; drums, 808 bass, and chords
  are programmed from the prompt, in key, reproducibly seeded.
- **Chord progressions** — theory-driven progressions in the project key
  and mode, written to bass and keys.
- **Beatbox to drums** — record or import a beatbox; onsets are detected,
  classified by band energy, and quantized into the drum pattern.
- **Pitch trainer** — live pitch, nearest note, and cents deviation from
  your microphone, measured by autocorrelation.
- **Mix and master** — master gain and compression, peak meter, spectrum,
  measured mix analysis (peak, RMS, crest, low-energy ratio) with
  suggestions derived from the measured values. No invented numbers.
- **Export** — WAV mixdown rendered offline through the same graph
  (arrangement, buses, sends, automation, comp), Standard MIDI File
  export, project JSON export and import, share links that carry the
  project.

## Publish, own, distribute

- **Publish with provenance** — a hash-chained proof-of-origin packet
  (SHA-256 over the project plus chain hash, timestamp, author) issued at
  publish time and kept with the song.
- **Visualizer** — audio-reactive ice-and-fire canvas driven by the live
  mix, recordable to video with the mix audio for sharing.
- **Royalty dashboard** — percentage splits paid from the first dollar.
  Service share is 15 percent. No recoupment. No debt. Ever. Connected
  to your server it reads the real ledger: releases, contracts, earnings
  reports, balance that can never go negative, and ledger withdrawals
  that record honestly and never claim money was sent.
- **Distribution delivery package** — one download carrying the mixdown,
  metadata, royalty splits, and provenance, ready for delivery intake.
  Store delivery itself requires distributor credentials held by the
  artist; the package and intake are real, that final step is never faked.
- **Feed** — modern music-app cards with seeded fire-and-ice cover art, an
  animated waveform player in the same pitch-color mapping, avatar and
  handle, provenance seal, plays, likes, and comments, search and artist
  filter, local on device or public through the live backend. Guests
  listen free; publishing, likes, comments, follows, and cloud saves
  need an account. Song view carries a reactive canvas and a shareable
  public song page on your server host. Artist profiles list songs and
  follower counts, with follow and unfollow.

## Cloud and collaboration

The repository ships a deployable server (`server/server.js`,
zero-dependency Node) implementing the versioned cloud contract in
`API.md`: handle and passphrase accounts with hashed passphrases and
bearer sessions, project saves that append versions, content-addressed
audio and video blobs, publish with server-side provenance verification,
public feed with search and artist filter, profiles and follows, public
song pages, a royalty ledger, collaboration rooms (socket relay, event
stream, polling), peer signaling, rate limits, and an origin allowlist.
The schema lives in `server/migrations` (three migrations, twenty-one
tables); the default embedded store mirrors it exactly, and
`DATABASE_URL` plus an operator-installed SQL driver switches to an
external SQL database via `scripts/migrate.js`. The client speaks the
contract through `js/fif-cloud.js`, queues saves offline, and flushes
when the network returns. The hosted cloud is live at
https://frozen-in-flames.apps.grok.bot and is the studio's default
endpoint: accounts, sync, public publishing, and live rooms work out of
the box. The address is configurable in the Cloud tab; clearing it falls
back to local mode on the device, labeled plainly. The same server also
runs anywhere the artist controls. Peer-to-peer collaboration also works
with no server at all, through copy-paste connection codes.

Nothing is faked: the product labels local versus connected state
plainly, and store delivery and payouts remain credential-gated.

## Assembled from the estate

| Studio surface | Estate origin |
|---|---|
| Browser studio, 808s, stem mixer, MIDI tooling | frozen-in-flames-studio |
| Vocal Nine nine-stage chain | fif-channel-strip |
| Live co-editing, MIDI import/export | collaborative-midi |
| Saturation and freeze sustain | frozen-in-flames-plugin, wave-grid-native |
| Beatbox onset transcription | beatboxing-to-midi |
| Pitch display and doubling | midi-vocal-trainer |
| Chord progressions | varitheory |
| Prompt-to-pattern starters | text-to-midi |
| Measured mix analysis | fif-ears |
| Percentage royalties, no recoupment | music-distribution-service |
| Proof-of-origin packet | provenance-ledger, frozen-in-flames-kindling |
| Audio-reactive visualizer | reactor |
| Catalog concepts | audio-ingestion-pipeline |
| Aries TTS voice model and browser synthesis | aries-voice-tts |

All estate repositories live under https://github.com/Frozen-In-Flames

## Honest limits

- The hosted cloud is live at https://frozen-in-flames.apps.grok.bot
  (health, feed, and the cloud client verified). The studio defaults to
  it; clearing the address in the Cloud tab returns to labeled local mode.
- Share links carry project structure and patterns; recorded audio moves
  through project export, cloud storage, and the saved-project store.
- Store delivery requires distributor credentials held by the artist.
  The delivery package and server intake are built; that credential step
  belongs to the artist.
- External plugin loading is future work; the internal rack format is
  open and documented in the product.
- The Aries TTS model downloads on first render (about 95 MB) from his
  voice publication, then the browser caches it. Synthesis is local;
  text never leaves the device.
- Gate and de-ess are musical approximations in the browser chain, tuned
  by preset, not studio hardware models.

## Engineering

Full-power multi-framework client, TypeScript strict everywhere,
bundled with Vite, no runtime CDN dependence. **Svelte 5** is the app
shell and studio frame (`src/App.svelte`: transport, browser, timeline,
drawers, feed). **React 19 islands** mount inside it for the mixer
channel strips, the Vocal Nine effects rack with device macro, and the
plugin device chains (`src/react/`), proving both frameworks in one
product. A shared typed store and event bus (`src/lib/store.ts`) carries
one project state between them; no duplicated copies. Typed modules:
`src/lib/core.ts` (pure logic shared by browser and tests),
`src/lib/plugins.ts` (insert registry and chain builder),
`src/lib/engine.ts` (Web Audio graph, buses, sends, automation,
instruments, warp, AudioWorklet metering), `src/lib/visuals.ts`
(WebGL2/GLSL reactive field with WebGL1 and 2D fallbacks, one
sound-to-sight mapping), `src/lib/fif-cloud.ts` (versioned cloud
client), `src/lib/social.ts` (cloud integration, rooms, peer link),
`src/lib/tts.ts` (voice model loader), `src/lib/studio.ts` (studio
controller), `public/audio-worklet.js` (audio thread processor).
Server: `server/server.js`, `server/store.js`,
`server/migrations/`, `scripts/migrate.js`. Contract: `API.md`.
Attribution: `NOTICE`. Status tracking: `ROADMAP.md`. The Vite build
deploys to GitHub Pages from CI. Continuous integration runs strict
typecheck, the full test suite, the production build, and a brand scan
on every push.

Tests: `npm test` — 34 unit tests (project model, history, automation,
routing, comping, latency, warp, patterns and playlist, piano tools,
plugin registry, distribution package, migration, royalties, provenance,
MIDI bytes, share round-trip, analysis, beatbox mapping) plus 47 server
integration tests against the real server (migrations, handle accounts
and sessions, project versions, content-addressed blobs, provenance
verification, feed search and artist filter, plays, likes, comments,
song page, profiles and follows, royalty ledger and withdrawal refusal,
collaboration ops and signaling, video, origin allowlist, legacy routes).

## License

Code: Apache-2.0. Aries Hilton's voice model, corpus, and recordings
remain his property, rights reserved, per the aries-voice-tts
publication. Songs you make in the studio are yours.
