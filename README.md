# Frozen In Flames: Ignition

Unified Music Creation Studio — create, collaborate, release, own.

A complete browser music studio by **Aries Drake Hilton (Frozen In Flames)**,
Lucid Triangulation Records. Create, collaborate, release, own — in one
product, assembled from his own estate of tools.

Live: https://frozen-in-flames.github.io/frozen-in-flames-ignition/

## What is in the studio

- **Multitrack session** — drum, bass, keys, audio, and Aries TTS tracks;
  transport with BPM, key, mode, loop, metronome; timeline with playhead;
  per-track volume, pan, mute, solo; mixer strips.
- **808 sequencer** — four bars of sixteen steps across eight synthesized
  voices (kick, snare, clap, hats, tom, rim, shaker), tap to program,
  hear each hit as you place it.
- **Piano roll** — scale-locked rows in the project key and mode for bass
  and keys tracks.
- **Recording and import** — microphone recording to a track, audio file
  import, MIDI file import onto bass and keys.
- **Vocal Nine chain** — gate, three-band EQ, compression, de-ess,
  saturation, doubler, reverb, delay, and freeze sustain on every track,
  with presets: Clean, Vocal Nine, Frozen, Flames, Rage Crunk, Telephone.
- **Aries TTS** — type lyrics and they render in Aries Hilton's own voice
  model, synthesized on your device. Each render lands as two tracks the
  way he builds covers: one clean layer with no effect, one processed
  layer. Quantize trims silence, snaps to the bar, and time-stretches
  inside the quantize so phrases fit the rap grid.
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
- **Export** — WAV mixdown rendered offline, Standard MIDI File export,
  project JSON export and import, share links that carry the project.
- **Publish with provenance** — a hash-chained proof-of-origin packet
  (SHA-256 over the project plus chain hash, timestamp, author) issued at
  publish time and kept with the song.
- **Visualizer** — audio-reactive ice-and-fire canvas driven by the live
  mix, recordable to video with the mix audio for sharing.
- **Royalty dashboard** — percentage splits paid from the first dollar.
  No recoupment. No debt. Ever.
- **Feed** — published songs with likes and comments.
- **Projects** — save, open, delete; projects and recorded audio persist
  in the browser via IndexedDB. Local profile stored on device.

## Assembled from the estate

| Studio surface | Estate origin |
|---|---|
| Browser studio, 808s, stem mixer, MIDI tooling | frozen-in-flames-studio |
| Vocal Nine nine-stage chain | fif-channel-strip |
| Live co-editing entry, MIDI import/export | collaborative-midi |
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

## Honest limits, current phase

- Projects, recorded audio, profile, and the feed are stored **on this
  device** (IndexedDB and local storage). The feed is labeled local in
  the product until the cloud phase exists. Nothing is faked.
- Share links carry project structure and patterns; recorded audio moves
  through project export and the saved-project store, not the link.
- Live co-editing opens the estate co-editing surface; in-session
  peer editing inside Ignition is a later phase.
- The Aries TTS model downloads on first render (about 95 MB) from his
  voice publication, then the browser caches it. Synthesis is local;
  text never leaves the device.
- Gate and de-ess are musical approximations in the browser chain, tuned
  by preset, not studio hardware models.

## Cloud phase architecture

The next phase adds accounts, cloud project and audio storage, and a
public feed behind an API the static client already speaks in spirit:
project JSON as the document, audio blobs content-addressed by SHA-256,
provenance packets as the publish record, royalty splits as the payout
contract. The client stays zero-dependency and keeps working offline;
the backend adds identity, sync, discovery, and distribution delivery
without changing who owns the work.

## Engineering

Zero-dependency static application: `index.html`, `css/studio.css`,
`js/core.js` (pure logic, shared by browser and tests), `js/tts.js`
(voice model loader), `js/app.js` (studio). Served from the repository
root with `.nojekyll`.

Tests: `node tests/core.test.js` — project model, genre routing,
progression scale-lock, quantize and fit-rate math, silence trim,
royalty splits, provenance chaining, MIDI export bytes, share-link
round-trip, measured analysis, beatbox onset mapping.

## License

Code: Apache-2.0. Aries Hilton's voice model, corpus, and recordings
remain his property, rights reserved, per the aries-voice-tts
publication. Songs you make in the studio are yours.
