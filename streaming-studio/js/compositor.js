// Compositore: disegna la scena attiva (con transizioni) sul canvas di programma.
import { TYPES } from './sources.js';

export class Compositor {
  constructor(canvas, runtimes) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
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
    this.overlays = []; // funzioni (ctx, now) disegnate sopra la scena (es. replay)
  }

  setSize(w, h) {
    this.canvas.width = w;
    this.canvas.height = h;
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
    const { ctx, canvas } = this;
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
    for (const fn of this.overlays) {
      try { fn(this.ctx, now); } catch { /* ignora */ }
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
    const { ctx } = this;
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
