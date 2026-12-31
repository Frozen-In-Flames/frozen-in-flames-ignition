// Frozen In Flames: Ignition — cloud integration and collaboration, typed.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
import { FIFCloud } from './fif-cloud';
// Frozen In Flames: Ignition — cloud client and live collaboration
// Talks to the Ignition server when an endpoint is configured; local
// mode otherwise, labeled honestly. By Aries Drake Hilton.

function config() {
  try { return JSON.parse(localStorage.getItem('fif-cloud') || '{}'); }
  catch (e: any) { return {}; }
}
function saveConfig(cfg: any) { localStorage.setItem('fif-cloud', JSON.stringify(cfg)); }
const DEFAULT_ENDPOINT = 'https://frozen-in-flames.apps.grok.bot';
function endpoint() {
  const cfg = config();
  // Live backend is the default; an explicitly saved empty endpoint means local mode.
  const raw = cfg.endpoint === undefined ? DEFAULT_ENDPOINT : cfg.endpoint;
  return String(raw || '').replace(/\/$/, '');
}
function token() { return config().token || ''; }
function isCloud() { return !!endpoint(); }

async function api(path: any, options: any) {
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
  const c = new FIFCloud({ baseUrl: endpoint(), token: token() });
  return c;
}
async function register(handle: any, passphrase: any, name: any) {
  const data = await cloud().signUp(handle, passphrase, name);
  const cfg = config();
  cfg.token = data.token; cfg.name = data.user.displayName; cfg.handle = data.user.handle;
  saveConfig(cfg);
  return data;
}
async function login(handle: any, passphrase: any) {
  const data = await cloud().signIn(handle, passphrase);
  const cfg = config();
  cfg.token = data.token; cfg.name = data.user.displayName; cfg.handle = data.user.handle;
  saveConfig(cfg);
  return data;
}
async function logout() {
  try { await cloud().signOut(); } catch (e: any) { /* local sign-out still happens */ }
  const cfg = config(); delete cfg.token; delete cfg.handle; saveConfig(cfg);
}

async function cloudSaveProject(project: any) { return cloud().saveProject(project); }
async function cloudListProjects() { return cloud().listProjects(); }
async function cloudLoadProject(id: any) {
  const data = await cloud().loadProject(id);
  return { project: data.project, version: data.version, updatedAt: data.updatedAt };
}
async function cloudFeed(query: any, artist: any) { return cloud().feed(query, artist); }
async function cloudPublishSong(project: any, wavBlob: any, splits: any, packet: any) {
  const c = cloud();
  const uploaded = await c.uploadAudio(wavBlob);
  return c.publish(project, uploaded.sha256, splits, packet);
}
async function cloudSong(id: any) { return cloud().song(id); }
async function cloudPlay(id: any) { return cloud().play(id); }
async function cloudLike(id: any) { return cloud().like(id); }
async function cloudComment(id: any, text: any) { return cloud().comment(id, text); }
async function cloudProfile(handle: any) { return cloud().profile(handle); }
async function cloudFollow(handle: any, follow: any) { return cloud().follow(handle, follow); }
async function cloudRoyalties() { return cloud().royalties(); }
async function cloudReportEarnings(report: any) { return cloud().reportEarnings(report); }
async function cloudWithdraw(amountCents: any) { return cloud().withdraw(amountCents); }
async function cloudUploadVideo(blob: any) { return cloud().uploadVideo(blob); }
async function cloudFlush() { return cloud().flush(); }
async function distributionIntake(pkg: any) {
  return api('/api/distribution/intake', { method: 'POST', body: JSON.stringify(pkg) });
}

// Room relay collaboration over server-sent events.
function joinRoom(roomId: any, onOp: any, onPresence: any) {
  // Socket relay first, then event stream, then polling (fif-cloud).
  return cloud().joinRoom(roomId, { onOp, onPresence });
}

// Peer-to-peer collaboration with copy-paste signaling: no server.
function peerHost(onMessage: any, onOpen: any) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = pc.createDataChannel('ignition');
  channel.onmessage = (e: any) => { try { onMessage(JSON.parse(e.data)); } catch (err: any) {} };
  channel.onopen = () => onOpen && onOpen();
  return {
    pc, channel,
    async offer() {
      const desc = await pc.createOffer();
      await pc.setLocalDescription(desc);
      await iceComplete(pc);
      return btoa(JSON.stringify(pc.localDescription));
    },
    async acceptAnswer(code: any) {
      await pc.setRemoteDescription(JSON.parse(atob(code)));
    },
    send(obj: any) { if (channel.readyState === 'open') channel.send(JSON.stringify(obj)); },
  };
}
function peerJoin(onMessage: any, onOpen: any) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  let channel: Any = null;
  pc.ondatachannel = (e: any) => {
    channel = e.channel;
    channel.onmessage = (ev: any) => { try { onMessage(JSON.parse(ev.data)); } catch (err: any) {} };
    channel.onopen = () => onOpen && onOpen();
  };
  return {
    pc,
    async answer(offerCode: any) {
      await pc.setRemoteDescription(JSON.parse(atob(offerCode)));
      const desc = await pc.createAnswer();
      await pc.setLocalDescription(desc);
      await iceComplete(pc);
      return btoa(JSON.stringify(pc.localDescription));
    },
    send(obj: any) { if (channel && channel.readyState === 'open') channel.send(JSON.stringify(obj)); },
  };
}
function iceComplete(pc: any) {
  return new Promise((resolve: any) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const check = () => { if (pc.iceGatheringState === 'complete') { pc.removeEventListener('icegatheringstatechange', check); resolve(); } };
    pc.addEventListener('icegatheringstatechange', check);
    setTimeout(resolve, 2500);
  });
}

export const FIFSocial = {
  config, saveConfig, endpoint, token, isCloud, api, DEFAULT_ENDPOINT,
  register, login, logout,
  cloudSaveProject, cloudListProjects, cloudLoadProject,
  cloud, cloudFeed, cloudPublishSong, cloudSong, cloudPlay, cloudLike, cloudComment,
  cloudProfile, cloudFollow, cloudRoyalties, cloudReportEarnings, cloudWithdraw,
  cloudUploadVideo, cloudFlush,
  distributionIntake, joinRoom, peerHost, peerJoin,
};

