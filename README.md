# Frozen In Flames: Ignition

Unified Music Creation Studio — create, collaborate, release, own.

A complete browser music studio by **Aries Drake Hilton (Frozen In Flames)**,
Lucid Triangulation Records. Create, collaborate, release, own — in one
product, assembled from his own estate of tools.

Live: https://frozen-in-flames.github.io/frozen-in-flames-ignition/

## The studio

- **Multitrack session** — drum, bass, keys, audio, and Aries TTS tracks;
  transport with BPM, key, mode, loop, metronome; timeline with playhead;
  per-track volume, pan, mute, solo; mixer strips. The whole interface
  reacts to the mix: ice and fire ambience driven by measured gain, with
  an intensity control and reduced-motion respect.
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
  bus: gain, three-band EQ, compressor, saturation, filter, doubler,
  delay, reverb, freeze sustain. Rack presets save and load. The module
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
  No recoupment. No debt. Ever.
- **Distribution delivery package** — one download carrying the mixdown,
  metadata, royalty splits, and provenance, ready for delivery intake.
  Store delivery itself requires distributor credentials held by the
  artist; the package and intake are real, that final step is never faked.
- **Feed** — published songs with likes and comments, local on device or
  public through your server.

## Cloud and collaboration

The repository ships a deployable server (`server/server.js`,
zero-dependency Node): accounts with hashed passwords and signed tokens,
project and content-addressed audio storage, a public feed with likes
and comments, a live collaboration room relay, and distribution package
intake. Run it anywhere you control, enter its address in the Cloud tab,
and the studio gains accounts, sync, public publishing, and live rooms
where edits stream to everyone present. Without a server, everything
works in local mode and says so. Peer-to-peer collaboration also works
with no server at all, through copy-paste connection codes.

Nothing is faked: there is no hosted cloud until the artist deploys the
server, and the product labels local versus connected state plainly.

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

- The live site is static. Accounts, cloud storage, public feed, and
  rooms activate when the included server is deployed and connected;
  until then the studio is local-first and labeled that way.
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

Zero-dependency static client, modular: `js/core.js` (pure logic shared
by browser and tests), `js/plugins.js` (insert registry and chain
builder), `js/engine.js` (graph, buses, sends, automation, instruments,
warp, audio-thread metering), `js/social.js` (cloud client, rooms, peer
link), `js/ui.js` (reactive interface), `js/tts.js` (voice model
loader), `js/app.js` (studio), `js/worklet.js` (audio thread processor).
Server: `server/server.js`. Served from the repository root with
`.nojekyll`. Continuous integration runs syntax checks, the full test
suite, and a brand scan on every push.

Tests: `npm test` — 22 unit tests (project model, history, automation,
routing, comping, latency, warp, patterns and playlist, piano tools,
plugin registry, distribution package, migration, royalties, provenance,
MIDI bytes, share round-trip, analysis, beatbox mapping) plus 13 server
integration tests against the real server (accounts, projects, audio by
hash, feed, likes, comments, collaboration relay, distribution intake).

## License

Code: Apache-2.0. Aries Hilton's voice model, corpus, and recordings
remain his property, rights reserved, per the aries-voice-tts
publication. Songs you make in the studio are yours.
