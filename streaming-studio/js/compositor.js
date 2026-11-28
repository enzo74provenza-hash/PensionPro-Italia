// Compositore: disegna la scena attiva (con transizioni) sul canvas di programma.
//
// Due uscite:
//  - "clean" (feed pulito): solo la scena, cioè la partita senza replay. È quella che
//    viene registrata e usata dal buffer dei replay, così la registrazione non si interrompe.
//  - "program": feed pulito + livelli sovrapposti (es. replay). È quella che va in diretta.
import { TYPES } from './sources.js';

export class Compositor {
  constructor(canvas, runtimes) {
    this.canvas = canvas;
    // Niente modalità «desynchronized»: sui tablet Android mostrerebbe a schermo anche i
    // passaggi intermedi del disegno (es. la partita senza il replay sopra), cioè tremolio.
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.runtimes = runtimes;
    this.scene = null;
    this.prevScene = null;
    this.transStart = 0;
    this.transDur = 0;
    this.fps = 30;
    this.frames = 0;
    this.measuredFps = 0;
    this._fpsT = performance.now();
    this._last = 0;
    this.running = false;
    this.overlays = []; // funzioni (ctx, now, clean) disegnate sopra la scena (es. replay)
    this.clean = document.createElement('canvas');
    this.cctx = this.clean.getContext('2d', { alpha: false });
  }

  setSize(w, h) {
    this.canvas.width = w;
    this.canvas.height = h;
    this.clean.width = w;
    this.clean.height = h;
  }

  setScene(scene, { type = 'fade', duration = 400 } = {}) {
    if (scene === this.scene) return;
    if (this.scene && type === 'fade' && duration > 0) {
      this.prevScene = this.scene;
      this.transStart = performance.now();
      this.transDur = duration;
    } else {
      this.prevScene = null;
    }
    this.scene = scene;
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      const now = performance.now();
      const interval = 1000 / this.fps;
      if (now - this._last >= interval - 3) {
        this._last = now;
        this.render(now);
      }
      // In background requestAnimationFrame si ferma: si passa a un timer.
      if (document.hidden) setTimeout(loop, interval);
      else requestAnimationFrame(loop);
    };
    loop();
  }

  stop() { this.running = false; }

  render(now = performance.now()) {
    const ctx = this.cctx;
    const canvas = this.clean;
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let t = 1;
    if (this.prevScene) {
      t = Math.min(1, (now - this.transStart) / this.transDur);
      if (t >= 1) this.prevScene = null;
      else this.drawScene(this.prevScene, 1);
    }
    if (this.scene) this.drawScene(this.scene, t);
    // Programma = feed pulito + livelli sovrapposti.
    this.ctx.globalAlpha = 1;
    this.ctx.drawImage(this.clean, 0, 0);
    for (const fn of this.overlays) {
      try { fn(this.ctx, now, this.clean); } catch { /* ignora */ }
      this.ctx.globalAlpha = 1;
    }

    this.frames++;
    if (now - this._fpsT >= 1000) {
      this.measuredFps = Math.round((this.frames * 1000) / (now - this._fpsT));
      this.frames = 0;
      this._fpsT = now;
    }
  }

  drawScene(scene, alpha) {
    const ctx = this.cctx;
    for (const item of scene.items) {
      if (!item.visible) continue;
      const type = TYPES[item.type];
      const rt = this.runtimes.get(item.id);
      if (!type || !rt || rt.error || rt.loading) continue;
      ctx.globalAlpha = alpha * (item.opacity ?? 1);
      try { type.draw(ctx, item, rt); } catch { /* frame non ancora pronto */ }
    }
    ctx.globalAlpha = 1;
  }
}
