// Studio Live — regia di streaming per tablet nel browser.
import { TYPES, typeFields, cameraZoomInfo } from './sources.js';
import { Compositor } from './compositor.js';
import { AudioEngine } from './audio.js';
import { Editor } from './editor.js';
import { Recorder, WhipPublisher, RelayPublisher, WakeLock } from './output.js';
import { capabilities, listDevices, fileToDataURL, shrinkImage } from './media.js';
import { initSport } from '../sport/index.js';
import { initRemote } from '../remote/host.js';
import { diagnoseRelay } from '../remote/relaycheck.js';
import { measureUpload, chooseProfile, lowerProfile, PROFILES, fmtMbps } from './network.js';
import { initLayout } from './layout.js';
import { PersistentFiles } from './filestore.js';
import { looksLikeImage } from '../remote/external.js';
import { registerBuiltinOverlays, pickSiteImages } from '../overlays/builtin.js';

const $ = sel => document.querySelector(sel);
const uid = () => Math.random().toString(36).slice(2, 10);
const STORAGE_KEY = 'studioLive.v1';

const RTMP_PRESETS = {
  restream: 'rtmp://live.restream.io/live',
  youtube: 'rtmp://a.rtmp.youtube.com/live2',
  twitch: 'rtmp://live.twitch.tv/app',
  facebook: 'rtmps://live-api-s.facebook.com:443/rtmp',
};
const WHIP_PRESETS = {
  twitch: 'https://g.webrtc.live-video.net:4443/v2/offer',
};

const DEFAULT_SETTINGS = {
  resolution: '1280x720', fps: 30, videoBitrate: 2500, audioBitrate: 128,
  streamMode: 'whip', whipPreset: 'custom', whipUrl: '', whipToken: '',
  relayUrl: '', relayToken: '', rtmpPreset: 'youtube', rtmpUrl: RTMP_PRESETS.youtube, streamKey: '',
  micDeviceId: '', echoCancellation: false, noiseSuppression: true, autoGainControl: false, monitor: false,
  micEnabled: true, micVolume: 1, micMuted: false,
  transition: 'fade', transitionDur: 400,
  recordClean: true,
  autoQuality: true,
};

// ---------------------------------------------------------------- stato

function makeItem(type, name, geom, settings = {}) {
  return {
    id: uid(), type, name, visible: true, locked: false, opacity: 1,
    x: 0, y: 0, w: 320, h: 180, ...geom,
    settings: { ...TYPES[type].defaults(), ...settings },
    audio: { volume: 1, muted: false },
  };
}

function defaultScenes(W, H) {
  const s1 = {
    id: uid(), name: 'Inizio',
    items: [
      makeItem('color', 'Sfondo', { x: 0, y: 0, w: W, h: H }, { gradient: true }),
      makeItem('text', 'Titolo', { x: Math.round(W * 0.08), y: Math.round(H * 0.38) }, { text: 'La diretta inizia a breve', size: Math.round(H / 11) }),
      makeItem('text', 'Orologio', { x: Math.round(W * 0.08), y: Math.round(H * 0.55) }, { text: '{ora}', size: Math.round(H / 18), bold: false, color: '#c9d3ff' }),
    ],
  };
  const s2 = {
    id: uid(), name: 'In diretta',
    items: [makeItem('color', 'Sfondo', { x: 0, y: 0, w: W, h: H }, { color: '#000000' })],
  };
  return [s1, s2];
}

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (raw?.scenes?.length) {
      raw.settings = { ...DEFAULT_SETTINGS, ...raw.settings };
      return raw;
    }
  } catch { /* stato corrotto: si riparte da zero */ }
  const settings = { ...DEFAULT_SETTINGS };
  const [W, H] = settings.resolution.split('x').map(Number);
  const scenes = defaultScenes(W, H);
  return { settings, scenes, activeSceneId: scenes[0].id };
}

const state = loadState();
let selectedId = null;
let saveTimer = null;

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state, (k, v) => (k.startsWith('_') ? undefined : v)));
    } catch (e) {
      toast('Spazio di salvataggio esaurito: usa immagini più piccole.', 'error');
    }
  }, 300);
}

const dims = () => state.settings.resolution.split('x').map(Number);
const activeScene = () => state.scenes.find(s => s.id === state.activeSceneId) || state.scenes[0];
const selectedItem = () => activeScene()?.items.find(i => i.id === selectedId) || null;
const sceneOf = itemId => state.scenes.find(s => s.items.some(i => i.id === itemId));

// ---------------------------------------------------------------- motori

const programCanvas = $('#program');
const runtimes = new Map();
// itemId -> File (video locali), salvati anche sul tablet (IndexedDB).
const BOOT_GUARD = 'studioLive.bootGuard';
const files = new PersistentFiles((err, file) => toast(`Non riesco a salvare «${file?.name || 'video'}» sul tablet (${err?.name || 'errore'}): funziona ora, ma dopo la riapertura dell'app andrà riselezionato.`, 'error'));
const audio = new AudioEngine();
const compositor = new Compositor(programCanvas, runtimes);
const recorder = new Recorder();
const wakeLock = new WakeLock();
let publisher = null;
let liveState = 'off';
let liveSince = 0;
let recSince = 0;
let micStream = null;
let outStream = null;
let outFps = 0;
let cleanStream = null;
let cleanFps = 0;

function getOutStream() {
  const fps = Number(state.settings.fps);
  if (!outStream || outFps !== fps) {
    const v = programCanvas.captureStream(fps).getVideoTracks()[0];
    outStream = new MediaStream([v, audio.track]);
    outFps = fps;
  }
  return outStream;
}

// Feed pulito: la partita senza replay (per registrazione e buffer dei replay).
function getCleanStream() {
  const fps = Number(state.settings.fps);
  if (!cleanStream || cleanFps !== fps) {
    const v = compositor.clean.captureStream(fps).getVideoTracks()[0];
    cleanStream = new MediaStream([v, audio.track]);
    cleanFps = fps;
  }
  return cleanStream;
}

// ---------------------------------------------------------------- runtime sorgenti

async function ensureRuntime(item, { force = false, fresh = false } = {}) {
  const type = TYPES[item.type];
  if (!type) return;
  if (runtimes.has(item.id) && !force) return;
  // Un'immagine che non si era caricata riprende le sue proporzioni quando funziona.
  if (type.fitOnRecover && runtimes.get(item.id)?.error) fresh = true;
  releaseRuntime(item.id);
  if (type.needsGesture && !force) {
    runtimes.set(item.id, { error: 'Tocca "Avvia condivisione" nelle proprietà', release() {} });
    return;
  }
  const placeholder = { loading: true, release() {} };
  runtimes.set(item.id, placeholder);
  renderSources();
  try {
    const rt = await type.create(item, { audio, files });
    if (runtimes.get(item.id) !== placeholder) { rt.release(); return; }
    rt.onerror = () => { renderSources(); if (selectedId === item.id) renderProps(); };
    runtimes.set(item.id, rt);
    if (rt.audioChannel) audio.setActive(item.id, sceneOf(item.id)?.id === state.activeSceneId, 0);
    if (fresh && type.size) await fitNatural(item, type, rt);
  } catch (err) {
    if (runtimes.get(item.id) !== placeholder) return;
    let msg = err?.message || String(err);
    if (err?.name === 'NotAllowedError') msg = 'Permesso negato: consentilo nelle impostazioni del browser';
    if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') msg = 'Dispositivo non trovato';
    runtimes.set(item.id, { error: msg, release() {} });
  }
  renderSources();
  renderMixer();
  if (selectedId === item.id) renderProps();
}

async function fitNatural(item, type, rt) {
  let [w, h] = type.size(rt);
  if ((!w || !h) && rt.el instanceof HTMLVideoElement) {
    await new Promise(r => { rt.el.addEventListener('loadedmetadata', r, { once: true }); setTimeout(r, 3000); });
    [w, h] = type.size(rt);
  }
  if (!w || !h) return;
  const [W, H] = dims();
  const k = ['image', 'imageUrl', 'siteImage'].includes(item.type) ? Math.min(W / w, H / h, 1) : Math.min(W / w, H / h);
  item.w = Math.round(w * k);
  item.h = Math.round(h * k);
  item.x = Math.round((W - item.w) / 2);
  item.y = Math.round((H - item.h) / 2);
  save();
}

