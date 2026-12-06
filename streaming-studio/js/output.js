// Uscite: registrazione locale, diretta WHIP (WebRTC) e diretta tramite relay RTMP.

export function pickMime(preferWebm = false) {
  if (typeof MediaRecorder === 'undefined') return '';
  // H.264 per primo: sui tablet è codificato dal chip video (molto più leggero di VP8/VP9).
  const webm = ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
  const mp4 = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'];
  const list = preferWebm ? [...webm, ...mp4] : [...mp4, ...webm];
  return list.find(m => MediaRecorder.isTypeSupported(m)) || '';
}

// Formato per il buffer dei replay: deve essere registrabile E riproducibile dal browser.
// MP4/H.264 per primo (codifica hardware sui tablet), poi WebM.
export function pickReplayMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const v = document.createElement('video');
  const candidates = [
    ['video/mp4;codecs=avc1,mp4a', 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'],
    ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'],
    ['video/mp4', 'video/mp4'],
    ['video/webm;codecs=h264,opus', 'video/webm; codecs="avc1"'],
    ['video/webm;codecs=vp8,opus', 'video/webm; codecs="vp8, opus"'],
    ['video/webm;codecs=vp9,opus', 'video/webm; codecs="vp9, opus"'],
    ['video/webm', 'video/webm'],
  ];
  const ok = candidates.find(([rec, play]) => MediaRecorder.isTypeSupported(rec) && v.canPlayType(play) !== '');
  return ok ? ok[0] : pickMime(true);
}

export class Recorder {
  constructor() { this.rec = null; this.chunks = []; this.bytes = 0; }

  get active() { return !!this.rec && this.rec.state !== 'inactive'; }

  start(stream, { videoBitrate, audioBitrate }) {
    const mimeType = pickMime(false);
    this.mimeType = mimeType || 'video/webm';
    this.chunks = [];
    this.bytes = 0;
    this.rec = new MediaRecorder(stream, {
      mimeType: mimeType || undefined,
      videoBitsPerSecond: videoBitrate * 1000,
      audioBitsPerSecond: audioBitrate * 1000,
    });
    this.rec.ondataavailable = e => { if (e.data.size) { this.chunks.push(e.data); this.bytes += e.data.size; } };
    this.rec.start(1000);
  }

  stop() {
    return new Promise(resolve => {
      if (!this.rec) return resolve(null);
      this.rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mimeType.split(';')[0] });
        this.chunks = [];
        this.rec = null;
        resolve(blob);
      };
      this.rec.stop();
    });
  }
}

function waitIceGathering(pc, timeout = 2500) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(resolve => {
    const t = setTimeout(done, timeout);
    function done() {
      clearTimeout(t);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    function check() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', check);
  });
}

import { heightForBitrate } from './network.js';

export class WhipPublisher {
  constructor() { this.pc = null; this.resource = null; this._lastBytes = 0; this._lastT = 0; this.adaptInfo = null; }

