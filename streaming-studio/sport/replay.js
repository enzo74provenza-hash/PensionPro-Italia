// Replay istantaneo e highlights.
//
// ReplayBuffer registra continuamente il feed pulito in segmenti indipendenti
// (ogni segmento è un file video valido). I segmenti si SOVRAPPONGONO: il nuovo
// parte 15 s prima che il vecchio si fermi, così c'è sempre un unico file che
// contiene almeno gli ultimi 10 s e il replay non ha raccordi né buchi.
// Un highlight conserva il riferimento al suo file, quindi resta disponibile
// anche quando il buffer va avanti.
import { pickMime, pickReplayMime } from '../js/output.js';

export class ReplayBuffer {
  constructor({ segmentSeconds = 40, overlapSeconds = 15 } = {}) {
    this.segmentSeconds = segmentSeconds;
    this.overlapSeconds = overlapSeconds;
    this.segments = []; // dal più vecchio al più recente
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
    this.segments = [this._newSegment()];
    this.timer = setInterval(() => this._rotate(), this.segmentSeconds * 1000);
  }

  stop() {
    this.active = false;
    clearInterval(this.timer);
    for (const s of this.segments) this._stopSegment(s);
    this.segments = [];
  }

  get cur() { return this.segments[this.segments.length - 1] || null; }

  _newSegment() {
    const rec = new MediaRecorder(this.stream, {
      mimeType: this.mime || undefined,
      videoBitsPerSecond: this.vb * 1000,
      audioBitsPerSecond: this.ab * 1000,
    });
    const seg = { id: `seg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, rec, chunks: [], start: performance.now(), end: null, type: (rec.mimeType || this.mime || 'video/webm').split(';')[0], blob: null };
    rec.ondataavailable = e => { if (e.data.size) seg.chunks.push(e.data); };
    rec.start(500);
    return seg;
  }

  _stopSegment(seg) {
    if (seg.rec.state !== 'inactive') { seg.end = performance.now(); seg.rec.stop(); }
  }

  _rotate() {
    if (!this.active) return;
    const old = this.cur;
    this.segments.push(this._newSegment());
    // Il vecchio continua ancora per un po': copre i primi secondi del nuovo.
    setTimeout(() => this._stopSegment(old), this.overlapSeconds * 1000);
    // Bastano gli ultimi tre segmenti (gli highlight tengono i propri file).
    while (this.segments.length > 3) this.segments.shift();
  }

  _age(seg, now = performance.now()) { return ((seg.end ?? now) - seg.start) / 1000; }

  // Secondi disponibili per il replay (il segmento più lungo ancora in registrazione).
  get available() {
    const now = performance.now();
    return Math.max(0, ...this.segments.filter(s => !s.end).map(s => this._age(s, now)));
  }

  // Il segmento in registrazione più recente che contiene almeno `seconds` secondi;
  // se nessuno basta, quello più lungo.
  _pick(seconds) {
    const live = this.segments.filter(s => !s.end);
    if (!live.length) return null;
    const enough = live.filter(s => this._age(s) >= seconds + 0.3);
    return enough.length ? enough[enough.length - 1] : live[0];
  }

  // Come clip(), ma prima chiede al registratore i dati non ancora consegnati
  // (con l'MP4 arrivano a blocchi di alcuni secondi: senza questo mancherebbe la fine dell'azione).
  async clipFresh(seconds) {
    const seg = this._pick(seconds);
    if (seg && seg.rec.state === 'recording') {
      await new Promise(resolve => {
        const t = setTimeout(resolve, 600);
        seg.rec.addEventListener('dataavailable', () => { clearTimeout(t); setTimeout(resolve, 30); }, { once: true });
        try { seg.rec.requestData(); } catch { clearTimeout(t); resolve(); }
      });
    }
    return this.clip(seconds, seg);
  }

  // Un'unica parte con gli ultimi `seconds` secondi: [{ blob, from, to, len }]
  clip(seconds, seg = this._pick(seconds)) {
    if (!seg) return [];
    const now = performance.now();
    const age = this._age(seg, now);
    const blob = new Blob(seg.chunks, { type: seg.type });
    const len = Math.min(seconds, age);
    return [{ blob, from: Math.max(0, age - len), to: age, len, segId: seg.id }];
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
    // Si usa la durata reale del file (quando il browser la conosce): la clip finisce
    // sull'ultimo fotogramma disponibile e dura esattamente quanto richiesto.
    // (non per le clip dell'archivio, che hanno già posizioni assolute nel file)
    if (!p.abs && isFinite(el.duration) && el.duration > 0) {
      const len = p.len ?? (p.to - p.from);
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
