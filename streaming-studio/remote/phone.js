// Pagina del cellulare: telecamera senza fili e telecomando per Studio Live.
import { loadPeer } from './libs.js';

const $ = s => document.querySelector(s);
const params = new URLSearchParams(location.hash.slice(1));
const HOST = params.get('h');
const KEY = params.get('k');
const SLOT = params.get('slot');
const SLOT_NAME = params.get('n') || 'Telecamera cellulare';
let peerOpts = { debug: 0 };
try { if (params.get('ps')) peerOpts = { ...peerOpts, ...JSON.parse(atob(params.get('ps'))) }; } catch { /* ignora */ }

const deviceName = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android' : 'Cellulare';

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.setAttribute('style', v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

function setConn(text, kind = '') {
  const c = $('#conn');
  c.textContent = text;
  c.className = 'pill' + (kind ? ' ' + kind : '');
}

// ---------------------------------------------------------------- schede

function showTab(id) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === id));
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === id));
  if (id === 'ctl') startControl();
}
document.querySelectorAll('.tab').forEach(t => (t.onclick = () => showTab(t.dataset.tab)));

if (!HOST || !KEY) {
  document.querySelector('main').innerHTML = '<p class="hint">Link incompleto: apri il link (o il QR) mostrato dal tablet in Studio Live → 📱 Cellulare.</p>';
  setConn('link non valido', 'err');
}

// ---------------------------------------------------------------- peer condiviso

let peerPromise = null;
function getPeer() {
  if (!peerPromise) {
    peerPromise = loadPeer().then(Peer => new Promise((resolve, reject) => {
      const p = new Peer(undefined, peerOpts);
      p.on('open', () => resolve(p));
      p.on('error', err => {
        if (err.type === 'peer-unavailable') setConn('tablet non raggiungibile', 'err');
        else if (['network', 'server-error', 'socket-error'].includes(err.type)) { setConn('senza connessione', 'err'); reject(err); }
      });
      p.on('disconnected', () => { if (!p.destroyed) setTimeout(() => p.reconnect(), 2000); });
    }));
    peerPromise.catch(() => { peerPromise = null; });
  }
  return peerPromise;
}

// ---------------------------------------------------------------- telecamera

let camStream = null;
let call = null;
let facing = 'environment';
let wakeLock = null;
let wantCam = false;

function camMsg(text) {
  const m = $('#camState');
  m.textContent = text || '';
  m.classList.toggle('hidden', !text);
}

if (!SLOT) {
  $('#btnCam').disabled = true;
  $('#camHint').textContent = 'Per usare il cellulare come telecamera apri il QR della sorgente «Telecamera cellulare» sul tablet (Proprietà → Collega il cellulare).';
} else {
  $('#camHint').textContent = `Il video andrà nella sorgente «${SLOT_NAME}». Tieni questa pagina aperta e lo schermo acceso.`;
}

async function getCamera() {
  const [w, h] = $('#selRes').value.split('x').map(Number);
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: facing, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } },
    audio: $('#chkMic').checked ? { echoCancellation: false, noiseSuppression: true } : false,
  });
}

async function startCam() {
  wantCam = true;
  $('#btnCam').disabled = true;
  try {
    camStream = await getCamera();
  } catch (e) {
    camMsg(e.name === 'NotAllowedError' ? 'Permesso negato: consenti la fotocamera nelle impostazioni del browser' : 'Fotocamera non disponibile');
    $('#btnCam').disabled = false;
    wantCam = false;
    return;
  }
  $('#preview').srcObject = camStream;
  $('#btnCam').textContent = '■ Ferma telecamera';
  $('#btnCam').classList.add('danger');
  $('#btnCam').disabled = false;
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* non supportato */ }
  connectCall();
}

async function connectCall() {
  if (!wantCam || !camStream) return;
  camMsg('Collegamento al tablet…');
  setConn('collegamento…');
  let peer;
  try { peer = await getPeer(); } catch { camMsg('Senza connessione a internet: nuovo tentativo…'); setTimeout(connectCall, 4000); return; }
  call = peer.call(HOST, camStream, { metadata: { key: KEY, slot: SLOT, name: deviceName } });
  const thisCall = call;
  const pc = call.peerConnection;
  pc?.addEventListener('connectionstatechange', () => {
    if (thisCall !== call) return;
    if (pc.connectionState === 'connected') { camMsg(''); setConn('in onda sul tablet', 'ok'); tuneBitrate(pc); }
    if (pc.connectionState === 'failed') retry();
  });
  call.on('close', () => { if (thisCall === call) retry(); });
  call.on('error', () => { if (thisCall === call) retry(); });
  setTimeout(() => { if (thisCall === call && pc?.connectionState !== 'connected') retry(); }, 15000);
}

