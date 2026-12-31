// Frozen In Flames: Ignition — cloud client and live collaboration
// Talks to the Ignition server when an endpoint is configured; local
// mode otherwise, labeled honestly. By Aries Drake Hilton.
(function (root) {
  'use strict';

  function config() {
    try { return JSON.parse(localStorage.getItem('fif-cloud') || '{}'); }
    catch (e) { return {}; }
  }
  function saveConfig(cfg) { localStorage.setItem('fif-cloud', JSON.stringify(cfg)); }
  function endpoint() { return (config().endpoint || '').replace(/\/$/, ''); }
  function token() { return config().token || ''; }
  function isCloud() { return !!endpoint(); }

  async function api(path, options) {
    if (!endpoint()) throw new Error('No server endpoint configured. Local mode is active.');
    const opts = options || {};
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (token()) opts.headers.Authorization = 'Bearer ' + token();
    const res = await fetch(endpoint() + path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Server answered ' + res.status));
    return data;
  }

  async function register(email, password, name) {
    const data = await api('/api/register', { method: 'POST', body: JSON.stringify({ email, password, name }) });
    const cfg = config(); cfg.token = data.token; cfg.name = data.name; cfg.email = email; saveConfig(cfg);
    return data;
  }
  async function login(email, password) {
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    const cfg = config(); cfg.token = data.token; cfg.name = data.name; cfg.email = email; saveConfig(cfg);
    return data;
  }
  function logout() { const cfg = config(); delete cfg.token; saveConfig(cfg); }

  async function cloudSaveProject(project) {
    return api('/api/projects', { method: 'POST', body: JSON.stringify({ project }) });
  }
  async function cloudListProjects() { return api('/api/projects'); }
  async function cloudLoadProject(id) { return api('/api/projects/' + encodeURIComponent(id)); }
  async function cloudFeed() { return api('/api/feed'); }
  async function cloudPublish(item) {
    return api('/api/feed', { method: 'POST', body: JSON.stringify(item) });
  }
  async function cloudLike(id) { return api('/api/feed/' + id + '/like', { method: 'POST', body: '{}' }); }
  async function cloudComment(id, text) {
    return api('/api/feed/' + id + '/comment', { method: 'POST', body: JSON.stringify({ text }) });
  }
  async function distributionIntake(pkg) {
    return api('/api/distribution/intake', { method: 'POST', body: JSON.stringify(pkg) });
  }

  // Room relay collaboration over server-sent events.
  function joinRoom(roomId, onOp, onPresence) {
    if (!endpoint()) throw new Error('Configure a server endpoint to join a room, or use peer link below.');
    const source = new EventSource(endpoint() + '/api/rooms/' + encodeURIComponent(roomId) + '/events');
    source.addEventListener('op', (e) => { try { onOp(JSON.parse(e.data)); } catch (err) {} });
    source.addEventListener('presence', (e) => { try { onPresence(JSON.parse(e.data)); } catch (err) {} });
    return {
      send(op) {
        return api('/api/rooms/' + encodeURIComponent(roomId) + '/ops', {
          method: 'POST', body: JSON.stringify(op),
        });
      },
      close() { source.close(); },
    };
  }

  // Peer-to-peer collaboration with copy-paste signaling: no server.
  function peerHost(onMessage, onOpen) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    const channel = pc.createDataChannel('ignition');
    channel.onmessage = (e) => { try { onMessage(JSON.parse(e.data)); } catch (err) {} };
    channel.onopen = () => onOpen && onOpen();
    return {
      pc, channel,
      async offer() {
        const desc = await pc.createOffer();
        await pc.setLocalDescription(desc);
        await iceComplete(pc);
        return btoa(JSON.stringify(pc.localDescription));
      },
      async acceptAnswer(code) {
        await pc.setRemoteDescription(JSON.parse(atob(code)));
      },
      send(obj) { if (channel.readyState === 'open') channel.send(JSON.stringify(obj)); },
    };
  }
  function peerJoin(onMessage, onOpen) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    let channel = null;
    pc.ondatachannel = (e) => {
      channel = e.channel;
      channel.onmessage = (ev) => { try { onMessage(JSON.parse(ev.data)); } catch (err) {} };
      channel.onopen = () => onOpen && onOpen();
    };
    return {
      pc,
      async answer(offerCode) {
        await pc.setRemoteDescription(JSON.parse(atob(offerCode)));
        const desc = await pc.createAnswer();
        await pc.setLocalDescription(desc);
        await iceComplete(pc);
        return btoa(JSON.stringify(pc.localDescription));
      },
      send(obj) { if (channel && channel.readyState === 'open') channel.send(JSON.stringify(obj)); },
    };
  }
  function iceComplete(pc) {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve();
      const check = () => { if (pc.iceGatheringState === 'complete') { pc.removeEventListener('icegatheringstatechange', check); resolve(); } };
      pc.addEventListener('icegatheringstatechange', check);
      setTimeout(resolve, 2500);
    });
  }

  root.FIFSocial = {
    config, saveConfig, endpoint, token, isCloud, api,
    register, login, logout,
    cloudSaveProject, cloudListProjects, cloudLoadProject,
    cloudFeed, cloudPublish, cloudLike, cloudComment,
    distributionIntake, joinRoom, peerHost, peerJoin,
  };
})(typeof self !== 'undefined' ? self : this);