  // Qualità automatica: segue la banda disponibile stimata da WebRTC, senza interruzioni.
  async _adapt() {
    const pc = this.pc;
    if (!pc || pc.connectionState !== 'connected') return;
    const stats = await pc.getStats();
    let avail = null;
    stats.forEach(r => {
      if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && r.availableOutgoingBitrate) avail = r.availableOutgoingBitrate;
    });
    if (!avail) return;
    const target = Math.round(Math.max(300e3, Math.min(this.maxBps, avail * 0.85)));
    const h = heightForBitrate(target / 1000, this.srcH);
    const scale = Math.max(1, this.srcH / h);
    const sender = pc.getSenders().find(s => s.track?.kind === 'video');
    if (!sender) return;
    const prev = this.adaptInfo;
    this.adaptInfo = { availKbps: Math.round(avail / 1000), targetKbps: Math.round(target / 1000), height: Math.round(this.srcH / scale) };
    if (prev && Math.abs(prev.targetKbps - target / 1000) < prev.targetKbps * 0.1 && prev.height === this.adaptInfo.height) return;
    const p = sender.getParameters();
    if (!p.encodings?.length) p.encodings = [{}];
    p.encodings[0].maxBitrate = target;
    p.encodings[0].scaleResolutionDownBy = scale;
    try { await sender.setParameters(p); } catch { /* non supportato */ }
  }

  async start(stream, { url, token, videoBitrate, audioBitrate, onState, adaptive = false, maxBitrate = videoBitrate, outHeight = 0 }) {
    if (!url) throw new Error('Imposta l\'URL WHIP nelle impostazioni.');
    const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    this.pc = pc;
    this.token = token;
    const [vt] = stream.getVideoTracks();
    const [at] = stream.getAudioTracks();
    // Per la diretta si preferisce mantenere la risoluzione piena.
    if ('contentHint' in vt) vt.contentHint = 'detail';
    this.srcH = vt.getSettings().height || 720;
    this.maxBps = Math.max(videoBitrate, maxBitrate) * 1000;
    const startScale = outHeight && outHeight < this.srcH ? this.srcH / outHeight : 1;
    const vtx = pc.addTransceiver(vt, { direction: 'sendonly', streams: [stream], sendEncodings: [{ maxBitrate: videoBitrate * 1000, scaleResolutionDownBy: startScale }] });
    this.adaptive = adaptive;
    if (at) pc.addTransceiver(at, { direction: 'sendonly', streams: [stream], sendEncodings: [{ maxBitrate: audioBitrate * 1000 }] });

    // Molti servizi (es. Twitch) accettano solo H.264: lo mettiamo per primo.
    const caps = RTCRtpSender.getCapabilities?.('video');
    if (caps && vtx.setCodecPreferences) {
      const h264 = caps.codecs.filter(c => /h264/i.test(c.mimeType));
      const rest = caps.codecs.filter(c => !/h264/i.test(c.mimeType));
      if (h264.length) { try { vtx.setCodecPreferences([...h264, ...rest]); } catch { /* ignora */ } }
    }

    pc.addEventListener('connectionstatechange', () => onState?.(pc.connectionState));

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitIceGathering(pc);

    const headers = { 'Content-Type': 'application/sdp' };
    if (token) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers, body: pc.localDescription.sdp });
    } catch (e) {
      this.stop();
      throw new Error('Impossibile contattare il server WHIP (rete o CORS).');
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      this.stop();
      throw new Error(`Il server WHIP ha risposto ${res.status}${body ? ': ' + body.slice(0, 160) : ''}`);
    }
    const loc = res.headers.get('Location');
    if (loc) this.resource = new URL(loc, url).toString();
    const answer = await res.text();
    await pc.setRemoteDescription({ type: 'answer', sdp: answer });

    // Applica il bitrate massimo anche dopo la negoziazione.
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== 'video') continue;
      const p = sender.getParameters();
      if (!p.encodings?.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = videoBitrate * 1000;
      p.encodings[0].scaleResolutionDownBy = startScale;
      // In automatico si lascia al browser la scelta tra fluidità e definizione.
      p.degradationPreference = adaptive ? 'balanced' : 'maintain-resolution';
      try { await sender.setParameters(p); } catch { /* non supportato */ }
    }
    if (adaptive) this.adaptTimer = setInterval(() => this._adapt().catch(() => {}), 2000);
  }

  async kbps() {
    if (!this.pc) return 0;
    const stats = await this.pc.getStats();
    let bytes = 0;
    stats.forEach(r => { if (r.type === 'outbound-rtp') bytes += r.bytesSent || 0; });
    const now = performance.now();
    const k = this._lastT ? ((bytes - this._lastBytes) * 8) / (now - this._lastT) : 0;
    this._lastBytes = bytes; this._lastT = now;
    return Math.max(0, Math.round(k));
  }

  stop() {
    clearInterval(this.adaptTimer);
    if (this.resource) {
      const headers = this.token ? { Authorization: `Bearer ${this.token}` } : {};
      fetch(this.resource, { method: 'DELETE', headers }).catch(() => {});
    }
    this.pc?.close();
    this.pc = null;
    this.resource = null;
  }
}

export class RelayPublisher {
  constructor() { this.ws = null; this.rec = null; this.bytes = 0; this._lastBytes = 0; this._lastT = 0; }