function retry() {
  if (!wantCam) return;
  setConn('riconnessione…', 'err');
  camMsg('Tablet non raggiungibile: Studio Live è aperto? Nuovo tentativo…');
  try { call?.close(); } catch { /* ignora */ }
  call = null;
  setTimeout(connectCall, 3000);
}

async function tuneBitrate(pc) {
  const [w] = $('#selRes').value.split('x').map(Number);
  const max = w >= 1920 ? 6_000_000 : w >= 1280 ? 3_500_000 : 1_500_000;
  for (const s of pc.getSenders()) {
    if (s.track?.kind !== 'video') continue;
    const p = s.getParameters();
    if (!p.encodings?.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = max;
    p.degradationPreference = 'maintain-resolution';
    try { await s.setParameters(p); } catch { /* ignora */ }
  }
}

function stopCam() {
  wantCam = false;
  try { call?.close(); } catch { /* ignora */ }
  call = null;
  camStream?.getTracks().forEach(t => t.stop());
  camStream = null;
  $('#preview').srcObject = null;
  wakeLock?.release().catch(() => {});
  $('#btnCam').textContent = '▶ Avvia telecamera';
  $('#btnCam').classList.remove('danger');
  camMsg('Telecamera spenta');
  setConn('non collegato');
}

// Cambia fotocamera/qualità senza interrompere il collegamento.
async function replaceTracks() {
  if (!camStream) return;
  const old = camStream;
  try { camStream = await getCamera(); } catch { return; }
  $('#preview').srcObject = camStream;
  const pc = call?.peerConnection;
  if (pc) {
    for (const s of pc.getSenders()) {
      const t = camStream.getTracks().find(x => x.kind === s.track?.kind);
      if (t) await s.replaceTrack(t);
    }
    // Se è stato attivato l'audio dopo l'avvio serve una nuova chiamata.
    const hadAudio = old.getAudioTracks().length > 0, hasAudio = camStream.getAudioTracks().length > 0;
    if (hadAudio !== hasAudio) { try { call.close(); } catch { /* ignora */ } }
  }
  old.getTracks().forEach(t => t.stop());
}

$('#btnCam').onclick = () => (wantCam ? stopCam() : startCam());
$('#btnFlip').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; $('#preview').style.transform = facing === 'user' ? 'scaleX(-1)' : ''; replaceTracks(); };
$('#selRes').onchange = replaceTracks;
$('#chkMic').onchange = replaceTracks;
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && wantCam) { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* ignora */ } }
});

// ---------------------------------------------------------------- telecomando

let conn = null;
let ctlStarted = false;
let state = null;
let editing = null; // id del testo in modifica (per non sovrascriverlo)

async function startControl() {
  if (ctlStarted || !HOST) return;
  ctlStarted = true;
  connectControl();
}

async function connectControl() {
  setConn('collegamento…');
  let peer;
  try { peer = await getPeer(); } catch { setTimeout(connectControl, 4000); return; }
  conn = peer.connect(HOST, { metadata: { key: KEY, name: deviceName }, reliable: true });
  const c = conn;
  c.on('open', () => setConn('telecomando collegato', 'ok'));
  c.on('data', msg => { if (msg?.t === 'state') { state = msg; renderControl(); } });
  const lost = () => {
    if (c !== conn) return;
    setConn('riconnessione…', 'err');
    $('#ctlBody').prepend(el('p', { class: 'hint' }, 'Collegamento perso: Studio Live è aperto sul tablet? Nuovo tentativo…'));
    setTimeout(connectControl, 3000);
  };
  c.on('close', lost);
  c.on('error', lost);
  setTimeout(() => { if (c === conn && !c.open) { try { c.close(); } catch { /* ignora */ } lost(); } }, 12000);
}

const send = msg => { if (conn?.open) conn.send(msg); };