function releaseRuntime(id) {
  const rt = runtimes.get(id);
  if (rt) { try { rt.release?.(); } catch { /* ignora */ } runtimes.delete(id); }
  audio.remove(id);
}

// ---------------------------------------------------------------- scene

function setActiveScene(id) {
  const scene = state.scenes.find(s => s.id === id);
  if (!scene) return;
  state.activeSceneId = id;
  const type = $('#transitionType').value;
  const duration = Number($('#transitionDur').value);
  compositor.setScene(scene, { type, duration });
  for (const it of scene.items) if (it.visible) ensureRuntime(it);
  for (const s of state.scenes) {
    for (const it of s.items) audio.setActive(it.id, s.id === id, type === 'cut' ? 0.01 : duration / 1000);
  }
  if (!scene.items.some(i => i.id === selectedId)) selectedId = null;
  renderScenes(); renderSources(); renderProps(); renderMixer();
  save();
}

function addScene() {
  const name = prompt('Nome della nuova scena:', `Scena ${state.scenes.length + 1}`);
  if (!name) return;
  const scene = { id: uid(), name, items: [] };
  state.scenes.push(scene);
  setActiveScene(scene.id);
}

function cloneItem(it) {
  const copy = JSON.parse(JSON.stringify(it, (k, v) => (k.startsWith('_') ? undefined : v)));
  copy.id = uid();
  if (files.has(it.id)) files.set(copy.id, files.get(it.id));
  return copy;
}

function duplicateScene() {
  const src = activeScene();
  const scene = { id: uid(), name: `${src.name} (copia)`, items: src.items.map(cloneItem) };
  state.scenes.splice(state.scenes.indexOf(src) + 1, 0, scene);
  scene.items.forEach(it => ensureRuntime(it));
  setActiveScene(scene.id);
}

function renameScene() {
  const s = activeScene();
  const name = prompt('Nuovo nome della scena:', s.name);
  if (name) { s.name = name; renderScenes(); save(); }
}

function deleteScene() {
  if (state.scenes.length <= 1) return toast('Serve almeno una scena.');
  const s = activeScene();
  if (!confirm(`Eliminare la scena "${s.name}"?`)) return;
  s.items.forEach(it => releaseRuntime(it.id));
  const idx = state.scenes.indexOf(s);
  state.scenes.splice(idx, 1);
  setActiveScene(state.scenes[Math.max(0, idx - 1)].id);
}

// ---------------------------------------------------------------- sorgenti

const filePicker = $('#filePicker');
function pickFile(accept) {
  return new Promise(resolve => {
    filePicker.accept = accept;
    filePicker.value = '';
    filePicker.onchange = () => resolve(filePicker.files[0] || null);
    filePicker.click();
  });
}

// Su Android il file scelto dalla galleria resta leggibile solo per poco:
// lo copiamo subito in memoria e da lì in poi usiamo sempre la copia.
async function copyLocalFile(file) {
  const mb = file.size / 1048576;
  if (mb > 150 && !confirm(`Il video «${file.name}» è molto grande (${Math.round(mb)} MB) e potrebbe rallentare il tablet. Usarlo lo stesso?`)) return null;
  if (mb > 20) toast(`Carico «${file.name}» (${Math.round(mb)} MB)…`);
  try {
    const buf = await file.arrayBuffer();
    return new File([buf], file.name, { type: file.type || 'video/mp4', lastModified: file.lastModified });
  } catch (err) {
    toast(`Non riesco a leggere «${file.name}» (${err?.name || err}). Prova a copiarlo prima nella cartella Download del tablet e sceglierlo da lì.`, 'error');
    return null;
  }
}

async function addSource(type) {
  const def = TYPES[type];
  const [W, H] = dims();
  const scene = activeScene();
  const count = scene.items.filter(i => i.type === type).length;
  const name = def.label + (count ? ` ${count + 1}` : '');
  let item;

  if (type === 'image' || type === 'video') {
    const file = await pickFile(def.file);
    if (!file) return;
    if (type === 'image') {
      const src = await shrinkImage(await fileToDataURL(file));
      item = makeItem(type, file.name.replace(/\.\w+$/, '') || name, { x: 0, y: 0, w: W, h: H }, { src });
    } else {
      const copy = await copyLocalFile(file);
      if (!copy) return;
      item = makeItem(type, file.name.replace(/\.\w+$/, '') || name, { x: 0, y: 0, w: W, h: H }, { fileName: file.name });
      files.set(item.id, copy);
    }
  } else if (type === 'text') {
    item = makeItem(type, name, { x: Math.round(W * 0.05), y: Math.round(H * 0.8) }, { size: Math.round(H / 14), bgOn: true, bg: '#c0262d' });
  } else if (type === 'imageUrl' || type === 'webPage') {
    const url = prompt(type === 'imageUrl' ? 'Indirizzo dell\'immagine (https://…):' : 'Indirizzo della pagina di overlay (https://…):', 'https://');
    if (!url || !/^https?:\/\/./.test(url)) return;
    // Un indirizzo che non finisce con .png/.jpg/… è quasi sempre una pagina web.
    if (type === 'imageUrl' && !looksLikeImage(url) && confirm('Questo indirizzo sembra una pagina web, non un\'immagine.\n\nVuoi aggiungerlo come «Pagina web (overlay)»? (Annulla = tienilo come immagine)')) {
      type = 'webPage';
    }
    item = makeItem(type, type === 'webPage' ? TYPES.webPage.label : name, { x: 0, y: 0, w: W, h: H }, { url: url.trim() });
  } else if (type === 'lowerThird') {
    item = makeItem(type, name, { x: Math.round(W * 0.05), y: Math.round(H * 0.72) }, { size: Math.round(H / 18) });
  } else if (type === 'ticker') {
    item = makeItem(type, name, { x: 0, y: Math.round(H - H / 13), w: W, h: Math.round(H / 13) }, { size: Math.round(H / 26) });
  } else if (type === 'timer') {
    item = makeItem(type, name, { x: Math.round(W * 0.4), y: Math.round(H * 0.38) }, { size: Math.round(H / 9) });
  } else if (type === 'sponsors') {
    item = makeItem(type, name, { x: Math.round(W * 0.74), y: Math.round(H * 0.04), w: Math.round(W * 0.22), h: Math.round(H * 0.16) });
  } else if (type === 'siteImage') {
    const [url] = await pickSiteImages();
    if (!url) return;
    item = makeItem(type, decodeURIComponent(url.split('/').pop()).replace(/\.\w+$/, '') || name, { x: 0, y: 0, w: W, h: H }, { url });
  } else if (type === 'volleyScore') {
    item = makeItem(type, name, { x: Math.round(W * 0.03), y: Math.round(H * 0.04) }, { size: Math.round(H / 24) });
  } else if (type === 'color') {
    item = makeItem(type, name, { x: 0, y: Math.round(H * 0.82), w: W, h: Math.round(H * 0.18) }, { color: '#101522' });
  } else {
    item = makeItem(type, name, { x: 0, y: 0, w: W, h: H });
  }

  scene.items.push(item);
  selectedId = item.id;
  renderSources(); renderProps();
  save();
  await ensureRuntime(item, { force: true, fresh: !['camera', 'color', 'text', 'phoneCam', 'webPage'].includes(type) });
}

function moveItem(dir) {
  const scene = activeScene();
  const i = scene.items.findIndex(it => it.id === selectedId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= scene.items.length) return;
  [scene.items[i], scene.items[j]] = [scene.items[j], scene.items[i]];
  renderSources(); save();
}

function duplicateItem() {
  const it = selectedItem();
  if (!it) return;
  const copy = cloneItem(it);
  copy.name += ' (copia)';
  copy.x += 30; copy.y += 30;
  const scene = activeScene();
  scene.items.splice(scene.items.indexOf(it) + 1, 0, copy);
  selectedId = copy.id;
  ensureRuntime(copy, { force: TYPES[copy.type].needsGesture });
  renderSources(); renderProps(); save();
}

