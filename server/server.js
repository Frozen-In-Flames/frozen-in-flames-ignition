// Frozen In Flames: Ignition — deployable server (zero dependencies, Node 18+)
// Accounts, project/audio storage, public feed, collaboration relay,
// distribution package intake. By Aries Drake Hilton (Frozen In Flames).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.IGNITION_DATA || path.join(__dirname, 'data');
const SECRET = process.env.IGNITION_SECRET || 'dev-secret-change-me';
const PORT = process.env.PORT || 8787;

function ensureDirs() {
  for (const d of ['', 'audio', 'packages']) fs.mkdirSync(path.join(DATA_DIR, d), { recursive: true });
}
function dbPath() { return path.join(DATA_DIR, 'db.json'); }
function loadDb() {
  ensureDirs();
  try { return JSON.parse(fs.readFileSync(dbPath(), 'utf8')); }
  catch (e) { return { users: {}, projects: {}, feed: [] }; }
}
function saveDb(db) { ensureDirs(); fs.writeFileSync(dbPath(), JSON.stringify(db, null, 2)); }

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}
function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch (e) { return null; }
}

const rooms = new Map(); // roomId -> Set<res>
function broadcast(roomId, event, data, except) {
  const set = rooms.get(roomId);
  if (!set) return 0;
  let sent = 0;
  for (const res of set) {
    if (res === except) continue;
    res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
    sent++;
  }
  return sent;
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 64 * 1024 * 1024) reject(new Error('body too large')); chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}
function authUser(req, db) {
  const header = req.headers.authorization || '';
  const payload = verifyToken(header.replace(/^Bearer /, ''));
  if (!payload) return null;
  return db.users[payload.email] ? { email: payload.email, name: db.users[payload.email].name } : null;
}

function createServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = req.method + ' ' + url.pathname;
    if (req.method === 'OPTIONS') return sendJson(res, 204, {});
    try {
      const db = loadDb();
      if (route === 'GET /api/health') return sendJson(res, 200, { ok: true, service: 'frozen-in-flames-ignition', time: new Date().toISOString() });

      if (route === 'POST /api/register') {
        const { email, password, name } = await readJson(req);
        if (!email || !password || password.length < 8) return sendJson(res, 400, { error: 'email and 8+ character password required' });
        if (db.users[email]) return sendJson(res, 409, { error: 'account exists' });
        const salt = crypto.randomBytes(16).toString('hex');
        db.users[email] = { name: name || email.split('@')[0], salt, hash: hashPassword(password, salt), createdAt: new Date().toISOString() };
        saveDb(db);
        return sendJson(res, 201, { token: signToken({ email, exp: Date.now() + 30 * 864e5 }), name: db.users[email].name });
      }
      if (route === 'POST /api/login') {
        const { email, password } = await readJson(req);
        const user = db.users[email];
        if (!user || hashPassword(password || '', user.salt) !== user.hash) return sendJson(res, 401, { error: 'invalid credentials' });
        return sendJson(res, 200, { token: signToken({ email, exp: Date.now() + 30 * 864e5 }), name: user.name });
      }

      if (route === 'GET /api/feed') return sendJson(res, 200, { feed: db.feed.slice(0, 100) });
      if (route === 'POST /api/feed') {
        const user = authUser(req, db);
        if (!user) return sendJson(res, 401, { error: 'login required' });
        const item = await readJson(req);
        const entry = {
          id: crypto.randomUUID(), title: String(item.title || 'Untitled'),
          author: user.name, email: user.email,
          bpm: item.bpm, key: item.key, mode: item.mode,
          hash: item.hash, sha256: item.sha256,
          likes: 0, likedBy: [], comments: [],
          publishedAt: new Date().toISOString(),
        };
        db.feed.unshift(entry); saveDb(db);
        return sendJson(res, 201, entry);
      }
      const likeMatch = url.pathname.match(/^\/api\/feed\/([\w-]+)\/like$/);
      if (req.method === 'POST' && likeMatch) {
        const user = authUser(req, db);
        if (!user) return sendJson(res, 401, { error: 'login required' });
        const entry = db.feed.find((f) => f.id === likeMatch[1]);
        if (!entry) return sendJson(res, 404, { error: 'not found' });
        if (!entry.likedBy.includes(user.email)) { entry.likedBy.push(user.email); entry.likes++; }
        saveDb(db);
        return sendJson(res, 200, entry);
      }
      const commentMatch = url.pathname.match(/^\/api\/feed\/([\w-]+)\/comment$/);
      if (req.method === 'POST' && commentMatch) {
        const user = authUser(req, db);
        if (!user) return sendJson(res, 401, { error: 'login required' });
        const entry = db.feed.find((f) => f.id === commentMatch[1]);
        if (!entry) return sendJson(res, 404, { error: 'not found' });
        const { text } = await readJson(req);
        if (!text) return sendJson(res, 400, { error: 'text required' });
        entry.comments.push({ author: user.name, text: String(text).slice(0, 1000), at: new Date().toISOString() });
        saveDb(db);
        return sendJson(res, 200, entry);
      }

      if (route === 'GET /api/projects') {
        const user = authUser(req, db);
        if (!user) return sendJson(res, 401, { error: 'login required' });
        const mine = Object.values(db.projects).filter((p) => p.owner === user.email)
          .map((p) => ({ id: p.id, title: p.project.title, updatedAt: p.updatedAt }));
        return sendJson(res, 200, { projects: mine });
      }
      if (route === 'POST /api/projects') {
        const user = authUser(req, db);
        if (!user) return sendJson(res, 401, { error: 'login required' });
        const { project } = await readJson(req);
        if (!project || !project.id) return sendJson(res, 400, { error: 'project with id required' });
        db.projects[project.id] = { id: project.id, owner: user.email, project, updatedAt: new Date().toISOString() };
        saveDb(db);
        return sendJson(res, 200, { id: project.id, updatedAt: db.projects[project.id].updatedAt });
      }
      const projMatch = url.pathname.match(/^\/api\/projects\/([\w-]+)$/);
      if (req.method === 'GET' && projMatch) {
        const user = authUser(req, db);
        if (!user) return sendJson(res, 401, { error: 'login required' });
        const rec = db.projects[projMatch[1]];
        if (!rec || rec.owner !== user.email) return sendJson(res, 404, { error: 'not found' });
        return sendJson(res, 200, rec);
      }

      if (route === 'POST /api/audio') {
        const user = authUser(req, db);
        if (!user) return sendJson(res, 401, { error: 'login required' });
        const buf = await readBody(req);
        const hash = crypto.createHash('sha256').update(buf).digest('hex');
        ensureDirs();
        fs.writeFileSync(path.join(DATA_DIR, 'audio', hash), buf);
        return sendJson(res, 201, { hash, bytes: buf.length });
      }
      const audioMatch = url.pathname.match(/^\/api\/audio\/([a-f0-9]{64})$/);
      if (req.method === 'GET' && audioMatch) {
        const file = path.join(DATA_DIR, 'audio', audioMatch[1]);
        if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'not found' });
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Access-Control-Allow-Origin': '*' });
        return res.end(fs.readFileSync(file));
      }

      if (route === 'POST /api/distribution/intake') {
        const user = authUser(req, db);
        if (!user) return sendJson(res, 401, { error: 'login required' });
        const pkg = await readJson(req);
        if (!pkg || pkg.kind !== 'frozen-in-flames-distribution-package') {
          return sendJson(res, 400, { error: 'distribution package required' });
        }
        const id = crypto.randomUUID();
        ensureDirs();
        fs.writeFileSync(path.join(DATA_DIR, 'packages', id + '.json'),
          JSON.stringify({ id, owner: user.email, receivedAt: new Date().toISOString(), package: pkg }, null, 2));
        return sendJson(res, 202, {
          id, status: 'received',
          note: 'Package received for delivery intake. Store delivery itself requires distributor credentials held by the artist.',
        });
      }

      // Collaboration relay: server-sent events + op posts.
      const roomMatch = url.pathname.match(/^\/api\/rooms\/([\w-]+)\/(events|ops)$/);
      if (roomMatch && roomMatch[2] === 'events' && req.method === 'GET') {
        const roomId = roomMatch[1];
        res.writeHead(200, {
          'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
          Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*',
        });
        res.write('event: hello\ndata: ' + JSON.stringify({ room: roomId }) + '\n\n');
        if (!rooms.has(roomId)) rooms.set(roomId, new Set());
        rooms.get(roomId).add(res);
        broadcast(roomId, 'presence', { peers: rooms.get(roomId).size });
        req.on('close', () => {
          rooms.get(roomId).delete(res);
          broadcast(roomId, 'presence', { peers: rooms.get(roomId).size });
        });
        return;
      }
      if (roomMatch && roomMatch[2] === 'ops' && req.method === 'POST') {
        const op = await readJson(req);
        const sent = broadcast(roomMatch[1], 'op', op);
        return sendJson(res, 200, { delivered: sent });
      }

      return sendJson(res, 404, { error: 'not found' });
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  });
  return server;
}

if (require.main === module) {
  createServer().listen(PORT, () => {
    console.log('Frozen In Flames: Ignition server listening on :' + PORT);
    console.log('Data directory: ' + DATA_DIR);
  });
}
module.exports = { createServer, signToken, verifyToken, hashPassword };
