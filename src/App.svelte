<script lang="ts">
  // Frozen In Flames: Ignition — Svelte 5 studio shell.
  // Transport, browser, timeline, drawers, and feed live here;
  // React islands mount inside for the mixer and effects rack.
  import { onMount } from 'svelte';
  import { initStudio } from './lib/studio';
  import { mountReactIslands } from './react/mount';

  onMount(() => {
    initStudio();
    mountReactIslands();
  });
</script>

<canvas id="bgCanvas" aria-hidden="true"></canvas>
<canvas id="burstCanvas" aria-hidden="true"></canvas>
<header id="topbar">
  <div class="brand">
    <div class="brand-mark" aria-hidden="true"><span class="ice">❄</span><span class="flame">🔥</span></div>
    <div>
      <h1>Frozen In Flames <span>Ignition</span></h1>
      <p>Create · Collaborate · Release · Own</p>
    </div>
  </div>
  <div class="top-actions">
    <input id="projectTitle" aria-label="Project title" value="Untitled Frozen Session">
    <button id="btnUndo" class="btn ghost" aria-label="Undo (Ctrl Z)">↩ Undo</button>
    <button id="btnHistory" class="btn ghost" aria-label="History menu">History ▾</button>
    <button id="btnRedo" class="btn ghost" aria-label="Redo (Ctrl Shift Z)">↪ Redo</button>
    <button id="btnProjects" class="btn ghost">Projects</button>
    <button id="btnShare" class="btn ghost">Share</button>
    <button id="btnPublishTop" class="btn primary">Publish</button>
    <button id="btnBrowser" class="btn ghost" aria-label="Toggle instrument browser">☰ Browser</button>
    <button id="btnSettings" class="btn ghost" aria-label="Settings">⚙ Settings</button>
    <button id="btnProfile" class="btn ghost" aria-label="Local profile">👤</button>
  </div>
</header>

<section id="transport" aria-label="Transport">
  <button id="btnPlay" class="btn play" aria-label="Play or pause (Space)">▶</button>
  <button id="btnStop" class="btn" aria-label="Stop">■</button>
  <button id="btnRecord" class="btn rec" aria-label="Record microphone to selected audio track">● Rec</button>
  <label>BPM <input id="bpm" type="number" min="40" max="240" value="140"></label>
  <label>Key
    <select id="keySel" aria-label="Key"></select>
  </label>
  <label>Mode
    <select id="modeSel" aria-label="Mode">
      <option>minor</option><option>major</option><option>dorian</option>
      <option>phrygian</option><option>mixolydian</option><option>harmonicMinor</option>
    </select>
  </label>
  <label class="check"><input id="loopChk" type="checkbox" checked> Loop</label>
  <label>Pattern bars
    <select id="patternBars" aria-label="Pattern length in bars">
      <option value="1">1</option><option value="2">2</option>
      <option value="4" selected>4</option><option value="8">8</option>
    </select>
  </label>
  <label>Play
    <select id="playMode" aria-label="Playback mode">
      <option value="pattern">Pattern</option>
      <option value="arrangement">Arrangement</option>
      <option value="session">Session</option>
    </select>
  </label>
  <span id="latencyReadout" class="status" title="Measured output latency plus manual calibration">Latency —</span>
  <span id="cpuReadout" class="status" title="Interface frame load">CPU —</span>
  <label>Swing <input id="swingRange" type="range" min="0" max="0.6" step="0.01" value="0" aria-label="Swing amount"></label>
  <label>Time
    <select id="timeSig" aria-label="Time signature">
      <option value="4/4" selected>4/4</option><option value="3/4">3/4</option><option value="6/8">6/8</option><option value="5/4">5/4</option>
    </select>
  </label>
  <label class="check"><input id="metroChk" type="checkbox"> Metronome</label>
  <div id="position" aria-live="off">Bar 1 · Beat 1</div>
  <div class="master-meter" aria-label="Master level">
    <canvas id="meterCanvas" width="120" height="14"></canvas>
    <span id="peakLabel">-∞ dB</span>
  </div>
