// Interazione touch/mouse sull'anteprima: selezione, spostamento, ridimensionamento,
// pizzico a due dita e calamita su bordi e centro.
import { TYPES } from './sources.js';

const HANDLE = 22; // px a schermo

export class Editor {
  constructor(overlay, program, { getScene, getSelected, select, onChange, onCommit }) {
    this.overlay = overlay;
    this.program = program;
    this.ctx = overlay.getContext('2d');
    this.getScene = getScene;
    this.getSelected = getSelected;
    this.select = select;
    this.onChange = onChange;
    this.onCommit = onCommit;
    this.pointers = new Map();
    this.mode = null;
    this.guides = [];

    overlay.addEventListener('pointerdown', e => this.down(e));
    overlay.addEventListener('pointermove', e => this.move(e));
    overlay.addEventListener('pointerup', e => this.up(e));
    overlay.addEventListener('pointercancel', e => this.up(e));
    new ResizeObserver(() => this.resize()).observe(overlay);
  }

  resize() {
    const r = this.overlay.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.overlay.width = Math.round(r.width * dpr);
    this.overlay.height = Math.round(r.height * dpr);
  }

  // Scala canvas di programma -> pixel CSS dell'anteprima.
  get scale() {
    const r = this.overlay.getBoundingClientRect();
    return r.width / this.program.width || 1;
  }

  toCanvas(e) {
    const r = this.overlay.getBoundingClientRect();
    const s = this.scale;
    return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s };
  }

  hit(p) {
    const scene = this.getScene();
    if (!scene) return null;
    for (let i = scene.items.length - 1; i >= 0; i--) {
      const it = scene.items[i];
      if (!it.visible || it.locked) continue;
      if (p.x >= it.x && p.x <= it.x + it.w && p.y >= it.y && p.y <= it.y + it.h) return it;
    }
    return null;
  }

  handleAt(item, p) {
    const tol = HANDLE / this.scale;
    const corners = { nw: [item.x, item.y], ne: [item.x + item.w, item.y], sw: [item.x, item.y + item.h], se: [item.x + item.w, item.y + item.h] };
    for (const [name, [cx, cy]] of Object.entries(corners)) {
      if (Math.abs(p.x - cx) <= tol && Math.abs(p.y - cy) <= tol) return name;
    }
    return null;
  }

  down(e) {
    this.overlay.setPointerCapture(e.pointerId);
    const p = this.toCanvas(e);
    this.pointers.set(e.pointerId, p);
    const sel = this.getSelected();

    if (this.pointers.size === 2 && sel && !sel.locked) {
      const [a, b] = [...this.pointers.values()];
      this.mode = 'pinch';
      this.start = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, item: { ...sel }, size: sel.settings.size };
      return;
    }
    if (this.pointers.size > 1) return;

    const handle = sel && !sel.locked && sel.visible ? this.handleAt(sel, p) : null;
    if (handle) {
      this.mode = 'resize';
      this.start = { p, handle, item: { ...sel }, size: sel.settings.size };
      return;
    }
    const hit = this.hit(p);
    if (hit) {
      if (hit !== sel) this.select(hit.id);
      this.mode = 'move';
      this.start = { p, item: { ...hit } };
    } else {
      this.select(null);
      this.mode = null;
    }
  }

  move(e) {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.toCanvas(e);
    this.pointers.set(e.pointerId, p);
    const sel = this.getSelected();
    if (!sel || !this.mode) return;
    const type = TYPES[sel.type];
    const s0 = this.start.item;

    if (this.mode === 'move') {
      let x = s0.x + (p.x - this.start.p.x);
      let y = s0.y + (p.y - this.start.p.y);
      [x, y] = this.snap(x, y, sel.w, sel.h);
      sel.x = Math.round(x);
      sel.y = Math.round(y);
    } else if (this.mode === 'resize') {
      const h = this.start.handle;
      const ax = h.includes('w') ? s0.x + s0.w : s0.x; // angolo opposto (fisso)
      const ay = h.includes('n') ? s0.y + s0.h : s0.y;
      let w = Math.max(16, Math.abs(p.x - ax));
      let hh = Math.max(16, Math.abs(p.y - ay));
      if (type.keepAspect) {
        const k = Math.max(w / s0.w, hh / s0.h);
        w = s0.w * k; hh = s0.h * k;
      }
      this.applySize(sel, type, w, hh, s0);
      sel.x = Math.round(h.includes('w') ? ax - sel.w : ax);
      sel.y = Math.round(h.includes('n') ? ay - sel.h : ay);
    } else if (this.mode === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const k = Math.max(0.05, Math.hypot(a.x - b.x, a.y - b.y) / this.start.dist);
      const cx = s0.x + s0.w / 2, cy = s0.y + s0.h / 2;
      this.applySize(sel, type, s0.w * k, s0.h * k, s0);
      sel.x = Math.round(cx - sel.w / 2);
      sel.y = Math.round(cy - sel.h / 2);
    }
    this.onChange(sel);
  }

  applySize(sel, type, w, h, s0) {
    if (type.autoSize) {
      // Per il testo si scala la dimensione del carattere.
      const k = h / s0.h;
      sel.settings.size = Math.max(8, Math.round(this.start.size * k));
      sel.w = s0.w * k; sel.h = s0.h * k;
    } else {
      sel.w = Math.round(w);
      sel.h = Math.round(h);
    }
  }

  snap(x, y, w, h) {
    const W = this.program.width, H = this.program.height;
    const th = 14 / this.scale;
    this.guides = [];
    const xs = [[0, 0], [W / 2 - w / 2, W / 2], [W - w, W]];
    const ys = [[0, 0], [H / 2 - h / 2, H / 2], [H - h, H]];
    for (const [target, line] of xs) if (Math.abs(x - target) < th) { x = target; this.guides.push({ x: line }); break; }
    for (const [target, line] of ys) if (Math.abs(y - target) < th) { y = target; this.guides.push({ y: line }); break; }
    return [x, y];
  }

  up(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      if (this.mode) this.onCommit();
      this.mode = null;
      this.guides = [];
    } else if (this.mode === 'pinch') {
      this.mode = null;
    }
  }

  // Disegna riquadro di selezione e guide sopra l'anteprima (non finisce in diretta).
  draw() {
    const { ctx, overlay } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    const sel = this.getSelected();
    const k = overlay.width / this.program.width;
    if (!k) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const px = 1 / k; // 1 pixel dispositivo in coordinate canvas

    ctx.strokeStyle = 'rgba(255, 80, 200, .9)';
    ctx.lineWidth = px * dpr;
    for (const g of this.guides) {
      ctx.beginPath();
      if (g.x !== undefined) { ctx.moveTo(g.x, 0); ctx.lineTo(g.x, this.program.height); }
      else { ctx.moveTo(0, g.y); ctx.lineTo(this.program.width, g.y); }
      ctx.stroke();
    }

    if (!sel || !sel.visible) return;
    ctx.strokeStyle = sel.locked ? '#8d94a8' : '#4c8dff';
    ctx.lineWidth = 2 * px * dpr;
    ctx.setLineDash(sel.locked ? [6 * px * dpr, 4 * px * dpr] : []);
    ctx.strokeRect(sel.x, sel.y, sel.w, sel.h);
    ctx.setLineDash([]);
    if (sel.locked) return;
    const hs = (HANDLE * dpr * px) * 0.6;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#4c8dff';
    for (const [cx, cy] of [[sel.x, sel.y], [sel.x + sel.w, sel.y], [sel.x, sel.y + sel.h], [sel.x + sel.w, sel.y + sel.h]]) {
      ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
      ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
    }
  }
}
