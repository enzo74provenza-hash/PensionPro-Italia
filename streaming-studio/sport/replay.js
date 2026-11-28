// Replay istantaneo e highlights.
//
// ReplayBuffer registra continuamente l'uscita di programma in segmenti
// indipendenti (ogni segmento è un file video valido). Per un replay degli
// ultimi N secondi si prendono la coda del segmento precedente e la parte già
// registrata di quello corrente. Un highlight conserva i riferimenti ai suoi
// segmenti, quindi resta disponibile anche quando il buffer va avanti.
import { pickMime, pickReplayMime } from '../js/output.js';

export class ReplayBuffer {
  constructor({ segmentSeconds = 40 } = {}) {
    this.segmentSeconds = segmentSeconds;
    this.prev = null;
    this.cur = null;
    this.active = false;
    this.timer = null;
  }

  start(stream, { videoBitrate = 2500, audioBitrate = 128 } = {}) {
    if (this.active) return;
    this.stream = stream;
    this.vb = videoBitrate;
    this.ab = audioBitrate;
    this.mime = pickReplayMime();
    this.active = true;
    this.cur = this._newSegment();
    this.timer = setInterval(() => this._rotate(), this.segmentSeconds * 1000);
  }

  stop() {
    this.active = false;
    clearInterval(this.timer);
    for (const s of [this.prev, this.cur]) if (s && s.rec.state !== 'inactive') { s.end = performance.now(); s.rec.stop(); }
    this.prev = null;
    this.cur = null;
  }

  _newSegment() {
    const rec = new MediaRecorder(this.stream, {
      mimeType: this.mime || undefined,
      videoBitsPerSecond: this.vb * 1000,
      audioBitsPerSecond: this.ab * 1000,
    });
    const seg = { rec, chunks: [], start: performance.now(), end: null, type: (rec.mimeType || this.mime || 'video/webm').split(';')[0], blob: null };
    rec.ondataavailable = e => { if (e.data.size) seg.chunks.push(e.data); };
    rec.start(500);
    return seg;
  }

  _rotate() {
    if (!this.active) return;
    const old = this.cur;
    this.cur = this._newSegment(); // il nuovo parte prima di fermare il vecchio: nessun buco
    old.end = performance.now();
    old.rec.stop();
    this.prev = old;
  }

  // Secondi disponibili per il replay.
  get available() {
    if (!this.cur) return 0;
    const from = this.prev ? this.prev.start : this.cur.start;
    return (performance.now() - from) / 1000;
  }

  // Come clip(), ma prima chiede al registratore i dati non ancora consegnati
  // (con l'MP4 arrivano a blocchi di alcuni secondi: senza questo mancherebbe la fine dell'azione).
  async clipFresh(seconds) {
    const seg = this.cur;
    if (seg && seg.rec.state === 'recording') {
      await new Promise(resolve => {
        const t = setTimeout(resolve, 600);
        seg.rec.addEventListener('dataavailable', () => { clearTimeout(t); setTimeout(resolve, 30); }, { once: true });
        try { seg.rec.requestData(); } catch { clearTimeout(t); resolve(); }
      });
    }
    return this.clip(seconds);
  }

  // Parti da riprodurre per gli ultimi `seconds` secondi: [{ blob, from, to }]
  clip(seconds) {
    if (!this.cur) return [];
    const now = performance.now();
    const from = now - seconds * 1000;
    const parts = [];
    for (const seg of [this.prev, this.cur]) {
      if (!seg) continue;
      const segEnd = seg.end ?? now;
      if (segEnd <= from) continue;
      const done = seg.end && seg.rec.state === 'inactive';
      const blob = done ? (seg.blob ||= new Blob(seg.chunks, { type: seg.type })) : new Blob(seg.chunks, { type: seg.type });
      parts.push({ blob, from: Math.max(0, (Math.max(from, seg.start) - seg.start) / 1000), to: (segEnd - seg.start) / 1000 });
    }
    return parts;
  }
}

function once(el, event, timeout = 4000) {
  return new Promise(resolve => {
    const t = setTimeout(done, timeout);
    function done() { clearTimeout(t); el.removeEventListener(event, done); resolve(); }
    el.addEventListener(event, done);
  });
}

// Riproduce in sequenza una lista di parti.
export class ClipPlayer {
  constructor({ muted = true } = {}) {
    this.el = document.createElement('video');
    this.el.muted = muted;
    this.el.playsInline = true;
    this.el.setAttribute('playsinline', '');
    this.active = false;
    this.url = null;
    this._token = 0;
  }

