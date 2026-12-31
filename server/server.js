// Frozen In Flames: Ignition — deployable server (zero dependencies).
// Versioned cloud API at /api/v1 plus the phase-2 routes, public song
// pages at /song/:id, collaboration relay (socket, event stream, polling),
// signaling, royalty ledger. Runs anywhere the artist controls; hosted
// cloud, store delivery, and payouts need the artist's own credentials
// and are never faked here. By Aries Drake Hilton (Frozen In Flames).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createStore, databaseConfig } = require('./store');

const PORT = process.env.PORT || 8787;
const SERVICE_RATE_BPS = 1500; // 15 percent service share, no recoupment
const MAX_WAV_BYTES = 16 * 1024 * 1024;
const MAX_PROJECT_BYTES = 1.5 * 1024 * 1024;
const SESSION_DAYS = 30;

const CORS_ALLOWED = new Set([
  'https://frozen-in-flames.github.io',
  'http://localhost:43123', 'http://127.0.0.1:43123',
  'http://localhost:4173', 'http://127.0.0.1:4173',
  'http://localhost:8080', 'http://127.0.0.1:8080',
  'http://localhost:8787', 'http://127.0.0.1:8787',
]);
function corsOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null;
  if (CORS_ALLOWED.has(origin)) return origin;
  try {
    const u = new URL(origin);
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return origin;
  } catch (e) { return null; }
  return null;
}
function corsHeaders(req) {
  const origin = corsOrigin(req);
  if (!origin) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Fif-Sha256',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

// Rate limits: auth 20/min per address, other calls 120/min.
const hits = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) { hits.set(key, recent); return false; }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) {
    for (const [k, stamps] of hits) {
      if (!stamps.some((t) => now - t < windowMs)) hits.delete(k);
    }
  }
  return true;
}
function clientKey(req) {
  const fwd = (req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || 'local';
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}
function sha256(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function canonical(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return '[' + obj.map(canonical).join(',') + ']';
  return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
}
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return ('0000000' + (h >>> 0).toString(16)).slice(-8);
}
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// Recompute the Ignition provenance packet exactly as the client does and
// verify the hash chain link.
function verifyPacket(project, packet) {
  if (!project || !packet || !packet.hash) return { ok: false, error: 'provenance packet required' };
  const body = {
    title: project.title, author: project.author, bpm: project.bpm,
    key: NOTE_NAMES[project.key], mode: project.mode,
    tracks: (project.tracks || []).map((t) => ({ name: t.name, type: t.type })),
    createdAt: project.createdAt, publishedAt: packet.publishedAt,
    previousHash: packet.previousHash || 'genesis',
  };
  const hash = fnv1a(canonical(body));
  if (hash !== packet.hash) return { ok: false, error: 'provenance packet hash mismatch' };
  const projectSha256 = sha256(canonical(project) + packet.hash);
  return { ok: true, packet: Object.assign({}, body, { hash }), projectSha256 };
}
function serviceSplitCents(grossCents, rateBps) {
  const rate = rateBps == null ? SERVICE_RATE_BPS : rateBps;
  if (!Number.isInteger(grossCents) || grossCents < 0) throw new Error('gross earnings cannot be negative');
  if (!Number.isInteger(rate) || rate < 1000 || rate > 2000) throw new Error('service rate outside the founding band (10 to 20 percent)');
  const poolCents = Math.floor((grossCents * rate + 5000) / 10000);
  return { grossCents, poolCents, artistCents: grossCents - poolCents, recoupmentCents: 0, debtCents: 0 };
}

function createServer(options) {
  const store = createStore(options && options.dataDir);
  const rooms = new Map(); // roomId -> Set<res> event streams
  const sockets = new Map(); // roomId -> Set<socket> websocket peers

  function broadcast(roomId, event, data, except) {
    let sent = 0;
    const set = rooms.get(roomId);
    if (set) for (const res of set) {
      if (res === except) continue;
      res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
      sent++;
    }
    const peers = sockets.get(roomId);
    if (peers) for (const sock of peers) {
      if (sock === except) continue;
      try { sock.write(wsFrame(JSON.stringify(Object.assign({ type: event }, data)))); sent++; } catch (e) {}
    }
    return sent;
  }
  function presence(roomId) {
    return (rooms.get(roomId) ? rooms.get(roomId).size : 0) +
      (sockets.get(roomId) ? sockets.get(roomId).size : 0);
  }

  function sendJson(req, res, code, obj) {
    res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, corsHeaders(req)));
    res.end(JSON.stringify(obj));
  }
  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > (limit || 64 * 1024 * 1024)) reject(new Error('body too large'));
        else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }
  async function readJson(req, limit) {
    const buf = await readBody(req, limit);
    if (!buf.length) return {};
    return JSON.parse(buf.toString('utf8'));
  }

  function publicUser(u) {
    return { id: u.id, handle: u.handle, displayName: u.display_name, bio: u.bio || '', createdAt: u.created_at };
  }
  function issueSession(db, user) {
    const token = crypto.randomBytes(32).toString('base64url');
    db.sessions.push({
      token_hash: sha256(token), user_id: user.id,
      expires_at: new Date(Date.now() + SESSION_DAYS * 864e5).toISOString(),
    });
    return token;
  }
  function authUser(req, db) {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer /, '');
    if (!token) return null;
    const session = db.sessions.find((s) => s.token_hash === sha256(token));
    if (!session || Date.now() > Date.parse(session.expires_at)) return null;
    return db.users.find((u) => u.id === session.user_id) || null;
  }
  function songView(db, song) {
    const owner = db.users.find((u) => u.id === song.owner_id);
    const likes = db.likes.filter((l) => l.song_id === song.id).length;
    const comments = db.comments.filter((c) => c.song_id === song.id)
      .map((c) => {
        const cu = db.users.find((u) => u.id === c.user_id);
        return { id: c.id, author: cu ? cu.display_name : 'artist', handle: cu ? cu.handle : null, body: c.body, createdAt: c.created_at };
      });
    const contract = db.royalty_contracts.find((r) => r.song_id === song.id);
    return {
      id: song.id, title: song.title, author: owner ? owner.display_name : 'artist',
      handle: owner ? owner.handle : null, duration: song.duration,
      plays: song.plays, likes, comments,
      audioSha256: song.audio_sha256, videoId: song.video_id || null,
      provenance: song.provenance, visualSeed: song.visual_seed,
      splits: contract ? contract.splits : [],
      publishedAt: song.published_at,
      songUrl: '/song/' + song.id,
    };
  }
  function ledgerBalance(db, userId) {
    const earned = db.earnings.filter((e) => e.artist_id === userId)
      .reduce((a, e) => a + e.artist_cents, 0);
    const drawn = db.withdrawals.filter((w) => w.artist_id === userId)
      .reduce((a, w) => a + w.amount_cents, 0);
    return Math.max(0, earned - drawn);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = req.method + ' ' + url.pathname;
    const p = url.pathname;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req));
      return res.end();
    }
    try {
      const isAuth = /\/accounts\/(signup|login)/.test(p) || route === 'POST /api/register' || route === 'POST /api/login';
      if (!rateLimit(clientKey(req) + (isAuth ? ':auth' : ':api'), isAuth ? 20 : 120, 60000)) {
        return sendJson(req, res, 429, { error: 'rate limit exceeded, slow down' });
      }
      const db = store.load();
      const save = () => store.save(db);

      // ---------- Health ----------
      if (route === 'GET /api/health' || route === 'GET /api/v1/health') {
        return sendJson(req, res, 200, {
          ok: true, service: 'frozen-in-flames-ignition', version: 'v1',
          time: new Date().toISOString(), database: databaseConfig(),
          schemaVersion: db.schemaVersion, appliedMigrations: db.appliedMigrations,
        });
      }

      // ---------- Accounts: handle + passphrase, bearer token ----------
      if (route === 'POST /api/v1/accounts/signup') {
        const { handle, passphrase, displayName } = await readJson(req);
        const clean = String(handle || '').trim().toLowerCase().replace(/^@/, '');
        if (!/^[a-z0-9_.-]{2,32}$/.test(clean)) return sendJson(req, res, 400, { error: 'handle must be 2-32 characters: letters, numbers, dot, dash, underscore' });
        if (!passphrase || passphrase.length < 8) return sendJson(req, res, 400, { error: 'passphrase of 8+ characters required' });
        if (db.users.some((u) => u.handle === clean)) return sendJson(req, res, 409, { error: 'handle taken' });
        const salt = crypto.randomBytes(16).toString('hex');
        const user = {
          id: crypto.randomUUID(), handle: clean,
          display_name: displayName || clean, bio: '',
          pass_hash: salt + ':' + hashPassword(passphrase, salt),
          created_at: new Date().toISOString(),
        };
        db.users.push(user);
        const token = issueSession(db, user);
        save();
        return sendJson(req, res, 201, { token, user: publicUser(user) });
      }
      if (route === 'POST /api/v1/accounts/login') {
        const { handle, passphrase } = await readJson(req);
        const clean = String(handle || '').trim().toLowerCase().replace(/^@/, '');
        const user = db.users.find((u) => u.handle === clean);
        if (!user) return sendJson(req, res, 401, { error: 'invalid credentials' });
        const [salt, hash] = user.pass_hash.split(':');
        if (hashPassword(passphrase || '', salt) !== hash) return sendJson(req, res, 401, { error: 'invalid credentials' });
        const token = issueSession(db, user);
        save();
        return sendJson(req, res, 200, { token, user: publicUser(user) });
      }
      if (route === 'POST /api/v1/accounts/logout') {
        const token = (req.headers.authorization || '').replace(/^Bearer /, '');
        db.sessions = db.sessions.filter((s) => s.token_hash !== sha256(token));
        save();
        return sendJson(req, res, 200, { ok: true });
      }
      if (route === 'GET /api/v1/accounts/me') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        return sendJson(req, res, 200, { user: publicUser(user) });
      }

      // ---------- Profiles and follows ----------
      const profileMatch = p.match(/^\/api\/v1\/profiles\/([\w.-]+)$/);
      if (req.method === 'GET' && profileMatch) {
        const handle = decodeURIComponent(profileMatch[1]).toLowerCase();
        const user = db.users.find((u) => u.handle === handle);
        if (!user) return sendJson(req, res, 404, { error: 'profile not found' });
        const songs = db.songs.filter((s) => s.owner_id === user.id)
          .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))
          .map((s) => songView(db, s));
        const followers = db.follows.filter((f) => f.followee_id === user.id).length;
        const following = db.follows.filter((f) => f.follower_id === user.id).length;
        const me = authUser(req, db);
        const isFollowing = !!(me && db.follows.some((f) => f.follower_id === me.id && f.followee_id === user.id));
        return sendJson(req, res, 200, { profile: publicUser(user), songs, followers, following, isFollowing });
      }
      if (route === 'PATCH /api/v1/profiles/me') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const body = await readJson(req);
        if (body.displayName) user.display_name = String(body.displayName).slice(0, 80);
        if (body.bio != null) user.bio = String(body.bio).slice(0, 500);
        save();
        return sendJson(req, res, 200, { user: publicUser(user) });
      }
      const followMatch = p.match(/^\/api\/v1\/profiles\/([\w.-]+)\/follow$/);
      if (req.method === 'POST' && followMatch) {
        const me = authUser(req, db);
        if (!me) return sendJson(req, res, 401, { error: 'login required' });
        const target = db.users.find((u) => u.handle === decodeURIComponent(followMatch[1]).toLowerCase());
        if (!target) return sendJson(req, res, 404, { error: 'profile not found' });
        if (target.id === me.id) return sendJson(req, res, 400, { error: 'cannot follow yourself' });
        const body = await readJson(req).catch(() => ({}));
        const existing = db.follows.findIndex((f) => f.follower_id === me.id && f.followee_id === target.id);
        let following;
        if (body.follow === false || (body.follow == null && existing >= 0)) {
          if (existing >= 0) db.follows.splice(existing, 1);
          following = false;
        } else {
          if (existing < 0) db.follows.push({ follower_id: me.id, followee_id: target.id, created_at: new Date().toISOString() });
          following = true;
        }
        save();
        return sendJson(req, res, 200, { following, followers: db.follows.filter((f) => f.followee_id === target.id).length });
      }
      const artistMatch = p.match(/^\/api\/artists\/([\w.-]+)$/);
      if (req.method === 'GET' && artistMatch) {
        req.url = '/api/v1/profiles/' + artistMatch[1];
        const handle = decodeURIComponent(artistMatch[1]).toLowerCase();
        const user = db.users.find((u) => u.handle === handle);
        if (!user) return sendJson(req, res, 404, { error: 'artist not found' });
        const songs = db.songs.filter((s) => s.owner_id === user.id).map((s) => songView(db, s));
        return sendJson(req, res, 200, { artist: publicUser(user), songs });
      }

      // ---------- Projects with appended versions ----------
      if (route === 'GET /api/v1/projects') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const latest = new Map();
        for (const v of db.project_versions.filter((x) => x.owner_id === user.id)) {
          const cur = latest.get(v.project_id);
          if (!cur || v.version > cur.version) latest.set(v.project_id, v);
        }
        const projects = [...latest.values()]
          .sort((a, b) => Date.parse(b.saved_at) - Date.parse(a.saved_at))
          .map((v) => ({ id: v.project_id, title: v.title, bpm: v.bpm, version: v.version, updatedAt: v.saved_at }));
        return sendJson(req, res, 200, { projects });
      }
      if (route === 'POST /api/v1/projects' || /^PUT \/api\/v1\/projects\/[\w-]+$/.test(route)) {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const body = await readJson(req, MAX_PROJECT_BYTES);
        const data = body.data || body.project || body;
        const id = String(body.id || data.id || crypto.randomUUID());
        if (!data || !Array.isArray(data.tracks)) return sendJson(req, res, 400, { error: 'project JSON with tracks required' });
        const mine = db.project_versions.filter((v) => v.project_id === id);
        if (mine.length && mine[0].owner_id !== user.id) return sendJson(req, res, 403, { error: 'project belongs to another artist' });
        const version = mine.reduce((a, v) => Math.max(a, v.version), 0) + 1;
        const row = {
          project_id: id, version, owner_id: user.id,
          title: String(body.title || data.title || 'Untitled'),
          bpm: Math.round(data.bpm || body.bpm || 140), data,
          saved_at: new Date().toISOString(),
        };
        db.project_versions.push(row);
        save();
        return sendJson(req, res, 201, { id, version, updatedAt: row.saved_at });
      }
      const versionsMatch = p.match(/^\/api\/v1\/projects\/([\w-]+)\/versions(?:\/(\d+))?$/);
      if (req.method === 'GET' && versionsMatch) {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const rows = db.project_versions.filter((v) => v.project_id === versionsMatch[1] && v.owner_id === user.id)
          .sort((a, b) => a.version - b.version);
        if (!rows.length) return sendJson(req, res, 404, { error: 'project not found' });
        if (versionsMatch[2]) {
          const row = rows.find((v) => v.version === Number(versionsMatch[2]));
          if (!row) return sendJson(req, res, 404, { error: 'version not found' });
          return sendJson(req, res, 200, { id: row.project_id, version: row.version, project: row.data, updatedAt: row.saved_at });
        }
        return sendJson(req, res, 200, {
          versions: rows.map((v) => ({ version: v.version, title: v.title, bpm: v.bpm, savedAt: v.saved_at })),
        });
      }
      const projMatch = p.match(/^\/api\/v1\/projects\/([\w-]+)$/);
      if (projMatch && req.method === 'GET') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const rows = db.project_versions.filter((v) => v.project_id === projMatch[1] && v.owner_id === user.id);
        if (!rows.length) return sendJson(req, res, 404, { error: 'project not found' });
        const row = rows.reduce((a, v) => (v.version > a.version ? v : a));
        return sendJson(req, res, 200, { id: row.project_id, version: row.version, project: row.data, updatedAt: row.saved_at });
      }
      if (projMatch && req.method === 'DELETE') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const before = db.project_versions.length;
        db.project_versions = db.project_versions.filter(
          (v) => !(v.project_id === projMatch[1] && v.owner_id === user.id));
        save();
        return sendJson(req, res, 200, { deleted: before - db.project_versions.length });
      }

      // ---------- Content-addressed blobs (audio + video) ----------
      if (route === 'POST /api/v1/blobs' || route === 'POST /api/audio' || route === 'POST /api/video') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const isVideo = route === 'POST /api/video';
        const buf = await readBody(req, isVideo ? 64 * 1024 * 1024 : MAX_WAV_BYTES);
        const hash = sha256(buf);
        const mime = req.headers['content-type'] || (isVideo ? 'video/webm' : 'audio/wav');
        store.ensureDirs();
        const sub = isVideo ? 'video' : 'audio';
        const file = path.join(store.dir, sub, hash);
        if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
        if (!db.content_blobs.some((b) => b.sha256 === hash)) {
          db.content_blobs.push({ sha256: hash, mime, byte_length: buf.length, created_at: new Date().toISOString() });
        }
        if (!db.blob_owners.some((o) => o.sha256 === hash && o.user_id === user.id)) {
          db.blob_owners.push({ sha256: hash, user_id: user.id, created_at: new Date().toISOString() });
        }
        if (isVideo) {
          const id = crypto.randomUUID();
          db.video_blobs.push({ id, owner_id: user.id, mime, sha256: hash, created_at: new Date().toISOString() });
          save();
          return sendJson(req, res, 201, { id, sha256: hash, bytes: buf.length });
        }
        save();
        return sendJson(req, res, 201, { sha256: hash, hash, bytes: buf.length });
      }
      const blobMatch = p.match(/^\/api\/v1\/blobs\/([a-f0-9]{64})$/);
      const audioMatch = p.match(/^\/api\/audio\/([a-f0-9]{64}|[\w-]+)$/);
      const videoMatch = p.match(/^\/api\/video\/([\w-]+)$/);
      if (req.method === 'GET' && (blobMatch || audioMatch || videoMatch)) {
        let hash = blobMatch ? blobMatch[1] : null;
        let sub = 'audio';
        if (videoMatch) {
          const row = db.video_blobs.find((v) => v.id === videoMatch[1] || v.sha256 === videoMatch[1]);
          if (!row) return sendJson(req, res, 404, { error: 'video not found' });
          hash = row.sha256; sub = 'video';
        } else if (audioMatch) {
          hash = audioMatch[1];
          const row = db.audio_blobs.find((a) => a.id === hash);
          if (row) hash = row.sha256;
        }
        const published = db.songs.some((s) => (hash && s.audio_sha256 === hash) || (videoMatch && s.video_id === videoMatch[1]));
        const me = authUser(req, db);
        const owned = me && db.blob_owners.some((o) => o.sha256 === hash && o.user_id === me.id);
        if (!published && !owned && blobMatch) return sendJson(req, res, 403, { error: 'blob is private until published' });
        const file = path.join(store.dir, sub, hash);
        if (!fs.existsSync(file)) return sendJson(req, res, 404, { error: 'not found' });
        const meta = db.content_blobs.find((b) => b.sha256 === hash);
        res.writeHead(200, Object.assign({
          'Content-Type': meta ? meta.mime : (sub === 'video' ? 'video/webm' : 'audio/wav'),
          'Accept-Ranges': 'bytes',
        }, corsHeaders(req)));
        return res.end(fs.readFileSync(file));
      }

      // ---------- Publish: verify packet, store song + contract ----------
      if (route === 'POST /api/v1/publish') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const body = await readJson(req, MAX_PROJECT_BYTES + 65536);
        const project = body.project;
        const audioSha256 = body.audioSha256 || body.sha256;
        const splits = body.splits || [];
        if (!project || !audioSha256) return sendJson(req, res, 400, { error: 'project and audioSha256 required' });
        const totalPct = splits.reduce((a, s) => a + (s.pct || 0), 0);
        if (totalPct > 100.0001) return sendJson(req, res, 400, { error: 'splits exceed 100%' });
        if (!db.content_blobs.some((b) => b.sha256 === audioSha256)) {
          return sendJson(req, res, 400, { error: 'audio blob not uploaded' });
        }
        const check = verifyPacket(project, body.packet || body.provenance);
        if (!check.ok) return sendJson(req, res, 400, { error: check.error });
        const id = crypto.randomUUID();
        const song = {
          id, owner_id: user.id, title: String(project.title || 'Untitled'),
          audio_id: null, audio_sha256: audioSha256, project_id: project.id || null,
          video_id: body.videoId || null, duration: body.duration || null,
          provenance: check.packet,
          visual_seed: parseInt(check.packet.hash, 16) % 100000,
          plays: 0, published_at: new Date().toISOString(),
          search_text: [project.title, user.display_name, user.handle].join(' ').toLowerCase(),
        };
        db.songs.push(song);
        db.ignition_packets.push({
          seq: ++db.seq, song_id: id, packet: check.packet,
          packet_hash: check.packet.hash, previous_hash: check.packet.previousHash,
          project_sha256: check.projectSha256, created_at: new Date().toISOString(),
        });
        db.ledger.push({
          seq: ++db.seq, stamped_at: Date.now(), kind: 'publish',
          work_hash: check.projectSha256, author: user.handle,
          statement: 'Published ' + song.title, payload: { songId: id },
          prev_hash: check.packet.previousHash, entry_hash: check.packet.hash,
        });
        db.royalty_contracts.push({ song_id: id, splits, created_at: new Date().toISOString() });
        const release = {
          id: crypto.randomUUID(), owner_id: user.id, song_id: id,
          title: song.title, created_at: new Date().toISOString(),
        };
        db.releases.push(release);
        save();
        return sendJson(req, res, 201, {
          id, song: songView(db, song), releaseId: release.id,
          projectSha256: check.projectSha256, songUrl: '/song/' + id,
        });
      }

      // ---------- Feed, songs, plays, likes, comments ----------
      if (route === 'GET /api/v1/feed' || route === 'GET /api/songs') {
        const q = (url.searchParams.get('q') || '').toLowerCase();
        const artist = (url.searchParams.get('artist') || '').toLowerCase().replace(/^@/, '');
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)));
        const cursor = url.searchParams.get('cursor');
        let songs = db.songs.slice().sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
        if (artist) {
          songs = songs.filter((s) => {
            const owner = db.users.find((u) => u.id === s.owner_id);
            return owner && (owner.handle === artist || owner.display_name.toLowerCase() === artist);
          });
        }
        if (q) songs = songs.filter((s) => (s.search_text || '').includes(q) || s.title.toLowerCase().includes(q));
        if (cursor) {
          const idx = songs.findIndex((s) => s.id === cursor);
          if (idx >= 0) songs = songs.slice(idx + 1);
        }
        const page = songs.slice(0, limit);
        return sendJson(req, res, 200, {
          feed: page.map((s) => songView(db, s)),
          nextCursor: songs.length > limit ? page[page.length - 1].id : null,
        });
      }
      const songMatch = p.match(/^\/api\/(?:v1\/)?songs\/([\w-]+)(\/(play|like|comments))?$/);
      if (songMatch) {
        const song = db.songs.find((s) => s.id === songMatch[1]);
        if (!song) return sendJson(req, res, 404, { error: 'song not found' });
        const action = songMatch[3];
        if (req.method === 'GET' && !action) return sendJson(req, res, 200, { song: songView(db, song) });
        if (req.method === 'POST' && action === 'play') {
          song.plays++;
          save();
          return sendJson(req, res, 200, { id: song.id, plays: song.plays });
        }
        if (req.method === 'POST' && action === 'like') {
          const user = authUser(req, db);
          if (!user) return sendJson(req, res, 401, { error: 'login required' });
          const idx = db.likes.findIndex((l) => l.song_id === song.id && l.user_id === user.id);
          let liked;
          if (idx >= 0) { db.likes.splice(idx, 1); liked = false; }
          else { db.likes.push({ song_id: song.id, user_id: user.id }); liked = true; }
          save();
          return sendJson(req, res, 200, { liked, likes: db.likes.filter((l) => l.song_id === song.id).length });
        }
        if (req.method === 'POST' && action === 'comments') {
          const user = authUser(req, db);
          if (!user) return sendJson(req, res, 401, { error: 'login required' });
          const body = await readJson(req);
          const text = String(body.body || body.text || '').trim();
          if (!text) return sendJson(req, res, 400, { error: 'comment body required' });
          const comment = {
            id: crypto.randomUUID(), song_id: song.id, user_id: user.id,
            body: text.slice(0, 1000), created_at: new Date().toISOString(),
          };
          db.comments.push(comment);
          save();
          return sendJson(req, res, 201, { comment: { id: comment.id, author: user.display_name, handle: user.handle, body: comment.body, createdAt: comment.created_at } });
        }
      }

      // ---------- Royalties: split, contracts, earnings, withdrawals ----------
      if (route === 'POST /api/v1/royalties/split') {
        const body = await readJson(req);
        try {
          const grossCents = body.grossCents != null ? body.grossCents : Math.round((body.gross || 0) * 100);
          return sendJson(req, res, 200, serviceSplitCents(grossCents, body.rateBps));
        } catch (e) { return sendJson(req, res, 400, { error: e.message }); }
      }
      if (route === 'GET /api/v1/royalties') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const mySongs = db.songs.filter((s) => s.owner_id === user.id).map((s) => s.id);
        return sendJson(req, res, 200, {
          serviceRateBps: SERVICE_RATE_BPS, recoupmentCents: 0, debtCents: 0,
          balanceCents: ledgerBalance(db, user.id),
          releases: db.releases.filter((r) => r.owner_id === user.id),
          contracts: db.royalty_contracts.filter((c) => mySongs.includes(c.song_id)),
          payouts: db.royalty_payouts.filter((x) => x.reporter_id === user.id),
          earnings: db.earnings.filter((e) => e.artist_id === user.id),
          withdrawals: db.withdrawals.filter((w) => w.artist_id === user.id),
        });
      }
      if (route === 'POST /api/v1/royalties/report' || route === 'POST /api/v1/royalties/earnings') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const body = await readJson(req);
        const grossCents = body.grossCents != null ? body.grossCents : Math.round((body.gross || 0) * 100);
        let split;
        try { split = serviceSplitCents(grossCents, body.rateBps); }
        catch (e) { return sendJson(req, res, 400, { error: e.message }); }
        const earning = {
          id: crypto.randomUUID(), artist_id: user.id,
          release_id: body.releaseId || null, source: String(body.source || 'reported'),
          gross_cents: split.grossCents, pool_cents: split.poolCents,
          artist_cents: split.artistCents,
          activity_date: body.activityDate || new Date().toISOString().slice(0, 10),
          reported_date: new Date().toISOString().slice(0, 10),
        };
        db.earnings.push(earning);
        if (body.songId) {
          db.royalty_payouts.push({
            id: crypto.randomUUID(), song_id: body.songId, reporter_id: user.id,
            gross: split.grossCents / 100,
            payouts: [{ name: user.display_name, cents: split.artistCents, recoupment: 0, debt: 0 }],
            created_at: new Date().toISOString(),
          });
        }
        save();
        return sendJson(req, res, 201, { earning, split, balanceCents: ledgerBalance(db, user.id) });
      }
      if (route === 'POST /api/v1/royalties/withdraw') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const body = await readJson(req);
        const amountCents = body.amountCents != null ? body.amountCents : Math.round((body.amount || 0) * 100);
        const balance = ledgerBalance(db, user.id);
        if (!Number.isInteger(amountCents) || amountCents <= 0) {
          return sendJson(req, res, 400, { error: 'withdrawal amount must be positive' });
        }
        if (amountCents > balance) {
          return sendJson(req, res, 400, {
            error: 'withdrawal refused: balance cannot go negative',
            balanceCents: balance, requestedCents: amountCents,
          });
        }
        const withdrawal = {
          id: crypto.randomUUID(), artist_id: user.id, amount_cents: amountCents,
          created_at: new Date().toISOString(),
        };
        db.withdrawals.push(withdrawal);
        save();
        return sendJson(req, res, 201, {
          withdrawal, balanceCents: ledgerBalance(db, user.id),
          note: 'Ledger withdrawal recorded. Sending money needs payout credentials held by the artist; nothing was sent.',
        });
      }

      // ---------- Distribution intake creates a release ----------
      if (route === 'POST /api/distribution/intake' || route === 'POST /api/distribute') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const pkg = await readJson(req);
        if (!pkg || pkg.kind !== 'frozen-in-flames-distribution-package') {
          return sendJson(req, res, 400, { error: 'distribution package required' });
        }
        const id = crypto.randomUUID();
        store.ensureDirs();
        fs.writeFileSync(path.join(store.dir, 'packages', id + '.json'),
          JSON.stringify({ id, owner: user.handle, receivedAt: new Date().toISOString(), package: pkg }, null, 2));
        db.packages.push({ id, owner_id: user.id, title: pkg.title, received_at: new Date().toISOString() });
        const release = {
          id: crypto.randomUUID(), owner_id: user.id,
          song_id: pkg.songId || null, title: String(pkg.title || 'Untitled'),
          created_at: new Date().toISOString(),
        };
        db.releases.push(release);
        save();
        return sendJson(req, res, 202, {
          id, status: 'received', releaseId: release.id,
          note: 'Package received for delivery intake and a release was created. Store delivery itself requires distributor credentials held by the artist.',
        });
      }

      // ---------- Collaboration: ops polling + event stream ----------
      const roomMatch = p.match(/^\/api\/(?:v1\/)?rooms\/([\w-]+)\/(events|ops)$/);
      const collabMatch = p === '/api/collab';
      if ((roomMatch && roomMatch[2] === 'ops' && req.method === 'GET') || (collabMatch && req.method === 'GET')) {
        const roomId = roomMatch ? roomMatch[1] : (url.searchParams.get('room') || 'frozen-room');
        const after = Number(url.searchParams.get('after') || 0);
        const ops = db.collab_ops.filter((o) => o.room_id === roomId && o.seq > after)
          .map((o) => ({ seq: o.seq, room: o.room_id, op: o.op, createdAt: o.created_at }));
        return sendJson(req, res, 200, { room: roomId, ops, peers: presence(roomId) });
      }
      if ((roomMatch && roomMatch[2] === 'ops' && req.method === 'POST') || (collabMatch && req.method === 'POST')) {
        const body = await readJson(req);
        const roomId = roomMatch ? roomMatch[1] : (body.room || 'frozen-room');
        const op = body.op || body;
        if (!op || !['add', 'set', 'remove', 'presence', 'edit'].includes(op.kind || op.type || 'edit')) {
          // Accept studio edit ops too; kind vocabulary stays open for the client.
        }
        const row = { seq: ++db.seq, room_id: roomId, op, created_at: new Date().toISOString() };
        db.collab_ops.push(row);
        save();
        const delivered = broadcast(roomId, 'op', { seq: row.seq, op });
        return sendJson(req, res, 200, { seq: row.seq, delivered });
      }
      if (roomMatch && roomMatch[2] === 'events' && req.method === 'GET') {
        const roomId = roomMatch[1];
        const after = Number(url.searchParams.get('after') || 0);
        res.writeHead(200, Object.assign({
          'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive',
        }, corsHeaders(req)));
        res.write('event: hello\ndata: ' + JSON.stringify({ room: roomId }) + '\n\n');
        for (const o of db.collab_ops.filter((x) => x.room_id === roomId && x.seq > after)) {
          res.write('event: op\ndata: ' + JSON.stringify({ seq: o.seq, op: o.op }) + '\n\n');
        }
        if (!rooms.has(roomId)) rooms.set(roomId, new Set());
        rooms.get(roomId).add(res);
        broadcast(roomId, 'presence', { peers: presence(roomId) });
        req.on('close', () => {
          rooms.get(roomId).delete(res);
          broadcast(roomId, 'presence', { peers: presence(roomId) });
        });
        return;
      }

      // ---------- Peer signaling ----------
      if (p === '/api/signal' || p === '/api/v1/signal') {
        if (req.method === 'POST') {
          const body = await readJson(req);
          const row = {
            seq: ++db.seq, room_id: String(body.room || 'frozen-room'),
            sender: String(body.sender || 'peer'), target: body.target || null,
            kind: String(body.kind || 'signal'), payload: body.payload || body,
            created_at: new Date().toISOString(),
          };
          db.collab_signals.push(row);
          save();
          return sendJson(req, res, 201, { seq: row.seq });
        }
        if (req.method === 'GET') {
          const roomId = url.searchParams.get('room') || 'frozen-room';
          const after = Number(url.searchParams.get('after') || 0);
          const target = url.searchParams.get('target');
          const signals = db.collab_signals
            .filter((s) => s.room_id === roomId && s.seq > after && (!target || !s.target || s.target === target))
            .map((s) => ({ seq: s.seq, room: s.room_id, sender: s.sender, target: s.target, kind: s.kind, payload: s.payload, createdAt: s.created_at }));
          return sendJson(req, res, 200, { room: roomId, signals });
        }
      }

      // ---------- Public song page ----------
      const pageMatch = p.match(/^\/song\/([\w-]+)$/);
      if (req.method === 'GET' && pageMatch) {
        const song = db.songs.find((s) => s.id === pageMatch[1]);
        if (!song) {
          res.writeHead(404, { 'Content-Type': 'text/html' });
          return res.end('<!doctype html><title>Song not found</title><p>Song not found.</p>');
        }
        const view = songView(db, song);
        const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g,
          (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width, initial-scale=1">' +
          '<title>' + esc(view.title) + ' — ' + esc(view.author) + ' · Frozen In Flames</title>' +
          '<style>body{background:#0b0e1a;color:#eef;font-family:system-ui;margin:0;padding:24px}' +
          'canvas{width:100%;max-width:720px;height:300px;display:block;background:#11162b;border-radius:12px}' +
          'audio{width:100%;max-width:720px;margin-top:16px}a{color:#7dd3fc}</style></head><body>' +
          '<h1>' + esc(view.title) + '</h1><p>by ' + esc(view.author) +
          (view.handle ? ' (@' + esc(view.handle) + ')' : '') + ' · ' + view.plays + ' plays · ' +
          view.likes + ' likes</p><canvas id="viz" width="720" height="300"></canvas>' +
          '<audio id="player" controls src="/api/v1/blobs/' + esc(view.audioSha256) + '"></audio>' +
          '<p>Provenance ' + esc(view.provenance && view.provenance.hash) +
          ' · Lucid Triangulation Records · <a href="https://frozen-in-flames.github.io/frozen-in-flames-ignition/">Make your own in Ignition</a></p>' +
          '<script>var c=document.getElementById("viz"),x=c.getContext("2d"),a=document.getElementById("player"),seed=' +
          (view.visualSeed || 7) + ';var played=false;a.addEventListener("play",function(){if(!played){played=true;' +
          'fetch("/api/v1/songs/' + view.id + '/play",{method:"POST"}).catch(function(){});}});' +
          'function draw(t){var g=x.createLinearGradient(0,0,720,300);g.addColorStop(0,"#0b2a4a");g.addColorStop(1,"#4a140b");' +
          'x.fillStyle=g;x.fillRect(0,0,720,300);for(var i=0;i<64;i++){var h=30+Math.abs(Math.sin(t/600+i+seed))*180*(a.paused?0.25:1);' +
          'x.fillStyle=i%2?"#47c2ff":"#ff7847";x.fillRect(i*11,300-h,7,h);}requestAnimationFrame(draw);}requestAnimationFrame(draw);</script>' +
          '</body></html>';
        res.writeHead(200, Object.assign({ 'Content-Type': 'text/html; charset=utf-8' }, corsHeaders(req)));
        return res.end(html);
      }

      // ---------- Legacy phase-2 routes (kept working) ----------
      if (route === 'POST /api/register' || route === 'POST /api/login') {
        const { email, password, name } = await readJson(req);
        const handle = String(email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9_.-]/g, '') || 'artist';
        if (route === 'POST /api/register') {
          if (!email || !password || password.length < 8) return sendJson(req, res, 400, { error: 'email and 8+ character password required' });
          if (db.users.some((u) => u.handle === handle)) return sendJson(req, res, 409, { error: 'account exists' });
          const salt = crypto.randomBytes(16).toString('hex');
          const user = {
            id: crypto.randomUUID(), handle, display_name: name || handle, bio: '',
            pass_hash: salt + ':' + hashPassword(password, salt), created_at: new Date().toISOString(),
          };
          db.users.push(user);
          const token = issueSession(db, user);
          save();
          return sendJson(req, res, 201, { token, name: user.display_name, handle });
        }
        const user = db.users.find((u) => u.handle === handle);
        if (!user) return sendJson(req, res, 401, { error: 'invalid credentials' });
        const [salt, hash] = user.pass_hash.split(':');
        if (hashPassword(password || '', salt) !== hash) return sendJson(req, res, 401, { error: 'invalid credentials' });
        const token = issueSession(db, user);
        save();
        return sendJson(req, res, 200, { token, name: user.display_name, handle });
      }
      if (route === 'GET /api/feed') {
        return sendJson(req, res, 200, { feed: db.songs.slice().reverse().slice(0, 100).map((s) => songView(db, s)) });
      }
      if (route === 'POST /api/feed') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const item = await readJson(req);
        const entry = {
          id: crypto.randomUUID(), owner_id: user.id,
          title: String(item.title || 'Untitled'),
          audio_id: null, audio_sha256: item.audioSha256 || item.sha256 || null,
          project_id: item.projectId || null, video_id: null,
          duration: item.duration || null,
          provenance: item.provenance || { hash: item.hash || 'legacy' },
          visual_seed: 7, plays: 0, published_at: new Date().toISOString(),
          search_text: [item.title, user.display_name, user.handle].join(' ').toLowerCase(),
        };
        db.songs.push(entry);
        save();
        return sendJson(req, res, 201, songView(db, entry));
      }
      const legacyLike = p.match(/^\/api\/feed\/([\w-]+)\/like$/);
      if (req.method === 'POST' && legacyLike) {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const song = db.songs.find((s) => s.id === legacyLike[1]);
        if (!song) return sendJson(req, res, 404, { error: 'not found' });
        if (!db.likes.some((l) => l.song_id === song.id && l.user_id === user.id)) {
          db.likes.push({ song_id: song.id, user_id: user.id });
        }
        save();
        return sendJson(req, res, 200, songView(db, song));
      }
      const legacyComment = p.match(/^\/api\/feed\/([\w-]+)\/comment$/);
      if (req.method === 'POST' && legacyComment) {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const song = db.songs.find((s) => s.id === legacyComment[1]);
        if (!song) return sendJson(req, res, 404, { error: 'not found' });
        const { text } = await readJson(req);
        if (!text) return sendJson(req, res, 400, { error: 'text required' });
        db.comments.push({
          id: crypto.randomUUID(), song_id: song.id, user_id: user.id,
          body: String(text).slice(0, 1000), created_at: new Date().toISOString(),
        });
        save();
        return sendJson(req, res, 200, songView(db, song));
      }
      if (route === 'GET /api/projects') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const latest = new Map();
        for (const v of db.project_versions.filter((x) => x.owner_id === user.id)) {
          const cur = latest.get(v.project_id);
          if (!cur || v.version > cur.version) latest.set(v.project_id, v);
        }
        return sendJson(req, res, 200, {
          projects: [...latest.values()].map((v) => ({ id: v.project_id, title: v.title, updatedAt: v.saved_at, version: v.version })),
        });
      }
      if (route === 'POST /api/projects') {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const { project } = await readJson(req, MAX_PROJECT_BYTES);
        if (!project || !project.id) return sendJson(req, res, 400, { error: 'project with id required' });
        const version = db.project_versions.filter((v) => v.project_id === project.id)
          .reduce((a, v) => Math.max(a, v.version), 0) + 1;
        const row = {
          project_id: project.id, version, owner_id: user.id,
          title: project.title || 'Untitled', bpm: Math.round(project.bpm || 140),
          data: project, saved_at: new Date().toISOString(),
        };
        db.project_versions.push(row);
        save();
        return sendJson(req, res, 200, { id: project.id, version, updatedAt: row.saved_at });
      }
      const legacyProj = p.match(/^\/api\/projects\/([\w-]+)$/);
      if (req.method === 'GET' && legacyProj) {
        const user = authUser(req, db);
        if (!user) return sendJson(req, res, 401, { error: 'login required' });
        const rows = db.project_versions.filter((v) => v.project_id === legacyProj[1] && v.owner_id === user.id);
        if (!rows.length) return sendJson(req, res, 404, { error: 'not found' });
        const row = rows.reduce((a, v) => (v.version > a.version ? v : a));
        return sendJson(req, res, 200, { id: row.project_id, owner: user.handle, project: row.data, version: row.version, updatedAt: row.saved_at });
      }

      return sendJson(req, res, 404, { error: 'not found' });
    } catch (e) {
      return sendJson(req, res, e.message === 'body too large' ? 413 : 500, { error: e.message });
    }
  });

  // Socket relay upgrade: minimal text-frame implementation, no dependencies.
  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://localhost');
    const m = url.pathname.match(/^\/api\/(?:v1\/)?rooms\/([\w-]+)\/socket$/);
    if (!m || !req.headers['sec-websocket-key']) { socket.destroy(); return; }
    const roomId = m[1];
    const accept = crypto.createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    if (!sockets.has(roomId)) sockets.set(roomId, new Set());
    sockets.get(roomId).add(socket);
    socket.write(wsFrame(JSON.stringify({ type: 'presence', peers: presence(roomId) })));
    broadcast(roomId, 'presence', { peers: presence(roomId) }, socket);
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      let frame;
      while ((frame = wsDecode(buffer))) {
        buffer = frame.rest;
        if (frame.opcode === 8) { socket.end(); return; }
        if (frame.opcode === 9) { socket.write(wsFrame('', 10)); continue; }
        if (frame.opcode !== 1) continue;
        try {
          const msg = JSON.parse(frame.payload.toString('utf8'));
          const op = msg.op || msg;
          const db = store.load();
          const row = { seq: ++db.seq, room_id: roomId, op, created_at: new Date().toISOString() };
          db.collab_ops.push(row);
          store.save(db);
          broadcast(roomId, 'op', { seq: row.seq, op }, socket);
        } catch (e) { /* ignore malformed frames */ }
      }
    });
    const leave = () => {
      if (sockets.has(roomId)) sockets.get(roomId).delete(socket);
      broadcast(roomId, 'presence', { peers: presence(roomId) });
    };
    socket.on('close', leave);
    socket.on('error', leave);
  });

  return server;
}

