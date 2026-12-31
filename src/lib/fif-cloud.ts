// Frozen In Flames: Ignition — versioned cloud client, typed.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
// Frozen In Flames cloud client. Zero dependencies. Works from Ignition
// on another origin against the versioned /api/v1 contract. Offline saves
// queue locally and flush when the network returns; Ignition keeps its
// on-device projects and feed either way. By Aries Drake Hilton.
var TOKEN_KEY = 'fif-cloud-token';
var QUEUE_KEY = 'fif-cloud-queue';

function safeGet(key: any) { try { return localStorage.getItem(key) || ''; } catch (e: any) { return ''; } }
function safeSet(key: any, value: any) { try { localStorage.setItem(key, value); } catch (e: any) {} }

function Cloud(this: Any, options: any) {
  options = options || {};
  this.base = String(options.baseUrl || '').replace(/\/$/, '');
  this.token = options.token || safeGet(TOKEN_KEY) || '';
  this.online = true;
}
Cloud.prototype.setToken = function (token: any) {
  this.token = token || '';
  if (this.token) safeSet(TOKEN_KEY, this.token);
  else try { localStorage.removeItem(TOKEN_KEY); } catch (e: any) {}
};
Cloud.prototype.request = async function (path: any, options: any) {
  options = options || {};
  var headers = Object.assign({}, options.headers || {});
  if (this.token) headers.authorization = 'Bearer ' + this.token;
  if (options.json) {
    headers['content-type'] = 'application/json';
    options.body = JSON.stringify(options.json);
  }
  var response;
  try {
    response = await fetch(this.base + path, {
      method: options.method || 'GET', headers: headers, body: options.body,
    });
    this.online = true;
  } catch (error: any) {
    this.online = false;
    var offline: Any = new Error('offline');
    offline.offline = true;
    offline.cause = error;
    throw offline;
  }
  var type = response.headers.get('content-type') || '';
  var data = type.indexOf('application/json') >= 0
    ? await response.json() : await response.arrayBuffer();
  if (!response.ok) {
    var err = new Error((data && data.error) || ('request failed: ' + response.status));
    (err as Any).status = response.status;
    (err as Any).data = data;
    throw err;
  }
  return data;
};
Cloud.prototype.health = function () { return this.request('/api/v1/health'); };
Cloud.prototype.signUp = async function (handle: any, passphrase: any, displayName: any) {
  var data = await this.request('/api/v1/accounts/signup', {
    method: 'POST', json: { handle: handle, passphrase: passphrase, displayName: displayName },
  });
  this.setToken(data.token);
  return data;
};
Cloud.prototype.signIn = async function (handle: any, passphrase: any) {
  var data = await this.request('/api/v1/accounts/login', {
    method: 'POST', json: { handle: handle, passphrase: passphrase },
  });
  this.setToken(data.token);
  return data;
};
Cloud.prototype.signOut = async function () {
  try { await this.request('/api/v1/accounts/logout', { method: 'POST', json: {} }); } catch (e: any) {}
  this.setToken('');
};
Cloud.prototype.me = function () { return this.request('/api/v1/accounts/me'); };
Cloud.prototype.profile = function (handle: any) {
  return this.request('/api/v1/profiles/' + encodeURIComponent(handle));
};
Cloud.prototype.updateProfile = function (patch: any) {
  return this.request('/api/v1/profiles/me', { method: 'PATCH', json: patch });
};
Cloud.prototype.follow = function (handle: any, follow: any) {
  return this.request('/api/v1/profiles/' + encodeURIComponent(handle) + '/follow', {
    method: 'POST', json: { follow: follow !== false },
  });
};
Cloud.prototype.saveProject = async function (project: any) {
  try {
    return await this.request('/api/v1/projects', {
      method: 'POST',
      json: { id: project.id, title: project.title, bpm: project.bpm, data: project },
    });
  } catch (error: any) {
    if (!error.offline) throw error;
    var queue = JSON.parse(safeGet(QUEUE_KEY) || '[]');
    queue.push({ kind: 'project', project: project });
    safeSet(QUEUE_KEY, JSON.stringify(queue));
    return { offline: true, id: project.id };
  }
};
Cloud.prototype.loadProject = function (id: any) {
  return this.request('/api/v1/projects/' + encodeURIComponent(id));
};
Cloud.prototype.listProjects = function () { return this.request('/api/v1/projects'); };
Cloud.prototype.projectVersions = function (id: any) {
  return this.request('/api/v1/projects/' + encodeURIComponent(id) + '/versions');
};
Cloud.prototype.deleteProject = function (id: any) {
  return this.request('/api/v1/projects/' + encodeURIComponent(id), { method: 'DELETE' });
};
Cloud.prototype.uploadAudio = async function (wavBlob: any) {
  var buffer = await wavBlob.arrayBuffer();
  return this.request('/api/v1/blobs', {
    method: 'POST', headers: { 'content-type': 'audio/wav' }, body: buffer,
  });
};
Cloud.prototype.uploadVideo = async function (videoBlob: any) {
  var buffer = await videoBlob.arrayBuffer();
  return this.request('/api/video', {
    method: 'POST', headers: { 'content-type': videoBlob.type || 'video/webm' }, body: buffer,
  });
};
Cloud.prototype.publish = function (project: any, audioSha256: any, splits: any, packet: any, extra: any) {
  return this.request('/api/v1/publish', {
    method: 'POST',
    json: Object.assign(
      { project: project, audioSha256: audioSha256, splits: splits, packet: packet },
      extra || {}),
  });
};
Cloud.prototype.feed = function (query: any, artist: any, cursor: any) {
  var params = new URLSearchParams();
  if (query) params.set('q', query);
  if (artist) params.set('artist', artist);
  if (cursor) params.set('cursor', cursor);
  var q = params.toString();
  return this.request('/api/v1/feed' + (q ? '?' + q : ''));
};
Cloud.prototype.song = function (songId: any) {
  return this.request('/api/v1/songs/' + encodeURIComponent(songId));
};
Cloud.prototype.play = function (songId: any) {
  return this.request('/api/v1/songs/' + encodeURIComponent(songId) + '/play',
    { method: 'POST', json: {} });
};
Cloud.prototype.like = function (songId: any) {
  return this.request('/api/v1/songs/' + encodeURIComponent(songId) + '/like',
    { method: 'POST', json: {} });
};
Cloud.prototype.comment = function (songId: any, body: any) {
  return this.request('/api/v1/songs/' + encodeURIComponent(songId) + '/comments',
    { method: 'POST', json: { body: body } });
};
Cloud.prototype.royalties = function () { return this.request('/api/v1/royalties'); };
Cloud.prototype.reportEarnings = function (report: any) {
  return this.request('/api/v1/royalties/report', { method: 'POST', json: report });
};
Cloud.prototype.withdraw = function (amountCents: any) {
  return this.request('/api/v1/royalties/withdraw',
    { method: 'POST', json: { amountCents: amountCents } });
};
Cloud.prototype.signal = function (room: any, sender: any, kind: any, payload: any, target: any) {
  return this.request('/api/v1/signal', {
    method: 'POST',
    json: { room: room, sender: sender, kind: kind, payload: payload, target: target || null },
  });
};
Cloud.prototype.signals = function (room: any, after: any, target: any) {
  var params = new URLSearchParams({ room: room, after: String(after || 0) });
  if (target) params.set('target', target);
  return this.request('/api/v1/signal?' + params.toString());
};
Cloud.prototype.flush = async function () {
  var queue = JSON.parse(safeGet(QUEUE_KEY) || '[]');
  var left = [];
  for (var i = 0; i < queue.length; i++) {
    try {
      if (queue[i].kind === 'project') {
        await this.request('/api/v1/projects', {
          method: 'POST',
          json: { id: queue[i].project.id, title: queue[i].project.title, bpm: queue[i].project.bpm, data: queue[i].project },
        });
      }
    } catch (error: any) { left.push(queue[i]); }
  }
  safeSet(QUEUE_KEY, JSON.stringify(left));
  return { remaining: left.length };
};
// Room relay: socket first, then event stream, then polling.
Cloud.prototype.joinRoom = function (room: any, handlers: any) {
  handlers = handlers || {};
  var self = this;
  var after = 0;
  var closed = false;
  var socket: Any = null;
  var source: Any = null;
  var pollTimer: Any = null;
  function emitOp(row: any) {
    if (row && Number(row.seq) > after) after = Number(row.seq);
    if (handlers.onOp) handlers.onOp(row.op || row, row);
  }
  function startPoll() {
    if (pollTimer || closed) return;
    pollTimer = setInterval(function () {
      self.request('/api/v1/rooms/' + encodeURIComponent(room) + '/ops?after=' + after)
        .then(function (data: any) { (data.ops || []).forEach(emitOp); })
        .catch(function () { self.online = false; });
    }, 1200);
  }
  function startEvents() {
    if (typeof EventSource === 'undefined') { startPoll(); return; }
    source = new EventSource(self.base + '/api/v1/rooms/' +
      encodeURIComponent(room) + '/events?after=' + after);
    source.addEventListener('op', function (event: any) { emitOp(JSON.parse(event.data)); });
    source.addEventListener('presence', function (event: any) {
      if (handlers.onPresence) handlers.onPresence(JSON.parse(event.data));
    });
    source.onerror = function () {
      if (source) source.close();
      source = null;
      startPoll();
    };
  }
  try {
    var wsUrl = (self.base || location.origin).replace(/^http/, 'ws') +
      '/api/v1/rooms/' + encodeURIComponent(room) + '/socket';
    if (self.token) wsUrl += '?token=' + encodeURIComponent(self.token);
    socket = new WebSocket(wsUrl);
    socket.onmessage = function (event: any) {
      var message = JSON.parse(event.data);
      if (message.type === 'op') emitOp(message);
      if (message.type === 'presence' && handlers.onPresence) handlers.onPresence(message);
    };
    socket.onerror = function () { socket = null; startEvents(); };
    socket.onclose = function () { if (!closed) startEvents(); };
  } catch (e: any) { startEvents(); }
  return {
    send: function (op: any) {
      if (socket && socket.readyState === 1) {
        socket.send(JSON.stringify({ type: 'op', op: op }));
        return Promise.resolve({ relay: 'socket' });
      }
      return self.request('/api/v1/rooms/' + encodeURIComponent(room) + '/ops', {
        method: 'POST', json: { op: op },
      });
    },
    close: function () {
      closed = true;
      if (socket) socket.close();
      if (source) source.close();
      if (pollTimer) clearInterval(pollTimer);
    },
  };
};

export const FIFCloud = Cloud as any;