function deleteItem() {
  const it = selectedItem();
  if (!it) return;
  const scene = activeScene();
  scene.items.splice(scene.items.indexOf(it), 1);
  releaseRuntime(it.id);
  files.delete(it.id);
  selectedId = null;
  renderSources(); renderProps(); renderMixer(); save();
}

function select(id) {
  selectedId = id;
  renderSources(); renderProps();
}

// ---------------------------------------------------------------- rendering UI

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

function renderScenes() {
  const ul = $('#sceneList');
  ul.replaceChildren(...state.scenes.map((s, idx) => el('li', {
    class: s.id === state.activeSceneId ? 'active program' : '',
    onclick: () => setActiveScene(s.id),
  }, el('span', { class: 'ico' }, String(idx + 1)), el('span', { class: 'name' }, s.name))));
}

function renderSources() {
  const scene = activeScene();
  const ul = $('#sourceList');
  const items = [...scene.items].reverse(); // in alto = davanti, come in OBS
  if (!items.length) {
    ul.replaceChildren(el('li', { class: 'muted', onclick: () => $('#addSourceDlg').showModal() }, 'Nessuna sorgente: tocca ＋ per aggiungerne una'));
    return;
  }
  ul.replaceChildren(...items.map(it => {
    const rt = runtimes.get(it.id);
    return el('li', { class: it.id === selectedId ? 'active' : '', onclick: () => select(it.id) },
      el('span', { class: 'ico' }, TYPES[it.type]?.icon || '?'),
      el('span', { class: 'name' }, it.name, rt?.error ? el('div', { class: 'err' }, rt.error) : rt?.loading ? el('div', { class: 'muted small' }, 'avvio…') : null),
      el('button', {
        class: it.visible ? 'on' : '', title: 'Visibile',
        onclick: e => { e.stopPropagation(); it.visible = !it.visible; if (it.visible) ensureRuntime(it); renderSources(); save(); },
      }, it.visible ? '👁' : '◌'),
      el('button', {
        class: it.locked ? 'on' : '', title: 'Blocca',
        onclick: e => { e.stopPropagation(); it.locked = !it.locked; renderSources(); save(); },
      }, it.locked ? '🔒' : '🔓'),
    );
  }));
}

function field(label, input) {
  return el('label', {}, label, input);
}

async function renderProps() {
  const box = $('#props');
  const it = selectedItem();
  if (!it) { box.replaceChildren(el('p', { class: 'muted' }, 'Seleziona una sorgente dall\'elenco o toccala sull\'anteprima.')); return; }
  const type = TYPES[it.type];
  const rt = runtimes.get(it.id);
  const [W, H] = dims();
  const nodes = [];

  if (rt?.error) nodes.push(el('div', { class: 'warn' }, '⚠ ' + rt.error));

  nodes.push(field('Nome', el('input', {
    type: 'text', value: it.name,
    onchange: e => { it.name = e.target.value || it.name; audio.rename(it.id, it.name); renderSources(); renderMixer(); save(); },
  })));

  const num = (key) => el('input', {
    type: 'number', value: Math.round(it[key]), step: 1, 'data-geom': key,
    onchange: e => { it[key] = Number(e.target.value) || 0; save(); },
  });
  nodes.push(el('div', { class: 'grid2' }, field('X', num('x')), field('Y', num('y'))));
  if (!type.autoSize) nodes.push(el('div', { class: 'grid2' }, field('Larghezza', num('w')), field('Altezza', num('h'))));
  nodes.push(field(`Opacità (${Math.round(it.opacity * 100)}%)`, el('input', {
    type: 'range', min: 0, max: 1, step: 0.01, value: it.opacity,
    oninput: e => { it.opacity = Number(e.target.value); e.target.parentElement.firstChild.textContent = `Opacità (${Math.round(it.opacity * 100)}%)`; save(); },
  })));
  nodes.push(el('div', { class: 'row' },
    type.autoSize ? null : el('button', { class: 'small-btn', onclick: () => {
      it.x = 0; it.y = 0; it.w = W; it.h = H;
      renderProps(); save();
    } }, 'Schermo intero'),
    el('button', { class: 'small-btn', onclick: () => { it.x = Math.round((W - it.w) / 2); it.y = Math.round((H - it.h) / 2); renderProps(); save(); } }, 'Centra'),
  ));
  nodes.push(el('div', { class: 'sep' }));

  for (const f of typeFields(it.type)) {
    const s = it.settings;
    const apply = (val) => {
      s[f.key] = val;
      save();
      const rtNow = runtimes.get(it.id);
      if (f.live && rtNow?.el) f.live(rtNow, val);
      else if (f.restart || f.live) ensureRuntime(it, { force: true });
    };
    if (f.type === 'checkbox') {
      nodes.push(el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !!s[f.key], onchange: e => apply(e.target.checked) }), f.label));
    } else if (f.type === 'select') {
      const sel = el('select', { onchange: e => apply(e.target.value) },
        ...f.options.map(([v, l]) => el('option', { value: v, selected: String(s[f.key]) === v }, l)));
      nodes.push(field(f.label, sel));
    } else if (f.type === 'range') {
      const lab = el('label', {}, `${f.label}: ${s[f.key]}`);
      lab.append(el('input', {
        type: 'range', min: f.min, max: f.max, step: f.step, value: s[f.key],
        oninput: e => { s[f.key] = Number(e.target.value); lab.firstChild.textContent = `${f.label}: ${s[f.key]}`; save(); },
      }));
      nodes.push(lab);
    } else if (f.type === 'color') {
      nodes.push(field(f.label, el('input', { type: 'color', value: s[f.key], oninput: e => { s[f.key] = e.target.value; save(); } })));
    } else if (f.type === 'text') {
      nodes.push(field(f.label, el('input', { type: 'text', value: s[f.key] ?? '', onchange: e => apply(e.target.value.trim()) })));
    } else if (f.type === 'number') {
      nodes.push(field(f.label, el('input', { type: 'number', value: s[f.key] ?? 0, onchange: e => apply(Number(e.target.value) || 0) })));
    } else if (f.type === 'button') {
      nodes.push(el('button', { class: 'small-btn primary', onclick: async () => {
        const msg = await f.action(it);
        if (typeof msg === 'string' && msg) toast(msg, 'error');
        else if (it.type === 'camera') { save(); renderProps(); }
      } }, f.label));
    } else if (f.type === 'zoominfo') {
      const z = cameraZoomInfo(it.id);
      const fmt = v => `${Math.round(v * 10) / 10}×`.replace('.', ',');
      nodes.push(el('div', { class: 'muted small' }, z
        ? `Zoom ottico ${fmt(z.value)} (da ${fmt(z.min)} a ${fmt(z.max)})${z.min < 1 ? ' · grandangolo disponibile' : ''}`
        : 'Questa fotocamera non permette lo zoom ottico dal browser: usa lo zoom digitale.'));
    } else if (f.type === 'textarea') {
      nodes.push(field(f.label, el('textarea', { oninput: e => { s[f.key] = e.target.value; save(); } }, s[f.key])));
    } else if (f.type === 'device') {
      const sel = el('select', { onchange: e => apply(e.target.value) }, el('option', { value: '' }, 'Predefinito (secondo lato)'));
      nodes.push(field(f.label, sel));
      listDevices(f.kind).then(devs => {
        for (const d of devs) sel.append(el('option', { value: d.deviceId, selected: d.deviceId === s[f.key] }, d.label));
      });
    } else if (f.type === 'flip') {
      nodes.push(el('button', { class: 'small-btn', onclick: () => {
        s.deviceId = '';
        s.facingMode = s.facingMode === 'user' ? 'environment' : 'user';
        save(); renderProps();
        ensureRuntime(it, { force: true });
      } }, `🔄 Usa fotocamera ${s.facingMode === 'user' ? 'posteriore' : 'anteriore'}`));
    } else if (f.type === 'restart') {
      nodes.push(el('button', { class: 'small-btn primary', onclick: () => ensureRuntime(it, { force: true }) }, f.label));
    } else if (f.type === 'file') {
      nodes.push(el('button', { class: 'small-btn', onclick: async () => {
        const file = await pickFile(type.file);
        if (!file) return;
        if (it.type === 'image') it.settings.src = await shrinkImage(await fileToDataURL(file));
        else { const copy = await copyLocalFile(file); if (!copy) return; files.set(it.id, copy); it.settings.fileName = file.name; }
        save();
        await ensureRuntime(it, { force: true, fresh: true });
      } }, f.label));
    } else if (f.type === 'playback' && rt?.el) {
      nodes.push(el('div', { class: 'row' },
        el('button', { class: 'small-btn', onclick: () => rt.el.play() }, '▶ Riproduci'),
        el('button', { class: 'small-btn', onclick: () => rt.el.pause() }, '⏸ Pausa'),
        el('button', { class: 'small-btn', onclick: () => { rt.el.currentTime = 0; rt.el.play(); } }, '⏮ Da capo'),
      ));
    }
  }
  box.replaceChildren(...nodes);
}

