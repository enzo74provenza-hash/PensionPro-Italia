// Tipi di sorgente: definizione, creazione del runtime e disegno sul canvas.
import { acquireCamera, capabilities, loadImage } from './media.js';

const pad = n => String(n).padStart(2, '0');

function expandTokens(text) {
  if (!text.includes('{')) return text;
  const d = new Date();
  return text
    .replaceAll('{ora}', `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`)
    .replaceAll('{data}', d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
}

function makeVideoEl({ muted = true, loop = false } = {}) {
  const v = document.createElement('video');
  v.muted = muted;
  v.loop = loop;
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.autoplay = true;
  return v;
}

// Disegna un elemento multimediale nel box dell'item secondo la modalità di adattamento.
function drawMedia(ctx, el, srcW, srcH, item, { fit = 'cover', mirror = false, dzoom = 1, panX = 0, panY = 0 } = {}) {
  if (!srcW || !srcH) return;
  const { x, y, w, h } = item;
  let sx = 0, sy = 0, sw = srcW, sh = srcH, dx = x, dy = y, dw = w, dh = h;
  const sr = srcW / srcH, dr = w / h;
  if (fit === 'cover') {
    if (sr > dr) { sw = srcH * dr; sx = (srcW - sw) / 2; }
    else { sh = srcW / dr; sy = (srcH - sh) / 2; }
  } else if (fit === 'contain') {
    if (sr > dr) { dh = w / sr; dy = y + (h - dh) / 2; }
    else { dw = h * sr; dx = x + (w - dw) / 2; }
  }
  // Zoom digitale con spostamento dell'inquadratura (per fotocamere senza zoom).
  const dz = Math.max(1, Number(dzoom) || 1);
  if (dz > 1) {
    const nw = sw / dz, nh = sh / dz;
    sx += (sw - nw) / 2 * (1 + (Number(panX) || 0));
    sy += (sh - nh) / 2 * (1 + (Number(panY) || 0));
    sw = nw; sh = nh;
  }
  if (mirror) {
    ctx.save();
    ctx.translate(dx + dw, dy);
    ctx.scale(-1, 1);
    ctx.drawImage(el, sx, sy, sw, sh, 0, 0, dw, dh);
    ctx.restore();
  } else {
    ctx.drawImage(el, sx, sy, sw, sh, dx, dy, dw, dh);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const fitOptions = [['cover', 'Riempi (ritaglia)'], ['contain', 'Adatta (bande)'], ['stretch', 'Estendi']];

// ---------------------------------------------------------------- zoom della fotocamera

const camRuntimes = new Map(); // id sorgente -> runtime (per i comandi di zoom)

export function cameraZoomInfo(itemId) {
  const rt = camRuntimes.get(itemId);
  const caps = rt?.track?.getCapabilities?.().zoom;
  if (!caps || !(caps.max > caps.min)) return null;
  return { min: caps.min, max: caps.max, value: rt.track.getSettings().zoom || Math.max(1, caps.min) };
}

// action: 'in' | 'out' | 'wide' | 'reset' | numero. Restituisce un messaggio se non è possibile.
export async function cameraZoom(item, action) {
  const rt = camRuntimes.get(item.id);
  const info = cameraZoomInfo(item.id);
  if (!rt || !info) return 'Questa fotocamera non permette lo zoom dal browser: usa lo zoom digitale qui sotto.';
  let v = info.value;
  if (action === 'in') v *= 1.25;
  else if (action === 'out') v *= 0.8;
  else if (action === 'wide') v = info.min;
  else if (action === 'reset') v = Math.max(1, info.min);
  else if (typeof action === 'number') v = action;
  v = Math.min(info.max, Math.max(info.min, v));
  try { await rt.track.applyConstraints({ advanced: [{ zoom: v }] }); } catch { return 'Zoom non applicabile su questa fotocamera.'; }
  item.settings.zoom = v;
  return '';
}

export const TYPES = {
  camera: {
    label: 'Fotocamera', icon: '📷', desc: 'Fotocamera anteriore o posteriore',
    keepAspect: true,
    available: () => capabilities.getUserMedia,
    defaults: () => ({ deviceId: '', facingMode: 'user', resolution: '1280x720', mirror: false, fit: 'cover', zoom: 1, dzoom: 1, panX: 0, panY: 0 }),
    zoomable: true,
    async create(item) {
      const handle = await acquireCamera(item.settings);
      const el = makeVideoEl();
      el.srcObject = handle.stream;
      await el.play().catch(() => {});
      const track = handle.stream.getVideoTracks()[0];
      const rt = { el, release: () => { el.srcObject = null; camRuntimes.delete(item.id); handle.release(); }, track };
      camRuntimes.set(item.id, rt);
      // Ripristina lo zoom ottico salvato.
      if (item.settings.zoom && item.settings.zoom !== 1 && cameraZoomInfo(item.id)) cameraZoom(item, Number(item.settings.zoom));
      return rt;
    },
    size: rt => [rt.el.videoWidth, rt.el.videoHeight],
    draw(ctx, item, rt) { drawMedia(ctx, rt.el, rt.el.videoWidth, rt.el.videoHeight, item, item.settings); },
  },

  screen: {
    label: 'Schermo', icon: '🖥', desc: 'Condivisione schermo (dove supportata)',
    keepAspect: true,
    available: () => capabilities.getDisplayMedia,
    defaults: () => ({ fit: 'contain', audio: true }),
    needsGesture: true,
    async create(item, { audio }) {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: !!item.settings.audio });
      const el = makeVideoEl();
      el.srcObject = stream;
      await el.play().catch(() => {});
      const rt = { el, release: () => { audio.remove(item.id); stream.getTracks().forEach(t => t.stop()); el.srcObject = null; } };
      if (stream.getAudioTracks().length) {
        rt.audioChannel = audio.addStream(item.id, item.name, stream, item.audio);
      }
      stream.getVideoTracks()[0].addEventListener('ended', () => { rt.error = 'Condivisione terminata'; rt.onerror?.(); });
      return rt;
    },
    size: rt => [rt.el.videoWidth, rt.el.videoHeight],
    draw(ctx, item, rt) { drawMedia(ctx, rt.el, rt.el.videoWidth, rt.el.videoHeight, item, item.settings); },
  },

  image: {
    label: 'Immagine', icon: '🖼', desc: 'Logo, sfondo, banner (PNG/JPG/GIF)',
    keepAspect: true,
    file: 'image/*',
    available: () => true,
    defaults: () => ({ src: '', fit: 'stretch' }),
    async create(item) {
      if (!item.settings.src) throw new Error('Nessuna immagine selezionata');
      const el = await loadImage(item.settings.src);
      return { el, release() {} };
    },
    size: rt => [rt.el.naturalWidth, rt.el.naturalHeight],
    draw(ctx, item, rt) { drawMedia(ctx, rt.el, rt.el.naturalWidth, rt.el.naturalHeight, item, item.settings); },
  },

  video: {
    label: 'File video', icon: '🎞', desc: 'Video dal dispositivo, con audio',
    keepAspect: true,
    file: 'video/*',
    available: () => true,
    defaults: () => ({ fileName: '', loop: true, fit: 'contain' }),
    async create(item, { audio, files }) {
      // Senza attese se il file è già in memoria: alcuni tablet (Safari) bloccano
      // la riproduzione se tra il tocco e play() passa troppo tempo.
      const file = files.get(item.id) || (files.load && await files.load(item.id));
      if (!file) throw new Error('Riseleziona il file video (Proprietà → Cambia video…)');
      const url = URL.createObjectURL(file);
      const el = makeVideoEl({ muted: false, loop: item.settings.loop });
      el.preload = 'auto';
      el.src = url;
      const rt = { el, release: () => { audio.remove(item.id); el.pause(); el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); } };
      rt.audioChannel = audio.addElement(item.id, item.name, el, item.audio);
      el.addEventListener('error', () => { rt.error = 'Il video non si legge: riselezionalo (Proprietà → Cambia video…)'; rt.onerror?.(); }, { once: true });
      // Senza attendere all'infinito: se il browser non lo avvia da solo, parte al primo tocco.
      await Promise.race([el.play().catch(() => {}), new Promise(r => setTimeout(r, 2500))]);
      return rt;
    },
    size: rt => [rt.el.videoWidth, rt.el.videoHeight],
    draw(ctx, item, rt) { drawMedia(ctx, rt.el, rt.el.videoWidth, rt.el.videoHeight, item, item.settings); },
  },

  text: {
    label: 'Testo', icon: '🔤', desc: 'Titoli e scritte libere, {ora} e {data}',
    keepAspect: true,
    autoSize: true,
    available: () => true,
    defaults: () => ({
      text: 'Il tuo testo', font: 'system-ui, sans-serif', size: 64, color: '#ffffff', bold: true,
      align: 'left', bg: '#000000', bgOn: false, bgPad: 20, outline: 0, outlineColor: '#000000', shadow: true,
    }),
    async create() { return { release() {} }; },
    measure(ctx, item) {
      const s = item.settings;
      ctx.font = `${s.bold ? '700' : '400'} ${s.size}px ${s.font}`;
      const lines = expandTokens(s.text || ' ').split('\n');
      const lh = s.size * 1.2;
      const pad = s.bgOn ? s.bgPad : 0;
      const w = Math.max(...lines.map(l => ctx.measureText(l).width), 1) + pad * 2;
      const h = lines.length * lh + pad * 2;
      return { lines, lh, pad, w, h };
    },
    draw(ctx, item) {
      const s = item.settings;
      const m = this.measure(ctx, item);
      // Mantiene il box allineato al contenuto (ancorato in alto a sinistra).
      item.w = m.w; item.h = m.h;
      if (s.bgOn) {
        ctx.fillStyle = s.bg;
        roundRect(ctx, item.x, item.y, m.w, m.h, Math.min(16, s.size / 4));
        ctx.fill();
      }
      ctx.textBaseline = 'top';
      ctx.textAlign = s.align;
      const ax = s.align === 'center' ? item.x + m.w / 2 : s.align === 'right' ? item.x + m.w - m.pad : item.x + m.pad;
      if (s.shadow) { ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = s.size / 8; ctx.shadowOffsetY = s.size / 20; }
      m.lines.forEach((line, i) => {
        const ly = item.y + m.pad + i * m.lh + (m.lh - s.size) / 2;
        if (s.outline > 0) {
          ctx.lineWidth = s.outline * 2;
          ctx.strokeStyle = s.outlineColor;
          ctx.lineJoin = 'round';
          ctx.strokeText(line, ax, ly);
        }
        ctx.fillStyle = s.color;
        ctx.fillText(line, ax, ly);
      });
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    },
  },

  color: {
    label: 'Colore / riquadro', icon: '🟦', desc: 'Sfondo pieno o fascia colorata',
    keepAspect: false,
    available: () => true,
    defaults: () => ({ color: '#1b2233', color2: '#2b1b3a', gradient: false, radius: 0 }),
    async create() { return { release() {} }; },
    draw(ctx, item) {
      const s = item.settings;
      if (s.gradient) {
        const g = ctx.createLinearGradient(item.x, item.y, item.x + item.w, item.y + item.h);
        g.addColorStop(0, s.color);
        g.addColorStop(1, s.color2);
        ctx.fillStyle = g;
      } else ctx.fillStyle = s.color;
      if (s.radius > 0) { roundRect(ctx, item.x, item.y, item.w, item.h, s.radius); ctx.fill(); }
      else ctx.fillRect(item.x, item.y, item.w, item.h);
    },
  },
};