  async play(parts, { rate = 1 } = {}) {
    const token = ++this._token;
    this.active = true;
    this.rate = rate;
    this.startedAt = performance.now();
    for (const p of parts) {
      if (token !== this._token) return;
      await this._playPart(p, token);
    }
    if (token === this._token) this.stop();
  }

  async _playPart(p, token) {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(p.blob);
    const el = this.el;
    el.src = this.url;
    el.load();
    await once(el, 'loadedmetadata');
    if (token !== this._token) return;
    // Se il file contiene meno di quanto previsto (dati ancora in arrivo), si allinea la
    // fine della clip all'ultimo fotogramma disponibile, mantenendone la durata.
    if (isFinite(el.duration) && el.duration > 0 && el.duration < p.to - 0.3) {
      const len = p.to - p.from;
      p = { ...p, to: el.duration, from: Math.max(0, el.duration - len) };
    }
    if (p.from > 0.05) {
      el.currentTime = p.from;
      await once(el, 'seeked', 3000);
    }
    el.playbackRate = this.rate;
    try { await el.play(); } catch { /* autoplay bloccato */ }
    await new Promise(resolve => {
      const check = () => {
        if (token !== this._token || el.ended || el.currentTime >= p.to - 0.08) { clearInterval(iv); el.removeEventListener('ended', check); resolve(); }
      };
      const iv = setInterval(check, 40);
      el.addEventListener('ended', check);
    });
    el.pause();
  }

  setRate(rate) { this.rate = rate; this.el.playbackRate = rate; }

  stop() {
    this._token++;
    this.active = false;
    this.el.pause();
    this.onended?.();
  }
}

// Disegna un video adattandolo (bande nere) nel canvas.
export function drawContain(ctx, el, W, H) {
  const vw = el.videoWidth, vh = el.videoHeight;
  if (!vw || !vh) return;
  const k = Math.min(W / vw, H / vh);
  const w = vw * k, h = vh * k;
  ctx.drawImage(el, (W - w) / 2, (H - h) / 2, w, h);
}

// Crea un file video da una o più clip (con cartello iniziale opzionale per ogni clip).
// Avviene in tempo reale: una clip di 10 s richiede circa 10 s.
export async function renderClips(clips, { width = 1280, height = 720, fps = 30, videoBitrate = 4000, audioCtx, onProgress } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const player = new ClipPlayer({ muted: false });
  let audioTrack = null;
  if (audioCtx) {
    const dest = audioCtx.createMediaStreamDestination();
    audioCtx.createMediaElementSource(player.el).connect(dest);
    audioTrack = dest.stream.getAudioTracks()[0];
  } else {
    player.el.muted = true;
  }
  const tracks = [canvas.captureStream(fps).getVideoTracks()[0]];
  if (audioTrack) tracks.push(audioTrack);
  const mime = pickMime(false);
  const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: mime || undefined, videoBitsPerSecond: videoBitrate * 1000 });
  const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);

  let title = null;
  const draw = () => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    if (title) {
      const g = ctx.createLinearGradient(0, 0, width, height);
      g.addColorStop(0, '#16213a'); g.addColorStop(1, '#2b1636');
      ctx.fillStyle = g; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${Math.round(height / 14)}px system-ui, sans-serif`;
      ctx.fillText(title.main, width / 2, height / 2 - height / 20);
      ctx.font = `400 ${Math.round(height / 24)}px system-ui, sans-serif`;
      ctx.fillStyle = '#c9d3ff';
      ctx.fillText(title.sub || '', width / 2, height / 2 + height / 16);
    } else {
      drawContain(ctx, player.el, width, height);
    }
  };
  const iv = setInterval(draw, 1000 / fps);
  rec.start(1000);
  try {
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      onProgress?.(i, clips.length);
      if (c.title) {
        title = c.title;
        await new Promise(r => setTimeout(r, c.titleSeconds ?? 1500));
        title = null;
      }
      await player.play(c.parts);
    }
  } finally {
    clearInterval(iv);
    await new Promise(resolve => { rec.onstop = resolve; rec.stop(); });
  }
  onProgress?.(clips.length, clips.length);
  return new Blob(chunks, { type: (rec.mimeType || mime || 'video/webm').split(';')[0] });
}