// Aggiorna solo i campi geometrici durante il trascinamento (senza ricostruire il pannello).
function refreshGeomFields() {
  const it = selectedItem();
  if (!it) return;
  for (const input of document.querySelectorAll('#props [data-geom]')) {
    if (document.activeElement !== input) input.value = Math.round(it[input.dataset.geom]);
  }
}

// ---------------------------------------------------------------- mixer

const meterEls = new Map();

function renderMixer() {
  const box = $('#mixer');
  meterEls.clear();
  const scene = activeScene();
  const rows = [];
  const channels = [...audio.channels.values()].filter(ch => ch.id === 'mic' || scene.items.some(i => i.id === ch.id));
  for (const ch of channels) {
    const item = scene.items.find(i => i.id === ch.id);
    const conf = item ? item.audio : { get volume() { return state.settings.micVolume; }, get muted() { return state.settings.micMuted; } };
    const fill = el('div', { class: 'fill' });
    const volLabel = el('span', { class: 'vol' }, `${Math.round(ch.volume * 100)}%`);
    const muteBtn = el('button', { class: 'mute' + (ch.muted ? ' muted' : ''), title: 'Muto' }, ch.muted ? '🔇' : '🔊');
    muteBtn.onclick = () => {
      const m = !ch.muted;
      audio.setMuted(ch.id, m);
      if (item) item.audio.muted = m; else state.settings.micMuted = m;
      muteBtn.className = 'mute' + (m ? ' muted' : '');
      muteBtn.textContent = m ? '🔇' : '🔊';
      save();
    };
    const slider = el('input', { type: 'range', min: 0, max: 1.5, step: 0.01, value: conf.volume ?? 1 });
    slider.oninput = () => {
      const v = Number(slider.value);
      audio.setVolume(ch.id, v);
      if (item) item.audio.volume = v; else state.settings.micVolume = v;
      volLabel.textContent = `${Math.round(v * 100)}%`;
      save();
    };
    meterEls.set(ch.id, { fill, ch });
    rows.push(el('div', { class: 'channel' },
      el('span', { class: 'ch-name' }, ch.name),
      el('div', { class: 'ch-body' }, el('div', { class: 'meter' }, fill), slider),
      volLabel, muteBtn));
  }
  // Uscita master
  const mfill = el('div', { class: 'fill' });
  meterEls.set('__master', { fill: mfill });
  rows.push(el('div', { class: 'channel' },
    el('span', { class: 'ch-name muted' }, 'Uscita'),
    el('div', { class: 'ch-body' }, el('div', { class: 'meter' }, mfill)),
    el('span'), el('span')));
  if (!channels.length) rows.unshift(el('p', { class: 'muted small' }, 'Nessuna sorgente audio. Attiva il microfono o aggiungi un video.'));
  box.replaceChildren(...rows);
  $('#btnMic').textContent = micStream ? '🎙 Disattiva microfono' : '🎙 Attiva microfono';
  $('#btnMic').classList.toggle('on', !!micStream);
}

function updateMeters() {
  for (const [id, { fill, ch }] of meterEls) {
    const db = id === '__master' ? audio.level(audio.masterAnalyser) : audio.level(ch.analyser, ch.buf);
    const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
    fill.style.width = pct + '%';
    fill.parentElement.style.setProperty('--meter-w', fill.parentElement.clientWidth + 'px');
  }
}

async function startMic() {
  const s = state.settings;
  try {
    await audio.resume();
    const constraints = {
      audio: {
        echoCancellation: s.echoCancellation, noiseSuppression: s.noiseSuppression, autoGainControl: s.autoGainControl,
        channelCount: { ideal: 2 },
        ...(s.micDeviceId ? { deviceId: { exact: s.micDeviceId } } : {}),
      },
    };
    stopMic(false);
    micStream = await navigator.mediaDevices.getUserMedia(constraints);
    audio.addStream('mic', 'Microfono', micStream, { volume: s.micVolume, muted: s.micMuted });
    s.micEnabled = true;
  } catch (err) {
    toast('Microfono non disponibile: ' + (err.name === 'NotAllowedError' ? 'permesso negato' : err.message), 'error');
  }
  renderMixer(); save();
}

function stopMic(persist = true) {
  if (micStream) micStream.getTracks().forEach(t => t.stop());
  micStream = null;
  audio.remove('mic');
  if (persist) { state.settings.micEnabled = false; save(); renderMixer(); }
}

// ---------------------------------------------------------------- uscite

function setLive(st) {
  liveState = st;
  const badge = $('#liveBadge');
  const btn = $('#btnStream');
  badge.className = 'badge' + (st === 'live' ? ' live' : st === 'connecting' ? ' connecting' : '');
  badge.textContent = st === 'live' ? 'IN DIRETTA' : st === 'connecting' ? 'CONNESSIONE…' : 'OFFLINE';
  btn.classList.toggle('active', st !== 'off');
  btn.textContent = st === 'off' ? '▶ Avvia diretta' : st === 'connecting' ? '… Annulla' : '■ Ferma diretta';
  if (st === 'live' && !liveSince) liveSince = Date.now();
  if (st === 'off') liveSince = 0;
  updateWakeLock();
}

function updateWakeLock() {
  if (liveState !== 'off' || recorder.active) wakeLock.acquire(); else wakeLock.release();
}

let netInfo = null; // { mbps, note, profile } della qualità automatica

async function startStream() {
  const s = state.settings;
  if (!capabilities.captureStream) return toast('Il browser non supporta la cattura del canvas.', 'error');
  await audio.resume();
  setLive('connecting');
  const opts = {
    videoBitrate: Number(s.videoBitrate), audioBitrate: Number(s.audioBitrate), fps: Number(s.fps),
  };
  const [, canvasH] = dims();
  netInfo = null;
  if (s.autoQuality) {
    // Qualità automatica: si misura l'upload e si sceglie il profilo adatto.
    $('#liveBadge').textContent = 'VERIFICO LA RETE…';
    const m = await measureUpload(s);
    if (liveState === 'off') return; // annullata nel frattempo
    const profile = chooseProfile(m.mbps, canvasH);
    netInfo = { mbps: m.mbps, note: m.note, profile };
    opts.videoBitrate = profile.bitrate;
    opts.outHeight = profile.height < canvasH ? profile.height : 0;
    // Con WebRTC la qualità può poi risalire fino al massimo consentito dalle scene.
    opts.maxBitrate = PROFILES.find(p => p.height <= canvasH)?.bitrate || profile.bitrate;
    toast(`Connessione ${fmtMbps(m.mbps)} (${m.note}) → ${profile.label}, ${profile.bitrate} kbps`, m.mbps < 1.5 ? 'error' : 'ok');
    if (m.mbps < 1) toast('Connessione molto debole: la diretta potrebbe interrompersi. Avvicinati al Wi-Fi o usa una rete migliore.', 'error');
  }
  try {
    if (s.streamMode === 'whip') {
      if (!capabilities.webrtc) throw new Error('WebRTC non disponibile in questo browser.');
      const pub = new WhipPublisher();
      publisher = pub;
      await pub.start(getOutStream(), {
        ...opts, url: s.whipUrl, token: s.whipToken, adaptive: !!s.autoQuality,
        onState: st => {
          if (publisher !== pub) return;
          if (st === 'connected') setLive('live');
          else if (st === 'disconnected') setLive('connecting');
          else if (st === 'failed') { toast('Connessione WHIP persa.', 'error'); stopStream(); }
        },
      });
      if (publisher !== pub) return; // annullata nel frattempo
      if (pub.pc?.connectionState === 'connected') setLive('live');
    } else {
      if (!capabilities.mediaRecorder) throw new Error('MediaRecorder non disponibile in questo browser.');
      const pub = new RelayPublisher();
      publisher = pub;
      await pub.start(getOutStream(), {
        ...opts, relayUrl: s.relayUrl, relayToken: s.relayToken, rtmpUrl: s.rtmpUrl, streamKey: s.streamKey,
        watchBacklog: !!s.autoQuality,
        onState: (st, msg) => {
          if (publisher !== pub) return;
          if (st === 'slow') { stepDownRelay(msg); return; }
          if (st === 'failed') { toast('Relay: ' + msg, 'error'); stopStream(); }
          else if (st === 'closed') { toast('Il relay ha chiuso la connessione' + (msg ? `: ${msg}` : '.'), 'error'); stopStream(); }
        },
      });
      if (publisher !== pub) return;
      setLive('live');
    }
    toast('Sei in diretta!', 'ok');
  } catch (err) {
    publisher?.stop();
    publisher = null;
    setLive('off');
    toast(err.message || String(err), 'error');
  }
}