</section>

<main id="studio">
  <aside id="browser" aria-label="Instrument browser">
    <div class="browser-head">
      <h2>Browser</h2>
      <input id="browserSearch" placeholder="Search instruments, effects, presets" aria-label="Search browser">
    </div>
    <div id="browserList"></div>
  </aside>
  <div id="centerCol">
  <section id="tracksPane" aria-label="Timeline">
    <div class="view-switch" role="tablist" aria-label="Project views">
      <button data-view="arrangement" class="active">Arrangement</button>
      <button data-view="session">Session</button>
      <button data-view="patterns">Patterns</button>
      <span class="view-note">Three views, one project</span>
    </div>
    <div class="pane-head">
      <h2>Timeline</h2>
      <div class="add-track">
        <button class="btn small" data-add="drums">+ Drums</button>
        <button class="btn small" data-add="bass">+ Bass</button>
        <button class="btn small" data-add="keys">+ Keys</button>
        <button class="btn small" data-add="marxophone">+ Marxophone</button>
        <button class="btn small" data-add="audio">+ Audio</button>
        <button class="btn small" data-add="tts">+ Aries TTS</button>
      </div>
      <div class="zoom-ctl" role="group" aria-label="Timeline zoom">
        <button id="btnZoomOut" class="btn small ghost" aria-label="Zoom out">−</button>
        <span id="zoomLabel">100%</span>
        <button id="btnZoomIn" class="btn small ghost" aria-label="Zoom in">+</button>
      </div>
    </div>
    <div id="timelineWrap">
      <div id="rulerRow"><div class="ruler-spacer"></div><div id="rulerScroll"><div id="ruler"></div></div></div>
      <div id="timelineBody">
        <div id="trackList" aria-label="Track headers"></div>
        <div id="laneScroll">
          <div id="laneContent">
            <div id="playheadTrail" aria-hidden="true"></div>
            <div id="playhead"></div>
            <div id="clipLanes"></div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section id="editorPane" aria-label="Editor">
    <div class="drawer-bar" aria-label="Editor drawers">
      <button data-drawer="piano">🎹 Piano roll</button>
      <button data-drawer="mixer">🎚️ Mixer</button>
      <button data-drawer="plugins">🧩 Effects rack</button>
      <button data-drawer="automation">📈 Automation</button>
    </div>
    <nav id="editorTabs" role="tablist">
      <button role="tab" data-tab="sequencer" class="active">Sequencer</button>
      <button role="tab" data-tab="arrange">Arrange</button>
      <button role="tab" data-tab="automation">Automation</button>
      <button role="tab" data-tab="takes">Takes</button>
      <button role="tab" data-tab="plugins">Plugins</button>
      <button role="tab" data-tab="piano">Piano Roll</button>
      <button role="tab" data-tab="vocal">Vocal Nine</button>
      <button role="tab" data-tab="tts">Aries TTS</button>
      <button role="tab" data-tab="create">Create</button>
      <button role="tab" data-tab="mix">Mix &amp; Master</button>
      <button role="tab" data-tab="publish">Publish &amp; Own</button>
      <button role="tab" data-tab="feed">Feed</button>
      <button role="tab" data-tab="cloud">Cloud</button>
    </nav>

    <div class="tab-page active" id="tab-sequencer">
      <p class="hint">Tap steps to program the selected drum track. Pattern length is set in the transport. The channel rack below holds every pattern; place patterns on the playlist in Arrange, or launch scenes live in Session play mode.</p>
      <div id="stepGrid"></div>
      <div class="row wrap">
        <button id="btnClearPattern" class="btn small ghost">Clear pattern</button>
        <button id="btnHumanize" class="btn small ghost">Humanize velocities</button>
        <button id="btnNewPattern" class="btn small">+ Pattern</button>
        <button id="btnDuplicatePattern" class="btn small ghost">Duplicate pattern</button>
      </div>
      <h3>Channel rack</h3>
      <div id="channelRack" class="rack"></div>
    </div>

    <div class="tab-page" id="tab-piano">
      <p class="hint">Selected bass or keys track. Tap a cell to place a note; tap again to remove. Ghost notes from other tracks show faint. Slide mode glides to the next note you tap. Chord stamp writes a full chord from the scale.</p>
      <div class="row wrap">
        <label>Tuning <select id="tuningSel" aria-label="Microtonal tuning"></select></label>
        <label>Velocity <input id="noteVelocity" type="range" min="0.1" max="1" step="0.05" value="0.85" aria-label="Note velocity"></label>
        <label class="check"><input id="slideMode" type="checkbox"> Slide to next note</label>
        <label>Chord
          <select id="chordKind" aria-label="Chord kind">
            <option value="">Single note</option><option value="triad">Triad</option>
            <option value="seventh">Seventh</option><option value="ninth">Ninth</option>
            <option value="sus">Suspended</option><option value="power">Power</option>
          </select>
        </label>
        <label>Note length
          <select id="noteLen" aria-label="Note length in steps">
            <option value="2">2 steps</option><option value="4" selected>4 steps</option>
            <option value="8">8 steps</option><option value="16">1 bar</option>
          </select>
        </label>
      </div>
      <div class="row wrap">
        <button id="btnStrum" class="btn small ghost">Strum chords</button>
        <button id="btnArp" class="btn small ghost">Arpeggiate</button>
        <button id="btnQuantize" class="btn small ghost">Quick quantize</button>
      </div>
      <div id="pianoGrid"></div>
    </div>


    <div class="tab-page" id="tab-arrange">
      <h3>Playlist</h3>
      <p class="hint">Place patterns along the arrangement timeline. Switch Play to Arrangement in the transport and the song follows the playlist bar by bar.</p>
      <div id="playlistGrid"></div>
      <div class="row wrap">
        <label>Pattern <select id="placePattern" aria-label="Pattern to place"></select></label>
        <label>Start bar <input id="placeStart" type="number" min="1" max="32" value="1"></label>
        <label>Length bars <input id="placeBars" type="number" min="1" max="32" value="4"></label>
        <button id="btnPlace" class="btn primary">Place on playlist</button>
      </div>
      <h3>Session scenes</h3>
      <p class="hint">Launch scenes live. In Session play mode the launched scene pattern loops until you launch another.</p>
      <div id="sceneGrid" class="rack"></div>
      <div class="row wrap">
        <button id="btnNewScene" class="btn small">+ Scene from active pattern</button>
        <label>Follow action
          <select id="followAction" aria-label="Session follow action">
            <option value="repeat">Repeat scene</option>
            <option value="next">Next scene</option>
            <option value="stop">Stop after scene</option>
          </select>
        </label>
      </div>
    </div>

    <div class="tab-page" id="tab-automation">
      <p class="hint">Draw automation for the selected track. Click the lane to add a point, click a point to remove it. Volume, pan, saturation, and reverb move in playback and in the exported mixdown.</p>
      <div class="row wrap">
        <label>Parameter
          <select id="autoParam" aria-label="Automation parameter">
            <option value="volume">Volume</option><option value="pan">Pan</option>
            <option value="saturation">Saturation</option><option value="reverb">Reverb</option>
          </select>
        </label>
        <button id="btnClearAuto" class="btn small ghost">Clear lane</button>
      </div>
      <canvas id="autoCanvas" width="900" height="220" aria-label="Automation lane"></canvas>
      <p id="autoReadout" class="status"></p>
    </div>

    <div class="tab-page" id="tab-takes">
      <p class="hint">Punch-in recording on the selected audio track: set the punch range, arm, and the take lands exactly in the range with latency compensation applied. Select the best region from each take to comp the final vocal.</p>
      <div class="row wrap">
        <label>Punch in bar <input id="punchIn" type="number" min="1" max="32" value="1"></label>
        <label>Punch out bar <input id="punchOut" type="number" min="2" max="33" value="3"></label>
        <button id="btnPunch" class="btn rec">● Punch record</button>
        <label>Manual latency ms <input id="latencyMs" type="number" min="-200" max="500" value="0"></label>
        <button id="btnLatency" class="btn ghost">Measure latency</button>
      </div>
      <p id="latencyDetail" class="status"></p>
      <h3>Takes on selected track</h3>
      <div id="takeList"></div>
      <h3>Clip warp</h3>
      <p class="hint">Fit any audio clip to bars with pitch-preserved granular time-stretch, or set its rate directly.</p>
      <div id="warpList"></div>
    </div>

    <div class="tab-page" id="tab-plugins">
      <p class="hint">Insert rack on the selected track or bus. Add modules, reorder them, bypass them, tune them. Presets save your rack. The module format is open: type, bypass, parameters, in order.</p>
      <div class="row wrap">
        <label>Rack target <select id="rackTarget" aria-label="Rack target"></select></label>
        <label>Module <select id="pluginType" aria-label="Plugin module type"></select></label>
        <button id="btnAddPlugin" class="btn primary">Add module</button>
        <button id="btnSaveRackPreset" class="btn ghost">Save rack preset</button>
        <select id="rackPreset" aria-label="Rack preset"></select>
        <button id="btnLoadRackPreset" class="btn ghost">Load preset</button>
      </div>
            <div id="rackReact"></div>
      <p id="workletStatus" class="status">Audio thread processor loads with the first playback.</p>
    </div>

    <div class="tab-page" id="tab-vocal">
      <p class="hint">Vocal Nine chain on the selected track: gate, three-band EQ, compression, de-ess, saturation, doubler, reverb, delay, freeze sustain.</p>
      <div class="row" id="presetRow"></div>
      <div id="effectsReact"></div>
    </div>

    <div class="tab-page" id="tab-tts">
      <p class="hint">Type lyrics. They render in Aries Hilton's own TTS voice, on your device, then land as two tracks the way he builds covers: one clean layer with no effect, one processed layer. Quantize trims silence, snaps to the bar, and time-stretches inside the quantize so phrases fit the rap grid.</p>
      <textarea id="ttsText" rows="4" aria-label="Lyrics for Aries TTS">Frozen in flames, I built this from nothing. Every bar is mine, every sound is mine.</textarea>
      <div class="row wrap">
        <label>Fit to bars
          <select id="ttsBars"><option value="0">Natural length</option><option value="1">1 bar</option><option value="2" selected>2 bars</option><option value="4">4 bars</option></select>
        </label>
        <label>Start bar <input id="ttsStartBar" type="number" min="1" max="4" value="1"></label>
        <label>Emotion (speaking pace) <select id="ttsEmotion" aria-label="TTS emotion"></select></label>
        <label>Speed <input id="ttsSpeed" type="range" min="0.7" max="1.4" step="0.05" value="1"></label>
        <button id="btnTtsRender" class="btn primary">Render into tracks</button>
      </div>
      <p id="ttsStatus" class="status">Voice model loads on first render (about 95 MB, then cached by your browser). Nothing leaves your device.</p>
    </div>

    <div class="tab-page" id="tab-create">
      <div class="cards">
        <div class="card">
          <h3>Prompt starter</h3>
          <p>Describe the record. Drums, 808 bass, and chords are programmed from the prompt, in key.</p>
          <input id="promptInput" placeholder="dark rage trap with sliding 808s" aria-label="Genre prompt">
          <button id="btnPrompt" class="btn primary">Generate starter</button>
        </div>
        <div class="card">
          <h3>Chord progression</h3>
          <p>VariTheory progression in the project key and mode, written to bass and keys.</p>
          <button id="btnChords" class="btn">New progression</button>
          <p id="chordReadout" class="status"></p>
        </div>
        <div class="card">
          <h3>Beatbox to drums</h3>
          <p>Record or import a beatbox. Onsets are detected, classified by band energy, quantized to the grid.</p>
          <div class="row">
            <button id="btnBeatboxRec" class="btn">● Record 4 bars</button>
            <label class="btn ghost file-btn">Import<input id="beatboxFile" type="file" accept="audio/*" hidden></label>
          </div>
          <p id="beatboxStatus" class="status"></p>
        </div>
        <div class="card">
          <h3>Pitch trainer</h3>
          <p>Sing or hum. Live pitch, nearest note, and cents deviation, measured from your microphone.</p>
          <button id="btnPitch" class="btn">Start pitch display</button>
          <p id="pitchReadout" class="status big">—</p>
        </div>
        <div class="card">
          <h3>Import</h3>
          <p>Audio lands on the selected audio track. MIDI notes land on bass and keys.</p>
          <div class="row">
            <label class="btn ghost file-btn">Audio file<input id="audioFile" type="file" accept="audio/*" hidden></label>
            <label class="btn ghost file-btn">MIDI file<input id="midiFile" type="file" accept=".mid,.midi" hidden></label>
          </div>
        </div>
        <div class="card">
          <h3>Collaborate</h3>
          <p>Share this project as a link, or open the live co-editing piano roll where peers edit one pattern together over peer-to-peer channels.</p>
          <div class="row">
            <button id="btnShare2" class="btn">Copy share link</button>
            <a class="btn ghost" href="https://frozen-in-flames.github.io/collaborative-midi/" target="_blank" rel="noopener">Live co-editing</a>
          </div>
        </div>
      </div>
    </div>

    <div class="tab-page" id="tab-mix">
      <p class="hint">Channel strips, buses, and sends live in the mixer dock below the studio. Route tracks to a bus with its own Vocal Nine chain and insert rack; sends feed shared reverb and delay returns after the fader.</p>
      <h3>Master &amp; analysis</h3>
      <div class="row wrap">
        <button id="btnAnalyze" class="btn">Analyze mixdown</button>
        <button id="btnExportWav" class="btn primary">Export WAV</button>
        <button id="btnExportMidi" class="btn">Export MIDI</button>
        <button id="btnExportStems" class="btn ghost">Export stems</button>
      </div>
      <canvas id="spectrum" width="640" height="120" aria-label="Spectrum"></canvas>
      <div id="analysisOut" class="status"></div>
    </div>

    <div class="tab-page" id="tab-publish">
      <div class="cards">
        <div class="card">
          <h3>Provenance packet</h3>
          <p>Proof of origin: a hash-chained packet over the project and its audio, timestamped, authored by you. Keep it with the song forever.</p>
          <button id="btnProvenance" class="btn primary">Publish with provenance</button>
          <pre id="provenanceOut" class="packet"></pre>
        </div>
        <div class="card">
          <h3>Visualizer</h3>
          <p>Audio-reactive ice and fire, rendered from the live mix. Record it as video for sharing.</p>
          <canvas id="visualizer" width="640" height="300"></canvas>
          <div class="row">
            <button id="btnVizRecord" class="btn">● Record visualizer</button>
            <a id="vizDownload" class="btn ghost" hidden download="frozen-visualizer.webm">Download video</a>
          </div>
        </div>
        <div class="card">
          <h3>Royalty dashboard</h3>
          <p>Percentage royalties. No recoupment. No debt. Ever. Enter gross and splits; every share is paid from the first dollar.</p>
          <label>Gross revenue $ <input id="royaltyGross" type="number" value="1000" min="0"></label>
          <div id="splitRows"></div>
          <button id="btnAddSplit" class="btn small ghost">+ Split</button>
          <div id="royaltyOut" class="status"></div>
          <p class="hint">Service share is 15 percent. No recoupment, no debt, balance never negative. Connected to your server, this dashboard reads the real ledger; withdrawals record in the ledger and never claim money was sent.</p>
          <div class="row wrap">
            <button id="btnRoyaltyLedger" class="btn small">Load server ledger</button>
            <label>Report gross $ <input id="earnGross" type="number" min="0" step="0.01" value="0"></label>
            <button id="btnReportEarn" class="btn small ghost">Report earnings</button>
            <label>Withdraw $ <input id="withdrawAmt" type="number" min="0" step="0.01" value="0"></label>
            <button id="btnWithdraw" class="btn small ghost">Record withdrawal</button>
          </div>
          <div id="ledgerOut" class="status"></div>
        </div>
      </div>
    </div>

    <div class="tab-page" id="tab-feed">
      <p class="hint">Guests listen free. Publishing, likes, comments, and cloud saves need an account on your server. In local mode this feed lives on your device.</p>
      <div class="row wrap">
        <label>Search <input id="feedSearch" placeholder="title or artist" aria-label="Search feed"></label>
        <label>Artist <input id="feedArtist" placeholder="@handle" aria-label="Filter by artist"></label>
        <button id="btnFeedSearch" class="btn small primary">Search</button>
        <button id="btnFeedClear" class="btn small ghost">Clear</button>
      </div>
      <div id="songView" hidden>
        <h3 id="songTitle"></h3>
        <p class="meta" id="songMeta"></p>
        <canvas id="songCanvas" width="640" height="260" aria-label="Song visualizer"></canvas>
        <audio id="songPlayer" controls style="width:100%"></audio>
        <div class="row wrap">
          <button id="btnSongClose" class="btn small ghost">Back to feed</button>
          <a id="songPageLink" class="btn small" target="_blank" rel="noopener" hidden>Open public song page</a>
          <button id="btnSongArtist" class="btn small ghost">Artist profile</button>
        </div>
        <div id="songComments"></div>
      </div>
      <div id="profileView" hidden>
        <h3 id="profileTitle"></h3>
        <p class="meta" id="profileMeta"></p>
        <div class="row wrap">
          <button id="btnFollow" class="btn small primary">Follow</button>
          <button id="btnProfileClose" class="btn small ghost">Back to feed</button>
        </div>
        <div id="profileSongs"></div>
      </div>
      <div id="feedList"></div>
    </div>

    <div class="tab-page" id="tab-cloud">
      <p class="hint" id="cloudMode">Connected to the live Ignition backend by default for accounts, sync, public feed, live rooms, and distribution intake. Clear the server address and connect to fall back to local mode on this device.</p>
      <div class="cards">
        <div class="card">
          <h3>Server</h3>
          <label>Server address <input id="cloudEndpoint" placeholder="https://your-server.example" aria-label="Server address"></label>
          <div class="row wrap">
            <button id="btnCloudSave" class="btn primary">Connect</button>
            <button id="btnCloudHealth" class="btn ghost">Check server</button>
          </div>
          <p id="cloudStatus" class="status"></p>
        </div>
        <div class="card">
          <h3>Account</h3>
          <label>Display name <input id="acctName" aria-label="Display name"></label>
          <label>Handle <input id="acctEmail" placeholder="@yourhandle" aria-label="Account handle"></label>
          <label>Passphrase <input id="acctPassword" type="password" aria-label="Account passphrase"></label>
          <p class="hint">Handle and passphrase accounts. The public feed never needs private sign-in; guests listen, artists publish.</p>
          <div class="row wrap">
            <button id="btnRegister" class="btn primary">Create account</button>
            <button id="btnLogin" class="btn">Sign in</button>
            <button id="btnLogout" class="btn ghost">Sign out</button>
          </div>
          <p id="acctStatus" class="status"></p>
        </div>
        <div class="card">
          <h3>Cloud projects</h3>
          <div class="row wrap">
            <button id="btnCloudSaveProject" class="btn primary">Save to cloud</button>
            <button id="btnCloudList" class="btn ghost">List cloud projects</button>
          </div>
          <div id="cloudProjectList"></div>
        </div>
        <div class="card">
          <h3>Live room</h3>
          <p>Everyone in the room hears edits as they happen: patterns, notes, mixer, transport settings.</p>
          <label>Room <input id="roomId" value="frozen-room" aria-label="Room name"></label>
          <div class="row wrap">
            <button id="btnJoinRoom" class="btn primary">Join room</button>
            <button id="btnLeaveRoom" class="btn ghost">Leave</button>
          </div>
          <p id="roomStatus" class="status"></p>
        </div>
        <div class="card">
          <h3>Peer link, no server</h3>
          <p>Host creates a code, sends it to a collaborator, they answer with a code back. Edits sync peer to peer.</p>
          <div class="row wrap">
            <button id="btnPeerHost" class="btn">Host: create code</button>
            <button id="btnPeerJoin" class="btn ghost">Join with code</button>
          </div>
          <textarea id="peerCode" rows="3" aria-label="Peer connection code" placeholder="Connection code appears here"></textarea>
          <div class="row wrap">
            <button id="btnPeerAccept" class="btn small">Accept answer code</button>
          </div>
          <p id="peerStatus" class="status"></p>
        </div>
        <div class="card">
          <h3>Distribution delivery</h3>
          <p>Build the delivery package: mixdown reference, metadata, royalty splits, provenance. Send it to your server intake or download it. Store delivery itself uses distributor credentials you hold; nothing here fakes that step.</p>
          <div class="row wrap">
            <button id="btnDistPackage" class="btn primary">Download delivery package</button>
            <button id="btnDistIntake" class="btn ghost">Send to server intake</button>
          </div>
          <p id="distStatus" class="status"></p>
        </div>
      </div>
    </div>
  </section>
  </div>