  start(stream, { relayUrl, relayToken, rtmpUrl, streamKey, videoBitrate, audioBitrate, fps, onState, outHeight = 0, watchBacklog = false }) {
    return new Promise((resolve, reject) => {
      if (!relayUrl) return reject(new Error('Imposta l\'URL del relay nelle impostazioni.'));
      if (!rtmpUrl) return reject(new Error('Imposta il server RTMP nelle impostazioni.'));
      const mimeType = pickMime(true);
      if (!mimeType) return reject(new Error('Questo browser non supporta MediaRecorder.'));
      // Spazi o a capo incollati per sbaglio nella chiave rompono l'URL RTMP (ffmpeg li legge come parametri librtmp).
      const key = String(streamKey || '').replace(/\s+/g, '');
      // Una chiave stream è una sola parola (lettere, numeri, _ - . ? = &): se contiene altro
      // è stato incollato il testo sbagliato, e ffmpeg andrebbe in crash sul server.
      if (key && (!/^[A-Za-z0-9_\-.?=&]+$/.test(key) || key.length > 200)) {
        return reject(new Error('La chiave stream non è valida: nelle impostazioni (Diretta → Chiave stream) incolla solo la chiave copiata dal servizio (es. Restream → Chiave di streaming), senza altro testo.'));
      }
      const base = String(rtmpUrl).trim().replace(/\/+$/, '');
      const target = key ? `${base}/${key}` : base;
      const u = new URL(relayUrl);
      u.searchParams.set('target', target);
      u.searchParams.set('vb', videoBitrate);
      u.searchParams.set('ab', audioBitrate);
      u.searchParams.set('fps', fps);
      u.searchParams.set('mime', mimeType);
      // L'altezza viene sempre indicata: così il relay ricodifica il video in un H.264 standard
      // invece di inoltrare quello del browser, che YouTube/Restream a volte scartano e che
      // può far terminare ffmpeg (inoltro diretto solo per i server che non lo ricevono).
      const srcH = stream.getVideoTracks()[0]?.getSettings?.().height || 0;
      const h = outHeight || srcH;
      if (h) u.searchParams.set('h', h);
      if (relayToken) u.searchParams.set('token', relayToken);

      let opened = false;
      const ws = new WebSocket(u);
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      // Si inizia a inviare solo dopo la conferma del relay (token e destinazione validi).
      const begin = () => {
        opened = true;
        this.rec = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: videoBitrate * 1000,
          audioBitsPerSecond: audioBitrate * 1000,
          // Un fotogramma chiave ogni 2 s: richiesto da YouTube/Restream quando il relay
          // inoltra il video senza ricodificarlo (ignorato dai browser che non lo supportano).
          videoKeyFrameIntervalDuration: 2000,
        });
        this.rec.ondataavailable = e => {
          if (e.data.size && ws.readyState === WebSocket.OPEN) {
            this.bytes += e.data.size;
            ws.send(e.data);
          }
        };
        this.rec.start(250);
        onState?.('connected');
        // Se i dati si accumulano (upload troppo lento) lo si segnala: la regia può scendere di qualità.
        if (watchBacklog) {
          // Assestamento: niente avvisi nei primi 15 s e solo se il ritardo persiste.
          let lastWarn = Date.now();
          let slowChecks = 0;
          this.backlogTimer = setInterval(() => {
            const secs = ws.bufferedAmount / ((videoBitrate + audioBitrate) * 125);
            this.backlogSeconds = secs;
            slowChecks = secs > 4 ? slowChecks + 1 : 0;
            if (slowChecks >= 2 && Date.now() - lastWarn > 15000) { lastWarn = Date.now(); slowChecks = 0; onState?.('slow', secs); }
          }, 2000);
        }
        resolve();
      };
      ws.onmessage = e => {
        if (typeof e.data === 'string') {
          try {
            const msg = JSON.parse(e.data);
            if (msg.ready && !opened) begin();
            if (msg.error) onState?.('failed', msg.error);
          } catch { /* ignora */ }
        }
      };
      ws.onerror = () => { if (!opened) reject(new Error('Impossibile connettersi al relay.')); };
      ws.onclose = e => {
        this.rec?.state !== 'inactive' && this.rec?.stop();
        if (opened) onState?.('closed', e.reason);
        else reject(new Error(e.reason || 'Il relay ha rifiutato la connessione.'));
      };
    });
  }

  kbps() {
    const now = performance.now();
    const k = this._lastT ? ((this.bytes - this._lastBytes) * 8) / (now - this._lastT) : 0;
    this._lastBytes = this.bytes; this._lastT = now;
    return Math.max(0, Math.round(k));
  }

  stop() {
    clearInterval(this.backlogTimer);
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    this.rec = null;
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close(1000, 'stop');
    }
    this.ws = null;
  }
}

// Impedisce lo spegnimento dello schermo durante diretta/registrazione.
export class WakeLock {
  constructor() { this.lock = null; this.wanted = false; document.addEventListener('visibilitychange', () => this._reacquire()); }
  async acquire() {
    this.wanted = true;
    try { this.lock = await navigator.wakeLock?.request('screen'); } catch { /* non supportato */ }
  }
  release() { this.wanted = false; this.lock?.release().catch(() => {}); this.lock = null; }
  _reacquire() { if (this.wanted && document.visibilityState === 'visible') this.acquire(); }
}