// Relay con upload insufficiente: si riparte con il profilo inferiore (breve riconnessione).
let steppingDown = false;
let lastStepDown = 0;
async function stepDownRelay(backlogSecs) {
  if (steppingDown || !netInfo || !(publisher instanceof RelayPublisher)) return;
  if (Date.now() - lastStepDown < 15000) return;
  lastStepDown = Date.now();
  const [, canvasH] = dims();
  const lower = lowerProfile(netInfo.profile, canvasH);
  if (!lower) { toast(`La rete non regge nemmeno la qualità minima (ritardo ${Math.round(backlogSecs)} s).`, 'error'); return; }
  steppingDown = true;
  toast(`Rete lenta: passo a ${lower.label} (${lower.bitrate} kbps). Breve riconnessione…`, 'error');
  const s = state.settings;
  const old = publisher;
  const pub = new RelayPublisher();
  publisher = pub;
  old.stop();
  setLive('connecting');
  try {
    // Si lascia al relay il tempo di chiudere la vecchia connessione: due invii con la stessa
    // chiave fanno rifiutare la diretta da YouTube/Restream.
    await new Promise(r => setTimeout(r, 4000));
    if (publisher !== pub) return;
    await pub.start(getOutStream(), {
      videoBitrate: lower.bitrate, audioBitrate: Number(s.audioBitrate), fps: Number(s.fps),
      outHeight: lower.height < canvasH ? lower.height : 0,
      relayUrl: s.relayUrl, relayToken: s.relayToken, rtmpUrl: s.rtmpUrl, streamKey: s.streamKey, watchBacklog: true,
      onState: (st, msg) => {
        if (publisher !== pub) return;
        if (st === 'slow') { stepDownRelay(msg); return; }
        if (st === 'failed') { toast('Relay: ' + msg, 'error'); stopStream(); }
        else if (st === 'closed') { toast('Il relay ha chiuso la connessione' + (msg ? `: ${msg}` : '.'), 'error'); stopStream(); }
      },
    });
    netInfo.profile = lower;
    if (publisher === pub) setLive('live');
  } catch (err) {
    toast('Riconnessione non riuscita: ' + err.message, 'error');
    stopStream();
  } finally {
    steppingDown = false;
  }
}

function stopStream() {
  publisher?.stop();
  publisher = null;
  setLive('off');
}