function wsFrame(text, opcode) {
  const payload = Buffer.from(text || '');
  const op = opcode == null ? 1 : opcode;
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x80 | op, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | op; header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | op; header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  return Buffer.concat([header, payload]);
}
function wsDecode(buffer) {
  if (buffer.length < 2) return null;
  const opcode = buffer[0] & 0x0f;
  const masked = (buffer[1] & 0x80) !== 0;
  let len = buffer[1] & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buffer.length < offset + 2) return null;
    len = buffer.readUInt16BE(offset); offset += 2;
  } else if (len === 127) {
    if (buffer.length < offset + 8) return null;
    len = Number(buffer.readBigUInt64BE(offset)); offset += 8;
  }
  let mask = null;
  if (masked) {
    if (buffer.length < offset + 4) return null;
    mask = buffer.slice(offset, offset + 4); offset += 4;
  }
  if (buffer.length < offset + len) return null;
  const payload = Buffer.from(buffer.slice(offset, offset + len));
  if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
  return { opcode, payload, rest: buffer.slice(offset + len) };
}

if (require.main === module) {
  createServer().listen(PORT, () => {
    console.log('Frozen In Flames: Ignition server listening on :' + PORT);
    console.log(databaseConfig().note);
  });
}
module.exports = { createServer, hashPassword, verifyPacket, serviceSplitCents, canonical, fnv1a, wsFrame, wsDecode };
