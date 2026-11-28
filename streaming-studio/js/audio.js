// Motore audio: ogni canale -> volume -> (vu-meter) -> gate scena -> master -> uscita.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.channels = new Map();
    this.monitorOn = false;
  }

  ensure() {
    if (this.ctx) return this.ctx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: 'interactive', sampleRate: 48000 });
    this.master = this.ctx.createGain();
    this.masterAnalyser = this.ctx.createAnalyser();
    this.masterAnalyser.fftSize = 1024;
    this.dest = this.ctx.createMediaStreamDestination();
    this.monitor = this.ctx.createGain();
    this.monitor.gain.value = this.monitorOn ? 1 : 0;
    this.master.connect(this.dest);
    this.master.connect(this.masterAnalyser);
    this.master.connect(this.monitor);
    this.monitor.connect(this.ctx.destination);
    // Tono silenzioso per mantenere sempre attiva la traccia audio di uscita.
    const silent = this.ctx.createConstantSource();
    const g = this.ctx.createGain();
    g.gain.value = 0;
    silent.connect(g).connect(this.dest);
    silent.start();
    return this.ctx;
  }

  async resume() {
    this.ensure();
    if (this.ctx.state !== 'running') {
      try { await this.ctx.resume(); } catch { /* serve un gesto dell'utente */ }
    }
  }

  get track() {
    this.ensure();
    return this.dest.stream.getAudioTracks()[0];
  }

  setMonitor(on) {
    this.monitorOn = on;
    if (this.monitor) this.monitor.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.02);
  }

  addStream(id, name, stream, opts) {
    this.ensure();
    return this._add(id, name, this.ctx.createMediaStreamSource(stream), opts);
  }

  addElement(id, name, el, opts) {
    this.ensure();
    // Un elemento può essere collegato una sola volta: lo memorizziamo sull'elemento.
    if (!el._studioSource) el._studioSource = this.ctx.createMediaElementSource(el);
    return this._add(id, name, el._studioSource, opts);
  }

  _add(id, name, src, { volume = 1, muted = false, active = true } = {}) {
    this.remove(id);
    const gain = this.ctx.createGain();
    const gate = this.ctx.createGain();
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 1024;
    gain.gain.value = muted ? 0 : volume;
    gate.gain.value = active ? 1 : 0;
    src.connect(gain);
    gain.connect(analyser);
    gain.connect(gate);
    gate.connect(this.master);
    const ch = { id, name, src, gain, gate, analyser, volume, muted, active, buf: new Float32Array(analyser.fftSize) };
    this.channels.set(id, ch);
    this.onchange?.();
    return ch;
  }

  setVolume(id, v) {
    const ch = this.channels.get(id);
    if (!ch) return;
    ch.volume = v;
    if (!ch.muted) ch.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  setMuted(id, muted) {
    const ch = this.channels.get(id);
    if (!ch) return;
    ch.muted = muted;
    ch.gain.gain.setTargetAtTime(muted ? 0 : ch.volume, this.ctx.currentTime, 0.02);
  }

  setActive(id, active, seconds = 0.3) {
    const ch = this.channels.get(id);
    if (!ch || ch.active === active) return;
    ch.active = active;
    ch.gate.gain.setTargetAtTime(active ? 1 : 0, this.ctx.currentTime, Math.max(0.01, seconds / 3));
  }

  rename(id, name) {
    const ch = this.channels.get(id);
    if (ch) { ch.name = name; this.onchange?.(); }
  }

  remove(id) {
    const ch = this.channels.get(id);
    if (!ch) return;
    try { ch.src.disconnect(ch.gain); } catch { /* già scollegato */ }
    ch.gain.disconnect();
    ch.gate.disconnect();
    this.channels.delete(id);
    this.onchange?.();
  }

  // Picco in dBFS (-60..0) per i vu-meter.
  level(analyser, buf) {
    if (!analyser) return -60;
    if (!buf || buf.length !== analyser.fftSize) buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      const a = Math.abs(buf[i]);
      if (a > peak) peak = a;
    }
    return Math.max(-60, 20 * Math.log10(peak || 1e-6));
  }
}