async function toggleRecord() {
  const btn = $('#btnRecord');
  if (recorder.active) {
    btn.disabled = true;
    const blob = await recorder.stop();
    btn.disabled = false;
    recSince = 0;
    btn.classList.remove('active');
    btn.textContent = '● Avvia registrazione';
    $('#recBadge').classList.add('hidden');
    updateWakeLock();
    if (blob) saveBlob(blob, `studio-live-${stamp()}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, true);
    return;
  }
  if (!capabilities.mediaRecorder) return toast('Registrazione non supportata da questo browser.', 'error');
  await audio.resume();
  try {
    recorder.start(state.settings.recordClean ? getCleanStream() : getOutStream(), { videoBitrate: Number(state.settings.videoBitrate), audioBitrate: Number(state.settings.audioBitrate) });
  } catch (err) {
    return toast('Impossibile registrare: ' + err.message, 'error');
  }
  recSince = Date.now();
  btn.classList.add('active');
  btn.textContent = '■ Ferma registrazione';
  const b = $('#recBadge');
  b.classList.remove('hidden');
  b.className = 'badge rec';
  updateWakeLock();
}

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function saveBlob(blob, name, offerShare = false) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  const file = new File([blob], name, { type: blob.type });
  if (offerShare && navigator.canShare?.({ files: [file] })) {
    toast(`Salvato ${name} (${(blob.size / 1048576).toFixed(1)} MB)`, 'ok', {
      label: 'Condividi / Salva in Foto',
      action: () => navigator.share({ files: [file], title: name }).catch(() => {}),
    });
  } else {
    toast(`Salvato ${name} (${(blob.size / 1048576).toFixed(1)} MB)`, 'ok');
  }
}

function snapshot() {
  programCanvas.toBlob(b => b && saveBlob(b, `istantanea-${stamp()}.png`), 'image/png');
}

// ---------------------------------------------------------------- impostazioni

const settingsDlg = $('#settingsDlg');
const form = $('#settingsForm');

function showMode() {
  const mode = form.streamMode.value;
  form.querySelectorAll('[data-mode]').forEach(d => d.classList.toggle('hidden', d.dataset.mode !== mode));
}

async function openSettings(tab = 'tab-stream') {
  const s = state.settings;
  for (const [k, v] of Object.entries(s)) {
    const input = form.elements[k];
    if (!input || input instanceof RadioNodeList) continue;
    if (input.type === 'checkbox') input.checked = !!v; else input.value = v;
  }
  const micSel = form.micDeviceId;
  micSel.replaceChildren(el('option', { value: '' }, 'Predefinito'));
  for (const d of await listDevices('audioinput')) micSel.append(el('option', { value: d.deviceId, selected: d.deviceId === s.micDeviceId }, d.label));
  $('#cloudToken').value = s.cloudHost ? s.relayToken : '';
  $('#cloudBox').open = !!s.cloudHost;
  $('#cloudStatus').textContent = '';
  showMode();
  switchTab(tab);
  const busy = liveState !== 'off' || recorder.active;
  form.resolution.disabled = busy;
  form.fps.disabled = busy;
  settingsDlg.showModal();
}

function switchTab(id) {
  form.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === id));
  form.querySelectorAll('.tab-page').forEach(p => p.classList.toggle('active', p.id === id));
}

function applySettings() {
  const s = state.settings;
  const old = { ...s };
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    const input = form.elements[k];
    if (!input || input.disabled) continue;
    if (input.type === 'checkbox') s[k] = input.checked;
    else if (input.type === 'number') s[k] = Number(input.value) || DEFAULT_SETTINGS[k];
    else s[k] = input.value;
  }
  s.fps = Number(s.fps);
  if (s.resolution !== old.resolution) applyResolution(old.resolution, s.resolution);
  if (s.fps !== old.fps) compositor.fps = s.fps;
  audio.setMonitor(s.monitor);
  const micChanged = ['micDeviceId', 'echoCancellation', 'noiseSuppression', 'autoGainControl'].some(k => s[k] !== old[k]);
  if (micChanged && micStream) startMic();
  updateOutputInfo();
  save();
  toast('Impostazioni salvate', 'ok');
}

function applyResolution(from, to) {
  const [W0, H0] = from.split('x').map(Number);
  const [W, H] = to.split('x').map(Number);
  const kx = W / W0, ky = H / H0, k = Math.min(kx, ky);
  for (const scene of state.scenes) {
    for (const it of scene.items) {
      const fullscreen = it.x === 0 && it.y === 0 && it.w === W0 && it.h === H0;
      if (fullscreen) { it.w = W; it.h = H; continue; }
      it.x = Math.round(it.x * kx);
      it.y = Math.round(it.y * ky);
      if (TYPES[it.type].autoSize) it.settings.size = Math.round(it.settings.size * k);
      else if (TYPES[it.type].keepAspect) { it.w = Math.round(it.w * k); it.h = Math.round(it.h * k); }
      else { it.w = Math.round(it.w * kx); it.h = Math.round(it.h * ky); }
    }
  }
  compositor.setSize(W, H);
  layoutPreview();
}

function updateOutputInfo() {
  const s = state.settings;
  let dest;
  try {
    dest = s.streamMode === 'whip'
      ? (s.whipUrl ? new URL(s.whipUrl).host : 'WHIP non configurato')
      : (s.rtmpUrl ? s.rtmpUrl.replace(/^rtmps?:\/\//, '').split('/')[0] + ' via relay' : 'RTMP non configurato');
  } catch { dest = 'URL non valido'; }
  $('#outputInfo').textContent = `${s.resolution} · ${s.fps} fps · ${s.autoQuality ? 'qualità automatica' : s.videoBitrate + ' kbps'} → ${dest}`;
}

// ---------------------------------------------------------------- vari

function toast(msg, kind = '', action) {
  const t = el('div', { class: 'toast ' + kind }, msg);
  if (action) {
    t.style.pointerEvents = 'auto';
    t.append(' ', el('button', { class: 'small-btn', onclick: () => { action.action(); t.remove(); } }, action.label));
  }
  $('#toasts').append(t);
  setTimeout(() => t.remove(), action ? 12000 : kind === 'error' ? 7000 : 3500);
}

// Il video occupa tutto lo spazio libero dell'area centrale, mantenendo le proporzioni.
function layoutPreview() {
  const wrap = $('#previewWrap');
  const area = $('#previewArea');
  const [W, H] = dims();
  const ratio = W / H;
  const narrow = window.matchMedia('(max-width: 900px)').matches && !document.body.classList.contains('focus');
  const availW = area.clientWidth;
  const availH = narrow ? window.innerHeight * 0.6 : area.clientHeight;
  const w = Math.max(160, Math.min(availW, availH * ratio));
  wrap.style.width = Math.floor(w) + 'px';
  wrap.style.height = Math.floor(w / ratio) + 'px';
}

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  const p = n => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s / 60) % 60))}:${p(s % 60)}`;
}

async function updateStats() {
  const since = liveSince || recSince;
  $('#timer').textContent = since ? formatTime(Date.now() - since) : '00:00:00';
  const parts = [`${compositor.measuredFps} fps`];
  if (publisher && liveState === 'live') {
    parts.push(`${await publisher.kbps()} kbps`);
    const a = publisher.adaptInfo;
    if (a) parts.push(`rete ↑${(a.availKbps / 1000).toFixed(1).replace('.', ',')} Mbps · ${a.height}p`);
    else if (netInfo) parts.push(`auto ${netInfo.profile.height}p`);
    if (publisher.backlogSeconds > 2) parts.push(`⚠ ritardo ${Math.round(publisher.backlogSeconds)} s`);
  }
  if (recorder.active) parts.push(`REC ${(recorder.bytes / 1048576).toFixed(1)} MB`);
  $('#stats').textContent = parts.join(' · ');
}

function checkEnvironment() {
  const problems = [];
  if (!capabilities.secure) problems.push('La pagina non è in HTTPS: fotocamera e microfono saranno bloccati.');
  if (!capabilities.captureStream) problems.push('Questo browser non può trasmettere il canvas (aggiorna il browser).');
  if (!capabilities.mediaRecorder) problems.push('Registrazione locale non disponibile.');
  problems.forEach(p => toast(p, 'error'));
}

// ---------------------------------------------------------------- avvio

function buildTypeGrid() {
  const grid = $('#sourceTypes');
  for (const [key, t] of Object.entries(TYPES)) {
    const ok = t.available();
    grid.append(el('button', {
      type: 'button', disabled: !ok,
      onclick: () => { $('#addSourceDlg').close(); addSource(key); },
    }, el('span', { class: 'big' }, t.icon), t.label, el('small', {}, ok ? t.desc : 'Non supportato su questo dispositivo')));
  }
}

function bindUI() {
  $('#btnAddScene').onclick = addScene;
  $('#btnDupScene').onclick = duplicateScene;
  $('#btnRenameScene').onclick = renameScene;
  $('#btnDelScene').onclick = deleteScene;
  $('#btnAddSource').onclick = () => $('#addSourceDlg').showModal();
  $('#btnSrcUp').onclick = () => moveItem(1);
  $('#btnSrcDown').onclick = () => moveItem(-1);
  $('#btnSrcDup').onclick = duplicateItem;
  $('#btnSrcDel').onclick = deleteItem;
  $('#btnStream').onclick = () => (liveState === 'off' ? startStream() : stopStream());
  $('#btnRecord').onclick = toggleRecord;
  $('#btnSnapshot').onclick = snapshot;
  $('#btnSettings').onclick = () => openSettings();
  $('#btnOutputSettings').onclick = () => openSettings('tab-stream');
  $('#btnMic').onclick = () => (micStream ? stopMic() : startMic());
  $('#btnFullscreen').onclick = () => {
    const d = document;
    if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else (d.documentElement.requestFullscreen || d.documentElement.webkitRequestFullscreen)?.call(d.documentElement);
  };

  $('#transitionType').value = state.settings.transition;
  $('#transitionDur').value = String(state.settings.transitionDur);
  $('#transitionType').onchange = e => { state.settings.transition = e.target.value; save(); };
  $('#transitionDur').onchange = e => { state.settings.transitionDur = Number(e.target.value); save(); };

  form.querySelectorAll('.tab').forEach(t => (t.onclick = () => switchTab(t.dataset.tab)));
  form.streamMode.onchange = showMode;
  form.rtmpPreset.onchange = () => { const u = RTMP_PRESETS[form.rtmpPreset.value]; if (u) form.rtmpUrl.value = u; };
  $('#btnRestream').onclick = connectRestream;
  $('#btnCloud').onclick = async () => {
    const out = $('#cloudStatus');
    const raw = $('#cloudHost').value.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
    const token = $('#cloudToken').value.trim();
    out.style.color = '';
    if (!raw) { out.textContent = 'Scrivi l\'indirizzo IP del server (lo trovi nella pagina dell\'istanza su Oracle Cloud).'; return; }
    // 130.61.22.10 → 130-61-22-10.sslip.io (nome con certificato HTTPS creato dallo script del server)
    const host = /^\d{1,3}(\.\d{1,3}){3}$/.test(raw) ? `${raw.replace(/\./g, '-')}.sslip.io` : raw;
    const relayUrl = `wss://${host}/relay`;
    out.textContent = 'Collegamento al server…';
    const r = await diagnoseRelay({ relayUrl, relayToken: token }, 'stream');
    out.textContent = (r.ok ? '✅ ' : '⚠ ') + r.message;
    out.style.color = r.ok ? '#7ee2a8' : '#ffb4b6';
    if (!r.ok) return;
    form.streamMode.value = 'relay';
    form.relayUrl.value = relayUrl;
    form.relayToken.value = token;
    showMode();
    Object.assign(state.settings, { streamMode: 'relay', relayUrl, relayToken: token, cloudHost: raw });
    save();
    toast('Server cloud collegato: il PC non serve più. Scegli il servizio (es. Restream), inserisci la chiave e tocca Salva.', 'ok');
  };
  $('#btnNetTest').onclick = async () => {
    const out = $('#netTest');
    out.style.color = '';
    out.textContent = 'Misuro la connessione…';
    const m = await measureUpload({ relayUrl: form.relayUrl.value, relayToken: form.relayToken.value });
    const [, canvasH] = (form.resolution.value || state.settings.resolution).split('x').map(Number);
    const p = chooseProfile(m.mbps, canvasH);
    out.textContent = `Upload ${fmtMbps(m.mbps)} (${m.note}) → ${p.label}, ${p.bitrate} kbps`;
    out.style.color = m.mbps < 1.5 ? '#ffb4b6' : '#7ee2a8';
  };
  $('#btnCheckRelay').onclick = async () => {
    const out = $('#relayCheck');
    out.style.color = '';
    out.textContent = 'Verifica in corso…';
    const r = await diagnoseRelay({ relayUrl: form.relayUrl.value, relayToken: form.relayToken.value }, 'stream');
    out.textContent = (r.ok ? '✅ ' : '⚠ ') + r.message;
    out.style.color = r.ok ? '#7ee2a8' : '#ffb4b6';
  };
  form.whipPreset.onchange = () => { const u = WHIP_PRESETS[form.whipPreset.value]; if (u) form.whipUrl.value = u; };
  settingsDlg.addEventListener('close', () => { if (settingsDlg.returnValue === 'save') applySettings(); });

  // Scorciatoie da tastiera (per tablet con tastiera).
  document.addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
    const it = selectedItem();
    if (/^[1-9]$/.test(e.key) && state.scenes[Number(e.key) - 1]) setActiveScene(state.scenes[Number(e.key) - 1].id);
    if (!it || it.locked) return;
    const step = e.shiftKey ? 10 : 1;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) { e.preventDefault(); it.x += moves[e.key][0]; it.y += moves[e.key][1]; refreshGeomFields(); save(); }
    if (e.key === 'Delete' || e.key === 'Backspace') deleteItem();
  });

  // Il primo tocco sblocca l'audio (requisito di iOS/Android) e avvia il microfono.
  document.addEventListener('pointerdown', async () => {
    await audio.resume();
    if (state.settings.micEnabled && !micStream && capabilities.getUserMedia) startMic();
  }, { once: true });

  window.addEventListener('resize', layoutPreview);
  new ResizeObserver(layoutPreview).observe($('#previewArea'));
  window.addEventListener('beforeunload', e => { if (liveState !== 'off' || recorder.active) { e.preventDefault(); e.returnValue = ''; } });
  audio.onchange = () => renderMixer();
}