function renderControl() {
  const s = state;
  if (!s) return;
  const body = $('#ctlBody');
  const active = document.activeElement;
  if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) return; // non interrompere chi sta scrivendo

  const status = el('div', { class: 'status' },
    el('span', { class: s.status.live === 'live' ? 'live' : '' }, s.status.live === 'live' ? '● IN DIRETTA' : s.status.live === 'connecting' ? 'connessione…' : 'offline'),
    s.status.rec ? el('span', { class: 'rec' }, '● REC') : null);

  const replay = el('div', { class: 'card' }, el('h3', {}, 'Replay'),
    s.replay.active
      ? el('button', { class: 'big on', onclick: () => send({ t: 'stopReplay' }) }, '■ Torna al live')
      : el('button', { class: 'big replay', onclick: () => send({ t: 'replay' }) }, s.replay.buffer ? '⟲ REPLAY 10s' : '⟲ REPLAY (attiva buffer)'),
    el('button', { onclick: () => send({ t: 'highlight' }) }, '★ Segna highlight'));

  const scenes = el('div', { class: 'card' }, el('h3', {}, 'Scene'),
    el('div', { class: 'grid' }, s.scenes.map((sc, i) => el('button', { class: sc.id === s.active ? 'on' : '', onclick: () => send({ t: 'scene', id: sc.id }) }, `${i + 1}. ${sc.name}`))));

  const overlays = el('div', { class: 'card' }, el('h3', {}, 'Overlay e sorgenti della scena'),
    ...s.items.map(it => {
      const row = el('div', { class: 'item' },
        el('span', {}, it.icon), el('span', { class: 'name' }, it.name),
        el('button', { class: it.visible ? 'on' : '', onclick: () => send({ t: 'visible', id: it.id, v: !it.visible }) }, it.visible ? 'Visibile' : 'Nascosto'));
      if (it.fields) {
        const labels = { title: 'Nome / titolo', subtitle: 'Ruolo', text: 'Testo che scorre', label: 'Etichetta' };
        const inputs = Object.entries(it.fields).map(([k, v]) => {
          const inp = el(k === 'text' ? 'textarea' : 'input', k === 'text' ? {} : { type: 'text', value: v });
          if (k === 'text') inp.value = v;
          return [k, inp];
        });
        const extra = it.timer ? el('div', { class: 'row' },
          el('button', { class: it.timer.running ? 'on' : '', onclick: () => send({ t: 'timer', id: it.id, action: 'start' }) }, '▶ Avvia'),
          el('button', { onclick: () => send({ t: 'timer', id: it.id, action: 'pause' }) }, '⏸ Pausa'),
          el('button', { onclick: () => send({ t: 'timer', id: it.id, action: 'reset' }) }, '⏮ Azzera')) : null;
        return el('div', { class: 'fieldbox' }, row, extra,
          ...inputs.map(([k, inp]) => el('label', {}, labels[k] || k, inp)),
          el('button', { onclick: () => { send({ t: 'fields', id: it.id, values: Object.fromEntries(inputs.map(([k, inp]) => [k, inp.value])) }); document.activeElement?.blur(); } }, 'Aggiorna'));
      }
      if (it.type !== 'text') return row;
      const ta = el('textarea', { onfocus: () => { editing = it.id; }, onblur: () => { editing = null; } }, it.text || '');
      return el('div', {}, row, ta, el('button', { onclick: () => { send({ t: 'text', id: it.id, text: ta.value }); ta.blur(); } }, 'Aggiorna testo'));
    }));

  let volley = null;
  if (s.volley) {
    const v = s.volley;
    volley = el('div', { class: 'card' }, el('h3', {}, `Punteggio · set ${v.set}`),
      el('div', { class: 'score' },
        el('div', { class: 'team', style: `border-color:${v.home.color}` }, (v.serving === 'home' ? '🏐 ' : '') + v.home.name),
        el('div', { class: 'pts' }, `${v.score.home}-${v.score.away}`),
        el('div', { class: 'team', style: `border-color:${v.away.color}` }, (v.serving === 'away' ? '🏐 ' : '') + v.away.name)),
      el('div', { class: 'hint', style: 'text-align:center' }, `Set ${v.won.home}-${v.won.away}${v.over ? ' · partita finita' : ''}`),
      el('div', { class: 'row' },
        el('button', { onclick: () => send({ t: 'point', team: 'home' }) }, `+1 ${v.home.short}`),
        el('button', { onclick: () => send({ t: 'point', team: 'away' }) }, `+1 ${v.away.short}`)),
      el('div', { class: 'row' },
        el('button', { onclick: () => send({ t: 'timeout', team: 'home' }) }, `T.O. ${v.home.short}`),
        el('button', { onclick: () => send({ t: 'undo' }) }, '↶ Annulla'),
        el('button', { onclick: () => send({ t: 'timeout', team: 'away' }) }, `T.O. ${v.away.short}`)));
  }
  body.replaceChildren(status, replay, volley, scenes, overlays);
}

// Avvio: va fatto alla fine, quando tutto il codice della pagina è pronto.
if (HOST && KEY) showTab(params.get('mode') === 'ctl' ? 'ctl' : 'cam');
