'use strict';
// Integration test: boots the real server on a scratch port and data dir.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.IGNITION_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ignition-test-'));
process.env.IGNITION_SECRET = 'test-secret';
const { createServer } = require('../server/server.js');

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

    console.log('\n' + passed + ' server tests passed');
  } finally {
    server.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