// ---------------------------------------------------------------- Restream (OAuth tramite relay)

const RESTREAM_PENDING = 'studioLive.restreamPending';

function relayHttpBase(relayUrl) {
  const u = new URL(relayUrl);
  u.protocol = u.protocol === 'ws:' ? 'http:' : 'https:';
  u.pathname = u.pathname.replace(/\/relay\/?$/, '') || '/';
  u.search = ''; u.hash = '';
  return u.toString().replace(/\/$/, '');
}

const appRedirectUri = () => location.origin + location.pathname;

function setRestreamStatus(text, kind = '') {
  const el = document.getElementById('restreamStatus');
  if (el) { el.textContent = text; el.style.color = kind === 'error' ? '#ff9a9d' : kind === 'ok' ? '#7ee2a8' : ''; }
}

async function connectRestream() {
  // La finestra va aperta subito (durante il tocco), altrimenti il browser la blocca.
  const popup = window.open('', '_blank');
  const fail = msg => { popup?.close(); setRestreamStatus(msg, 'error'); toast(msg, 'error'); };
  const relayUrl = form.relayUrl.value.trim();
  const token = form.relayToken.value.trim();
  if (!relayUrl) return fail('Inserisci prima l\'URL del relay (o scansiona il QR del relay).');
  let base;
  try { base = relayHttpBase(relayUrl); } catch { return fail('URL del relay non valido.'); }
  setRestreamStatus('Contatto il relay…');
  try {
    const host = new URL(base).host;
    let cfgRes;
    try {
      cfgRes = await fetch(`${base}/restream/config`, { cache: 'no-store' });
    } catch {
      // Il browser nasconde le risposte non autorizzate (CORS): si prova a capire almeno se il server esiste.
      let reachable = false;
      try { await fetch(`${base}/`, { mode: 'no-cors', cache: 'no-store' }); reachable = true; } catch { /* irraggiungibile */ }
      return fail(reachable
        ? `L'indirizzo ${host} risponde, ma non è il relay aggiornato: il relay sul PC è fermo (pagina di errore di Cloudflare) oppure è una versione vecchia. Riavvia «Avvia relay Studio Live.bat» dallo ZIP aggiornato e riscansiona il QR.`
        : `Il relay non risponde (${host}). Controlla che sul PC le finestre del relay siano aperte e che l'indirizzo sia quello attuale: cambia a ogni avvio, quindi riscansiona il QR.`);
    }
    if (cfgRes.status >= 500) {
      return fail(`Il tunnel esiste ma il relay sul PC non risponde (errore ${cfgRes.status}): riavvia «Avvia relay Studio Live.bat» e riscansiona il QR.`);
    }
    if (cfgRes.status === 404) {
      return fail('Il relay sul PC è una versione senza Restream: riscarica lo ZIP del progetto (main.zip), estrailo e riavvia il relay da lì.');
    }
    let cfg;
    try { cfg = await cfgRes.json(); } catch { return fail(`Risposta inattesa dal relay (errore ${cfgRes.status}).`); }
    if (!cfg.enabled) return fail('Il relay non è configurato per Restream: vedi il README (Client ID e Client Secret).');
    const sres = await fetch(`${base}/restream/session`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const sbody = await sres.json();
    if (!sres.ok) return fail(sbody.error || 'Il relay ha rifiutato la richiesta.');
    const state = btoa(JSON.stringify({ s: sbody.session, r: base })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const auth = new URL(cfg.authorizeUrl);
    auth.searchParams.set('response_type', 'code');
    auth.searchParams.set('client_id', cfg.clientId);
    auth.searchParams.set('redirect_uri', appRedirectUri());
    auth.searchParams.set('state', state);
    const pending = { session: sbody.session, base, token, started: Date.now() };
    try { sessionStorage.setItem(RESTREAM_PENDING, JSON.stringify(pending)); } catch { /* ignora */ }
    if (popup) {
      popup.location.href = auth.toString();
      setRestreamStatus('Completa l\'accesso nella finestra di Restream…');
      pollRestream(pending);
    } else {
      location.href = auth.toString(); // finestra bloccata: si prosegue nella stessa scheda
    }
  } catch (err) {
    fail('Errore durante il collegamento con il relay: ' + (err?.message || err));
  }
}

async function pollRestream(pending) {
  const deadline = pending.started + 10 * 60 * 1000;
  const headers = pending.token ? { Authorization: `Bearer ${pending.token}` } : {};
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 2000));
    let body;
    try {
      const res = await fetch(`${pending.base}/restream/result?session=${encodeURIComponent(pending.session)}`, { headers });
      body = await res.json();
      if (res.status === 404 || res.status === 401) { body = { error: body.error || 'Sessione scaduta' }; }
    } catch { continue; }
    if (body.pending) continue;
    try { sessionStorage.removeItem(RESTREAM_PENDING); } catch { /* ignora */ }
    if (body.error) { setRestreamStatus('Restream: ' + body.error, 'error'); toast('Restream: ' + body.error, 'error'); return; }
    Object.assign(state.settings, { streamMode: 'relay', rtmpPreset: 'restream', rtmpUrl: body.rtmpUrl, streamKey: body.streamKey });
    save();
    updateOutputInfo();
    if (settingsDlg.open) {
      form.streamMode.value = 'relay'; showMode();
      form.rtmpPreset.value = 'restream';
      form.rtmpUrl.value = body.rtmpUrl;
      form.streamKey.value = body.streamKey;
    }
    const who = body.username ? ` (${body.username})` : '';
    setRestreamStatus(`Account Restream collegato${who}. Chiave inserita.`, 'ok');
    toast(`Account Restream collegato${who}: sei pronto per andare in diretta.`, 'ok');
    return;
  }
  setRestreamStatus('Tempo scaduto: riprova.', 'error');
}

