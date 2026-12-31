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

  // Handle + passphrase accounts over the versioned API. The fif-cloud
  // client carries the bearer token; guests listen, accounts publish.
  function cloud() {
    if (!endpoint()) throw new Error('No server endpoint configured. Local mode is active.');
    const c = new root.FIFCloud({ baseUrl: endpoint(), token: token() });
    return c;
  }
  async function register(handle, passphrase, name) {
    const data = await cloud().signUp(handle, passphrase, name);
    const cfg = config();
    cfg.token = data.token; cfg.name = data.user.displayName; cfg.handle = data.user.handle;
    saveConfig(cfg);
    return data;
  }
  async function login(handle, passphrase) {
    const data = await cloud().signIn(handle, passphrase);
    const cfg = config();
    cfg.token = data.token; cfg.name = data.user.displayName; cfg.handle = data.user.handle;
    saveConfig(cfg);
    return data;
  }
  async function logout() {
    try { await cloud().signOut(); } catch (e) { /* local sign-out still happens */ }
    const cfg = config(); delete cfg.token; delete cfg.handle; saveConfig(cfg);
  }

  async function cloudSaveProject(project) { return cloud().saveProject(project); }
  async function cloudListProjects() { return cloud().listProjects(); }
  async function cloudLoadProject(id) {
    const data = await cloud().loadProject(id);
    return { project: data.project, version: data.version, updatedAt: data.updatedAt };
  }
  async function cloudFeed(query, artist) { return cloud().feed(query, artist); }
  async function cloudPublishSong(project, wavBlob, splits, packet) {
    const c = cloud();
    const uploaded = await c.uploadAudio(wavBlob);
    return c.publish(project, uploaded.sha256, splits, packet);
  }
  async function cloudSong(id) { return cloud().song(id); }
  async function cloudPlay(id) { return cloud().play(id); }
  async function cloudLike(id) { return cloud().like(id); }
  async function cloudComment(id, text) { return cloud().comment(id, text); }
  async function cloudProfile(handle) { return cloud().profile(handle); }
  async function cloudFollow(handle, follow) { return cloud().follow(handle, follow); }
  async function cloudRoyalties() { return cloud().royalties(); }
  async function cloudReportEarnings(report) { return cloud().reportEarnings(report); }
  async function cloudWithdraw(amountCents) { return cloud().withdraw(amountCents); }
  async function cloudUploadVideo(blob) { return cloud().uploadVideo(blob); }
  async function cloudFlush() { return cloud().flush(); }
  async function distributionIntake(pkg) {
    return api('/api/distribution/intake', { method: 'POST', body: JSON.stringify(pkg) });
  }

  // Room relay collaboration over server-sent events.
  function joinRoom(roomId, onOp, onPresence) {
    // Socket relay first, then event stream, then polling (fif-cloud).
    return cloud().joinRoom(roomId, { onOp, onPresence });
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
    cloud, cloudFeed, cloudPublishSong, cloudSong, cloudPlay, cloudLike, cloudComment,
    cloudProfile, cloudFollow, cloudRoyalties, cloudReportEarnings, cloudWithdraw,
    cloudUploadVideo, cloudFlush,
    distributionIntake, joinRoom, peerHost, peerJoin,
  };
})(typeof self !== 'undefined' ? self : this);