// Campi del pannello Proprietà specifici per tipo.
export function typeFields(type) {
  switch (type) {
    case 'camera': return [
      { key: 'deviceId', label: 'Dispositivo', type: 'device', kind: 'videoinput', restart: true },
      { key: 'resolution', label: 'Risoluzione fotocamera', type: 'select', restart: true,
        options: [['640x480', '640×480'], ['1280x720', '1280×720'], ['1920x1080', '1920×1080']] },
      { key: 'mirror', label: 'Specchia immagine', type: 'checkbox' },
      { key: 'fit', label: 'Adattamento', type: 'select', options: fitOptions },
      { type: 'flip' },
      { type: 'zoominfo' },
      { type: 'button', label: '🔍＋ Avvicina', action: item => cameraZoom(item, 'in') },
      { type: 'button', label: '🔍－ Allontana', action: item => cameraZoom(item, 'out') },
      { type: 'button', label: '↔ Grandangolo: tutto il campo', action: item => cameraZoom(item, 'wide') },
      { type: 'button', label: '1× Zoom normale', action: item => cameraZoom(item, 'reset') },
      { key: 'dzoom', label: 'Zoom digitale (per fotocamere senza zoom)', type: 'range', min: 1, max: 4, step: 0.05 },
      { key: 'panX', label: 'Sposta inquadratura ← →', type: 'range', min: -1, max: 1, step: 0.02 },
      { key: 'panY', label: 'Sposta inquadratura ↑ ↓', type: 'range', min: -1, max: 1, step: 0.02 },
    ];
    case 'screen': return [
      { key: 'fit', label: 'Adattamento', type: 'select', options: fitOptions },
      { key: 'audio', label: 'Cattura anche l\'audio', type: 'checkbox' },
      { type: 'restart', label: 'Avvia / riavvia condivisione' },
    ];
    case 'image': return [
      { key: 'fit', label: 'Adattamento', type: 'select', options: fitOptions },
      { type: 'file', label: 'Cambia immagine…' },
    ];
    case 'video': return [
      { key: 'loop', label: 'Ripeti in loop', type: 'checkbox', live: (rt, v) => { const ended = rt.el.ended; rt.el.loop = !!v; if (v && ended) rt.el.play().catch(() => {}); } },
      { key: 'fit', label: 'Adattamento', type: 'select', options: fitOptions },
      { type: 'file', label: 'Cambia video…' },
      { type: 'playback' },
    ];
    case 'text': return [
      { key: 'text', label: 'Testo ({ora} e {data} si aggiornano da soli)', type: 'textarea' },
      { key: 'font', label: 'Carattere', type: 'select', options: [
        ['system-ui, sans-serif', 'Sistema'], ['Georgia, serif', 'Serif'], ['"Courier New", monospace', 'Monospazio'],
        ['Impact, "Arial Black", sans-serif', 'Impatto'], ['"Trebuchet MS", sans-serif', 'Trebuchet'],
      ] },
      { key: 'size', label: 'Dimensione', type: 'range', min: 12, max: 240, step: 1 },
      { key: 'color', label: 'Colore testo', type: 'color' },
      { key: 'bold', label: 'Grassetto', type: 'checkbox' },
      { key: 'shadow', label: 'Ombra', type: 'checkbox' },
      { key: 'align', label: 'Allineamento', type: 'select', options: [['left', 'Sinistra'], ['center', 'Centro'], ['right', 'Destra']] },
      { key: 'outline', label: 'Contorno', type: 'range', min: 0, max: 12, step: 1 },
      { key: 'outlineColor', label: 'Colore contorno', type: 'color' },
      { key: 'bgOn', label: 'Sfondo dietro al testo', type: 'checkbox' },
      { key: 'bg', label: 'Colore sfondo', type: 'color' },
      { key: 'bgPad', label: 'Margine sfondo', type: 'range', min: 0, max: 80, step: 1 },
    ];
    case 'color': return [
      { key: 'color', label: 'Colore', type: 'color' },
      { key: 'gradient', label: 'Sfumatura', type: 'checkbox' },
      { key: 'color2', label: 'Secondo colore', type: 'color' },
      { key: 'radius', label: 'Angoli arrotondati', type: 'range', min: 0, max: 200, step: 1 },
    ];
    default: return TYPES[type]?.fields || [];
  }
}