// Pagina di ritorno da Restream (?code=…&state=…): inoltra il codice al relay.
// Restituisce true se la pagina è il ritorno OAuth (in quel caso lo studio non parte).
function handleRestreamCallback() {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return false;
  let st;
  try { st = JSON.parse(atob(q.get('state').replace(/-/g, '+').replace(/_/g, '/'))); } catch { return false; }
  if (!st?.s || !/^https?:\/\//.test(st.r || '')) return false;

  document.querySelector('.layout')?.remove();
  document.querySelector('.topbar')?.remove();
  const box = el('div', { class: 'oauth-page' }, el('h2', {}, 'Restream'), el('p', {}, 'Collegamento in corso…'));
  document.body.prepend(box);
  const msg = (text, done) => {
    box.replaceChildren(el('h2', {}, 'Restream'), el('p', {}, text));
    if (done) box.append(el('button', { class: 'small-btn primary', onclick: () => { window.close(); location.replace(appRedirectUri()); } }, 'Torna a Studio Live'));
  };
  history.replaceState(null, '', location.pathname);

  let samePage = null;
  try { samePage = JSON.parse(sessionStorage.getItem(RESTREAM_PENDING) || 'null'); } catch { /* ignora */ }
  if (q.has('error')) { msg('Accesso annullato o negato su Restream.', true); return true; }

  fetch(`${st.r}/restream/callback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: q.get('code'), session: st.s, redirectUri: appRedirectUri() }),
  })
    .then(async res => {
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `errore ${res.status}`);
      if (samePage?.session === st.s) { location.replace(appRedirectUri()); return; } // stessa scheda: riapre lo studio
      msg(`Account collegato${body.username ? ' (' + body.username + ')' : ''}. Puoi chiudere questa finestra e tornare a Studio Live.`, true);
      setTimeout(() => window.close(), 1500);
    })
    .catch(err => msg('Collegamento non riuscito: ' + err.message, true));
  return true;
}

function resumeRestreamPending() {
  let pending = null;
  try { pending = JSON.parse(sessionStorage.getItem(RESTREAM_PENDING) || 'null'); } catch { /* ignora */ }
  if (pending && Date.now() - pending.started < 10 * 60 * 1000) pollRestream(pending);
}

// Configurazione da link/QR (generato dallo script del relay):
// #relay=wss://…/relay&token=…  — nel frammento "#" così non arriva a nessun server.
function applyLinkConfig() {
  if (!location.hash.includes('relay=')) return;
  const p = new URLSearchParams(location.hash.slice(1));
  const relay = p.get('relay');
  history.replaceState(null, '', location.pathname + location.search);
  if (!/^wss?:\/\//.test(relay || '')) return;
  Object.assign(state.settings, { streamMode: 'relay', relayUrl: relay });
  if (p.get('token')) state.settings.relayToken = p.get('token');
  save();
  setTimeout(() => toast('Relay configurato dal codice QR. Inserisci la chiave YouTube in ⚙ Impostazioni se non l\'hai già fatto.', 'ok'), 300);
}

let sport = null;
let remote = null;

// Aggiunge subito una sorgente alla scena attiva (usato dal pannello Cellulare).
function addItem(type) {
  const [W, H] = dims();
  const scene = activeScene();
  const count = scene.items.filter(i => i.type === type).length;
  const item = makeItem(type, TYPES[type].label + (count ? ` ${count + 1}` : ''), { x: 0, y: 0, w: W, h: H });
  scene.items.push(item);
  selectedId = item.id;
  renderSources(); renderProps(); save();
  ensureRuntime(item, { force: true });
  return item;
}

function init() {
  if (handleRestreamCallback()) return;
  applyLinkConfig();
  registerBuiltinOverlays(TYPES, {
    restartItem: it => { ensureRuntime(it, { force: true }); renderSources(); if (selectedId === it.id) renderProps(); save(); },
    save, toast, shrinkImage, fileToDataURL,
    refreshProps: it => { if (selectedId === it.id) renderProps(); },
  });
  sport = initSport({
    TYPES, compositor, programCanvas, getOutStream, getCleanStream, audio, toast, saveBlob,
    getSettings: () => state.settings,
    getTimes: () => ({ liveSince, recSince }),
  });
  remote = initRemote({
    TYPES, runtimes, state, audio, toast,
    getActiveScene: activeScene, setActiveScene, sceneOf, renderSources, renderProps, save, addItem,
    restartItem: it => { ensureRuntime(it, { force: true, fresh: false }); renderSources(); renderProps(); save(); },
    getSelectedId: () => selectedId,
    getSport: () => sport,
    getStatus: () => ({ live: liveState, rec: recorder.active }),
  });
  // Disposizione dei pannelli (dopo i moduli che aggiungono pannelli propri).
  initLayout({
    onChange: layoutPreview,
    focus: {
      scenes: () => state.scenes,
      activeScene: () => state.activeSceneId,
      setScene: setActiveScene,
      isLive: () => liveState !== 'off',
      isRec: () => recorder.active,
      toggleLive: () => (liveState === 'off' ? startStream() : stopStream()),
      toggleRec: () => toggleRecord(),
      replay: () => sport?.replayButton(),
      highlight: () => sport?.addHighlight('Azione segnata dalla modalità focus'),
    },
  });
  const [W, H] = dims();
  compositor.setSize(W, H);
  compositor.fps = Number(state.settings.fps);
  audio.setMonitor(state.settings.monitor);
  compositor.setScene(activeScene(), { type: 'cut' });
  compositor.start();

  const editor = new Editor($('#overlay'), programCanvas, {
    getScene: activeScene,
    getSelected: selectedItem,
    select,
    onChange: refreshGeomFields,
    onCommit: save,
  });

  buildTypeGrid();
  bindUI();
  renderScenes(); renderSources(); renderProps(); renderMixer();
  updateOutputInfo();
  layoutPreview();
  checkEnvironment();

  // Protezione: se l'ultima apertura non è arrivata a 10 secondi (app chiusa o
  // bloccata), questa volta i video locali non vengono caricati. Anche con ?sicuro.
  let safeMode = /[?&]sicuro\b/.test(location.search);
  try {
    if (localStorage.getItem(BOOT_GUARD)) safeMode = true;
    localStorage.setItem(BOOT_GUARD, String(Date.now()));
    const clearGuard = () => { try { localStorage.removeItem(BOOT_GUARD); } catch {} };
    setTimeout(clearGuard, 10000);
    addEventListener('pagehide', clearGuard); // chiusura normale: nessun avvio sicuro

  } catch { /* storage non disponibile */ }
  for (const scene of state.scenes) for (const it of scene.items) {
    if (it.type === 'video' && safeMode) {
      runtimes.set(it.id, { error: 'Video non caricato (avvio sicuro): tocca «Cambia video…»', release() {} });
      continue;
    }
    // Solo i video visibili della scena attiva partono subito: gli altri al cambio scena.
    if (it.type === 'video' && !(it.visible && scene.id === state.activeSceneId)) continue;
    ensureRuntime(it);
  }
  if (safeMode) toast('Avvio sicuro: l\'ultima apertura non è riuscita, quindi i video locali non sono stati caricati. Riselezionali con «Cambia video…».', 'error');
  // I video con audio non partono da soli all'apertura: ripartono al primo tocco.
  const resumeVideos = () => {
    for (const it of activeScene().items) {
      const el = it.type === 'video' && it.visible && runtimes.get(it.id)?.el;
      if (el?.paused && !el.ended) el.play().catch(() => {});
    }
  };
  addEventListener('pointerdown', resumeVideos, { once: true, capture: true });
  files.prune(state.scenes.flatMap(s => s.items.filter(i => i.type === 'video').map(i => i.id)));

  const uiLoop = () => { editor.draw(); updateMeters(); requestAnimationFrame(uiLoop); };
  uiLoop();
  setInterval(updateStats, 1000);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  resumeRestreamPending();
  // Accesso per i test automatici/debug.
  window.studio = { sport, get remote() { return remote; }, state, runtimes, audio, compositor, recorder, addSource, setActiveScene, startStream, stopStream, toggleRecord, startMic };
}

init();