</main>

<section id="mixerDock" aria-label="Mixer">
  <div class="dock-head">
    <h2>Mixer</h2>
    <button id="btnDockToggle" class="btn small ghost" aria-label="Collapse mixer">▾</button>
    <label class="dock-master">Master
      <input id="masterGain" type="range" min="0" max="1.5" step="0.01" value="0.9" aria-label="Master gain">
    </label>
    <button id="btnAddBus" class="btn small">+ Bus</button>
  </div>
  <div id="dockBody">
    <div id="mixer"></div>
    <div id="busMixer"></div>
  </div>
</section>

<div id="drawer" hidden role="dialog" aria-label="Projects">
  <div class="drawer-head">
    <h2>Projects</h2>
    <button id="btnCloseDrawer" class="btn ghost">✕</button>
  </div>
  <div class="row wrap">
    <button id="btnNewProject" class="btn">New project</button>
    <button id="btnSaveProject" class="btn primary">Save</button>
    <button id="btnExportProject" class="btn ghost">Export JSON</button>
    <label class="btn ghost file-btn">Import JSON<input id="projectFile" type="file" accept=".json" hidden></label>
  </div>
  <p class="status">Projects and recorded audio are stored in this browser (IndexedDB). Export JSON to move a project anywhere.</p>
  <div id="projectList"></div>
  <div id="profileBox">
    <h3>Local profile</h3>
    <label>Name <input id="profileName" value="Aries Hilton"></label>
    <label>Color <input id="profileColor" type="color" value="#47c2ff"></label>
    <p class="status">Stored on this device. Cloud accounts live in the Cloud tab when your server is connected; your work is yours either way.</p>
  </div>
</div>

<div id="settingsDrawer" hidden role="dialog" aria-label="Settings">
  <div class="drawer-head">
    <h2>Settings</h2>
    <button id="btnCloseSettings" class="btn ghost">✕</button>
  </div>
  <p class="status">The visuals are driven by the sound itself: gain sets the intensity, lows burn fire, highs freeze ice. There are no visual controls on screen. These two accessibility options are the only visual settings.</p>
  <label class="setting-row"><input id="setReducedMotion" type="checkbox"> Reduced motion
    <span>Calms the room: no bursts, no smoke stirring, intensity held low.</span></label>
  <label class="setting-row"><input id="setDisableFlashing" type="checkbox"> Disable flashing
    <span>Caps how fast and how bright the room can change.</span></label>
</div>

<div id="historyMenu" hidden role="menu" aria-label="History"></div>
<div id="syllableLayer" aria-hidden="true"></div>
<div id="toast" role="status" aria-live="polite"></div>

<footer>
  <p>Frozen In Flames: Ignition by Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records. Your songs, your voice, your ownership.</p>
</footer>
