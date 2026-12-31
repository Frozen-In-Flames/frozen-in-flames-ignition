'use strict';
// Integration test: boots the real server on a scratch port and data dir.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.IGNITION_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ignition-test-'));
process.env.IGNITION_SECRET = 'test-secret';
const { createServer } = require('../server/server.js');
const C = require('../src/lib/core.ts').FIFCore;

async function main() {
  const server = createServer();
  await new Promise((r) => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port;
  let passed = 0;
  const ok = (name) => { passed++; console.log('ok -', name); };
  try {
    let res = await fetch(base + '/api/health');
    assert.strictEqual(res.status, 200); ok('health');

    res = await fetch(base + '/api/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'aries@example.com', password: 'long-enough-password', name: 'Aries Hilton' }),
    });
    assert.strictEqual(res.status, 201);
    const { token } = await res.json();
    assert.ok(token); ok('register issues token');

    res = await fetch(base + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'aries@example.com', password: 'wrong-password' }),
    });
    assert.strictEqual(res.status, 401); ok('wrong password rejected');

    const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
    const project = { id: 'proj-1', title: 'Frozen Test', bpm: 140, tracks: [] };
    res = await fetch(base + '/api/projects', { method: 'POST', headers: auth, body: JSON.stringify({ project }) });
    assert.strictEqual(res.status, 200); ok('cloud project save');
    res = await fetch(base + '/api/projects/proj-1', { headers: auth });
    assert.strictEqual((await res.json()).project.title, 'Frozen Test'); ok('cloud project load');

    res = await fetch(base + '/api/audio', { method: 'POST', headers: auth, body: Buffer.from('fake-wav-bytes') });
    const audio = await res.json();
    assert.ok(/^[a-f0-9]{64}$/.test(audio.hash)); ok('audio stored by hash');
    res = await fetch(base + '/api/audio/' + audio.hash);
    assert.strictEqual(await res.text(), 'fake-wav-bytes'); ok('audio served by hash');

    res = await fetch(base + '/api/feed', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ title: 'Frozen Test', bpm: 140, key: 'D', mode: 'minor', hash: 'abc123' }),
    });
    assert.strictEqual(res.status, 201);
    const entry = await res.json(); ok('publish to feed');
    res = await fetch(base + '/api/feed/' + entry.id + '/like', { method: 'POST', headers: auth, body: '{}' });
    assert.strictEqual((await res.json()).likes, 1); ok('like');
    res = await fetch(base + '/api/feed/' + entry.id + '/comment', {
      method: 'POST', headers: auth, body: JSON.stringify({ text: 'Frozen.' }),
    });
    assert.strictEqual((await res.json()).comments.length, 1); ok('comment');
    res = await fetch(base + '/api/feed');
    assert.strictEqual((await res.json()).feed.length, 1); ok('public feed read');

    // Collaboration relay: subscribe, post an op, receive it.
    const events = await fetch(base + '/api/rooms/test-room/events');
    const reader = events.body.getReader();
    const decoder = new TextDecoder();
    let received = '';
    const readUntil = (async () => {
      while (!received.includes('live-edit')) {
        const { value, done } = await reader.read();
        if (done) break;
        received += decoder.decode(value);
      }
    })();
    await new Promise((r) => setTimeout(r, 150));
    res = await fetch(base + '/api/rooms/test-room/ops', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'project', note: 'live-edit', from: 'Aries Hilton' }),
    });
    assert.ok((await res.json()).delivered >= 1);
    await Promise.race([readUntil, new Promise((r) => setTimeout(r, 3000))]);
    assert.ok(received.includes('live-edit'), 'op relayed over events stream');
    ok('collaboration relay syncs ops');
    reader.cancel().catch(() => {});

    res = await fetch(base + '/api/distribution/intake', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ kind: 'frozen-in-flames-distribution-package', title: 'Frozen Test', splits: [] }),
    });
    assert.strictEqual(res.status, 202);
    const intake = await res.json();
    assert.ok(intake.note.includes('credentials')); ok('distribution intake honest about credentials');


    // ---- Phase 3: versioned API ----
    res = await fetch(base + '/api/v1/health');
    const health = await res.json();
    assert.strictEqual(health.schemaVersion, 3);
    assert.deepStrictEqual(health.appliedMigrations,
      ['001_init', '002_profiles_video_signal', '003_ignition_cloud']);
    ok('migrations applied and reported');

    res = await fetch(base + '/api/v1/accounts/signup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'aries-hilton', passphrase: 'correct horse battery', displayName: 'Aries Hilton' }),
    });
    assert.strictEqual(res.status, 201);
    const acct = await res.json();
    assert.ok(acct.token && acct.user.handle === 'aries-hilton'); ok('handle signup issues bearer token');
    const auth1 = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + acct.token };

    res = await fetch(base + '/api/v1/accounts/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'aries-hilton', passphrase: 'wrong passphrase' }),
    });
    assert.strictEqual(res.status, 401); ok('wrong passphrase rejected');
    res = await fetch(base + '/api/v1/accounts/me', { headers: auth1 });
    assert.strictEqual((await res.json()).user.handle, 'aries-hilton'); ok('session resolves current user');
    res = await fetch(base + '/api/v1/projects');
    assert.strictEqual(res.status, 401); ok('guest cannot read cloud projects');

    const proj = C.starterProject();
    proj.id = 'proj-v1'; proj.title = 'Gate Open';
    for (let i = 0; i < 2; i++) {
      res = await fetch(base + '/api/v1/projects', {
        method: 'POST', headers: auth1,
        body: JSON.stringify({ id: proj.id, title: proj.title, bpm: proj.bpm, data: C.serializeProject(proj) }),
      });
      assert.strictEqual(res.status, 201);
    }
    res = await fetch(base + '/api/v1/projects/proj-v1/versions', { headers: auth1 });
    assert.strictEqual((await res.json()).versions.length, 2); ok('project saves append versions');
    res = await fetch(base + '/api/v1/projects/proj-v1/versions/1', { headers: auth1 });
    assert.strictEqual((await res.json()).version, 1); ok('single version load');

    res = await fetch(base + '/api/v1/blobs', {
      method: 'POST', headers: { Authorization: 'Bearer ' + acct.token, 'Content-Type': 'audio/wav' },
      body: Buffer.from('mix-wav-bytes'),
    });
    assert.strictEqual(res.status, 201);
    const blob = await res.json();
    assert.ok(/^[a-f0-9]{64}$/.test(blob.sha256)); ok('blob stored content-addressed');
    res = await fetch(base + '/api/v1/blobs/' + blob.sha256);
    assert.strictEqual(res.status, 403); ok('unpublished blob stays private');

    const packet = C.provenancePacket(proj, 'genesis');
    res = await fetch(base + '/api/v1/publish', {
      method: 'POST', headers: auth1,
      body: JSON.stringify({
        project: C.serializeProject(proj), audioSha256: blob.sha256,
        splits: [{ name: 'Aries Hilton', pct: 80 }, { name: 'Lucid Triangulation Records', pct: 20 }],
        packet: Object.assign({}, packet, { hash: 'deadbeef' }),
      }),
    });
    assert.strictEqual(res.status, 400); ok('tampered provenance packet refused');
    res = await fetch(base + '/api/v1/publish', {
      method: 'POST', headers: auth1,
      body: JSON.stringify({
        project: C.serializeProject(proj), audioSha256: blob.sha256,
        splits: [{ name: 'Aries Hilton', pct: 80 }, { name: 'Lucid Triangulation Records', pct: 20 }],
        packet,
      }),
    });
    assert.strictEqual(res.status, 201);
    const published = await res.json();
    assert.ok(published.id && published.releaseId && published.songUrl); ok('publish verifies packet, creates song and release');
    res = await fetch(base + '/api/v1/blobs/' + blob.sha256);
    assert.strictEqual(await res.text(), 'mix-wav-bytes'); ok('published blob is public');

    res = await fetch(base + '/api/v1/feed?q=gate&artist=aries-hilton');
    assert.strictEqual((await res.json()).feed.length, 1); ok('feed search and artist filter');
    res = await fetch(base + '/api/v1/feed?q=nomatch');
    assert.strictEqual((await res.json()).feed.length, 0); ok('feed search excludes non-matches');
    res = await fetch(base + '/api/v1/songs/' + published.id + '/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.strictEqual((await res.json()).plays, 1); ok('guest play counts');
    res = await fetch(base + '/api/v1/songs/' + published.id + '/like', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.strictEqual(res.status, 401); ok('guest cannot like');
    res = await fetch(base + '/api/v1/songs/' + published.id + '/like', { method: 'POST', headers: auth1, body: '{}' });
    assert.strictEqual((await res.json()).likes, 1); ok('account like toggles on');
    res = await fetch(base + '/api/v1/songs/' + published.id + '/comments', {
      method: 'POST', headers: auth1, body: JSON.stringify({ body: 'The gate is open.' }),
    });
    assert.strictEqual(res.status, 201); ok('account comment');
    res = await fetch(base + '/song/' + published.id);
    const page = await res.text();
    assert.ok(page.includes('Gate Open') && page.includes('<canvas')); ok('public song page with reactive canvas');

    // Second artist follows the first; profile lists songs.
    res = await fetch(base + '/api/v1/accounts/signup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'listener', passphrase: 'another passphrase', displayName: 'Listener' }),
    });
    const acct2 = await res.json();
    const auth2 = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + acct2.token };
    res = await fetch(base + '/api/v1/profiles/aries-hilton/follow', { method: 'POST', headers: auth2, body: JSON.stringify({ follow: true }) });
    assert.strictEqual((await res.json()).followers, 1); ok('follow');
    res = await fetch(base + '/api/v1/profiles/aries-hilton');
    const profile = await res.json();
    assert.strictEqual(profile.songs.length, 1);
    assert.strictEqual(profile.followers, 1); ok('profile page data with songs');
    res = await fetch(base + '/api/artists/aries-hilton');
    assert.strictEqual((await res.json()).artist.handle, 'aries-hilton'); ok('artist route parity');

    // Royalty ledger: 15 percent service share, withdrawal refusal.
    res = await fetch(base + '/api/v1/royalties/report', {
      method: 'POST', headers: auth1,
      body: JSON.stringify({ grossCents: 10000, source: 'test report', songId: published.id }),
    });
    const report = await res.json();
    assert.strictEqual(report.split.poolCents, 1500);
    assert.strictEqual(report.split.artistCents, 8500);
    assert.strictEqual(report.balanceCents, 8500); ok('earnings split at 15 percent service share');
    res = await fetch(base + '/api/v1/royalties/withdraw', {
      method: 'POST', headers: auth1, body: JSON.stringify({ amountCents: 9000 }),
    });
    assert.strictEqual(res.status, 400); ok('withdrawal beyond balance refused, never negative');
    res = await fetch(base + '/api/v1/royalties/withdraw', {
      method: 'POST', headers: auth1, body: JSON.stringify({ amountCents: 2000 }),
    });
    const wd = await res.json();
    assert.strictEqual(wd.balanceCents, 6500);
    assert.ok(wd.note.includes('nothing was sent')); ok('ledger withdrawal recorded, no money claimed sent');
    res = await fetch(base + '/api/v1/royalties', { headers: auth1 });
    const roy = await res.json();
    assert.strictEqual(roy.balanceCents, 6500);
    assert.strictEqual(roy.recoupmentCents, 0); ok('royalty dashboard reads server ledger');

    // Collaboration ops polling + signaling + video.
    res = await fetch(base + '/api/v1/rooms/night/ops', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: { kind: 'add', pitch: 60, start: 0 } }),
    });
    const opRow = await res.json();
    assert.ok(opRow.seq > 0); ok('collab op appended');
    res = await fetch(base + '/api/v1/rooms/night/ops?after=0');
    assert.strictEqual((await res.json()).ops.length, 1); ok('collab ops polling');
    res = await fetch(base + '/api/v1/signal', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: 'night', sender: 'aries-hilton', kind: 'offer', payload: { sdp: 'x' } }),
    });
    assert.strictEqual(res.status, 201); ok('signaling post');
    res = await fetch(base + '/api/v1/signal?room=night&after=0');
    assert.strictEqual((await res.json()).signals.length, 1); ok('signaling poll');
    res = await fetch(base + '/api/video', {
      method: 'POST', headers: { Authorization: 'Bearer ' + acct.token, 'Content-Type': 'video/webm' },
      body: Buffer.from('fake-video-bytes'),
    });
    const vid = await res.json();
    assert.ok(vid.id && vid.sha256); ok('video stored');
    res = await fetch(base + '/api/video/' + vid.id);
    assert.strictEqual(await res.text(), 'fake-video-bytes'); ok('video served');

    // CORS allowlist: unknown origin gets no allow header.
    res = await fetch(base + '/api/v1/health', { headers: { Origin: 'https://evil.example' } });
    assert.strictEqual(res.headers.get('access-control-allow-origin'), null); ok('cors allowlist refuses unknown origin');
    res = await fetch(base + '/api/v1/health', { headers: { Origin: 'https://frozen-in-flames.github.io' } });
    assert.strictEqual(res.headers.get('access-control-allow-origin'), 'https://frozen-in-flames.github.io');
    ok('cors allows the studio origin');

    console.log('\n' + passed + ' server tests passed');
  } finally {
    server.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
