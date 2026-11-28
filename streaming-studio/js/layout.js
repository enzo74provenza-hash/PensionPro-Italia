// Disposizione della regia: il video resta sempre al centro e il più grande possibile;
// i pannelli si spostano a sinistra, sotto o a destra, si riducono o si nascondono.
// C'è anche la modalità «Focus»: solo video con una barra di comandi essenziali.

const KEY = 'studioLive.layout.v1';
const DOCKS = ['left', 'bottom', 'right'];
const DOCK_NAMES = { left: 'Sinistra', bottom: 'Sotto il video', right: 'Destra', hidden: 'Nascosto' };

export const PRESETS = {
  completa: {
    label: 'Regia completa',
    panels: { scenes: ['left', 0], sources: ['left', 1], transition: ['bottom', 0], mixer: ['bottom', 1], controls: ['right', 0], replay: ['right', 1], props: ['right', 2] },
  },
  partita: {
    label: 'Partita (video grande)',
    panels: { scenes: ['left', 0], controls: ['right', 0], replay: ['right', 1], mixer: ['bottom', 0], sources: ['hidden', 0], transition: ['hidden', 0], props: ['hidden', 0] },
  },
  essenziale: {
    label: 'Solo essenziale',
    panels: { controls: ['right', 0], replay: ['right', 1], scenes: ['hidden', 0], sources: ['hidden', 0], transition: ['hidden', 0], mixer: ['hidden', 0], props: ['hidden', 0] },
  },
};

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

/**
 * ctx: {
 *   onChange(),                      // ricalcola le dimensioni del video
 *   focus: { scenes(), activeScene(), setScene(id), isLive(), isRec(), toggleLive(), toggleRec(), replay(), highlight() }
 * }
 */
export function initLayout(ctx) {
  const main = document.querySelector('.layout');
  const docks = Object.fromEntries(DOCKS.map(d => [d, document.querySelector(`.dock[data-dock="${d}"]`)]));
  const hiddenBox = document.getElementById('dockHidden');
  const panels = new Map(); // id -> { id, title, wrap, body }

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* ignora */ }
  const conf = { ...structuredClone(PRESETS.completa.panels), ...(saved.panels || {}) };
  const collapsed = new Set(saved.collapsed || []);
  let focus = !!saved.focus;
  const widths = { left: saved.leftW || null, right: saved.rightW || null };

  const persist = () => {
    try { localStorage.setItem(KEY, JSON.stringify({ panels: conf, collapsed: [...collapsed], focus, leftW: widths.left, rightW: widths.right })); } catch { /* ignora */ }
  };

  // ------------------------------------------------------------ larghezza delle colonne

  function applyWidths() {
    if (widths.left) main.style.setProperty('--left-w', widths.left + 'px'); else main.style.removeProperty('--left-w');
    if (widths.right) main.style.setProperty('--right-w', widths.right + 'px'); else main.style.removeProperty('--right-w');
  }

  const resizers = {
    left: el('div', { class: 'dock-resizer', title: 'Trascina per allargare o stringere la colonna' }),
    right: el('div', { class: 'dock-resizer', title: 'Trascina per allargare o stringere la colonna' }),
  };
  main.append(resizers.left, resizers.right);

  function positionResizers() {
    const narrow = window.matchMedia('(max-width: 900px)').matches;
    const mr = main.getBoundingClientRect();
    for (const side of ['left', 'right']) {
      const dock = docks[side];
      const show = !narrow && !focus && main.classList.contains('has-' + side);
      resizers[side].classList.toggle('show', show);
      if (!show) continue;
      const r = dock.getBoundingClientRect();
      resizers[side].style.left = (side === 'left' ? r.right - mr.left + 5 : r.left - mr.left - 5) + 'px';
    }
  }

  for (const side of ['left', 'right']) {
    const h = resizers[side];
    h.addEventListener('pointerdown', e => {
      h.setPointerCapture(e.pointerId);
      h.classList.add('active');
      const move = ev => {
        const mr = main.getBoundingClientRect();
        const w = side === 'left' ? ev.clientX - mr.left - 10 : mr.right - ev.clientX - 10;
        widths[side] = Math.round(Math.min(480, Math.max(170, w)));
        applyWidths();
        positionResizers();
        ctx.onChange?.();
      };
      const up = () => {
        h.classList.remove('active');
        h.removeEventListener('pointermove', move);
        h.removeEventListener('pointerup', up);
        h.removeEventListener('pointercancel', up);
        persist();
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up);
      h.addEventListener('pointercancel', up);
    });
  }
  window.addEventListener('resize', () => requestAnimationFrame(positionResizers));
  new ResizeObserver(() => positionResizers()).observe(main);

  function setWidthPreset(kind) {
    const map = { stretti: [190, 220], normali: [null, null], larghi: [320, 360] };
    [widths.left, widths.right] = map[kind];
    applyWidths();
    persist();
    requestAnimationFrame(() => { positionResizers(); ctx.onChange?.(); });
  }

  // Avvolge ogni pannello con una barra: titolo e comandi di posizione.
  function wrapPanel(node) {
    const id = node.dataset.panel;
    if (!id || panels.has(id)) return;
    const title = node.dataset.title || id;
    const wrap = el('div', { class: 'dpanel', 'data-id': id });
    const head = el('div', { class: 'dpanel-head' });
    const body = el('div', { class: 'dpanel-body' });
    node.parentNode.insertBefore(wrap, node);
    body.append(node);
    wrap.append(head, body);
    panels.set(id, { id, title, wrap, head, body });
    if (!conf[id]) conf[id] = ['right', 99];
  }

  function renderHead(p) {
    const [dock] = conf[p.id];
    const btn = (label, t, fn, extra = '') => el('button', { type: 'button', class: 'dp-btn ' + extra, title: t, onclick: fn }, label);
    p.head.replaceChildren(
      el('span', { class: 'dp-title', onclick: () => toggleCollapse(p.id) }, (collapsed.has(p.id) ? '▸ ' : '▾ ') + p.title),
      el('span', { class: 'dp-actions' },
        dock !== 'left' ? btn('◀', 'Sposta a sinistra', () => move(p.id, 'left')) : null,
        dock !== 'bottom' ? btn('▼', 'Sposta sotto il video', () => move(p.id, 'bottom')) : null,
        dock !== 'right' ? btn('▶', 'Sposta a destra', () => move(p.id, 'right')) : null,
        btn(collapsed.has(p.id) ? '▢' : '–', collapsed.has(p.id) ? 'Espandi' : 'Riduci', () => toggleCollapse(p.id)),
        btn('✕', 'Nascondi (lo riattivi da 🧩 Layout)', () => move(p.id, 'hidden'), 'dp-close')));
  }

  function apply() {
    for (const d of [...DOCKS, 'hidden']) {
      const list = [...panels.values()].filter(p => conf[p.id][0] === d).sort((a, b) => conf[a.id][1] - conf[b.id][1]);
      const target = d === 'hidden' ? hiddenBox : docks[d];
      for (const p of list) {
        target.append(p.wrap);
        p.wrap.classList.toggle('collapsed', collapsed.has(p.id));
        renderHead(p);
      }
    }
    const has = d => [...panels.values()].some(p => conf[p.id][0] === d);
    main.classList.toggle('has-left', has('left'));
    main.classList.toggle('has-right', has('right'));
    main.classList.toggle('has-bottom', has('bottom'));
    document.body.classList.toggle('focus', focus);
    renderFocusBar();
    applyWidths();
    requestAnimationFrame(() => { positionResizers(); ctx.onChange?.(); });
  }

  function move(id, dock) {
    const max = Math.max(-1, ...[...panels.values()].filter(p => conf[p.id][0] === dock).map(p => conf[p.id][1]));
    conf[id] = [dock, max + 1];
    persist();
    apply();
  }

  function toggleCollapse(id) {
    if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
    persist();
    apply();
  }

  function usePreset(name) {
    const pr = PRESETS[name];
    if (!pr) return;
    for (const id of panels.keys()) conf[id] = pr.panels[id] ? [...pr.panels[id]] : ['hidden', 0];
    collapsed.clear();
    persist();
    apply();
  }

  // ------------------------------------------------------------ menu Layout

  function openMenu() {
    const dlg = el('dialog', { class: 'layout-dlg' });
    const list = el('div', { class: 'layout-list' });
    const draw = () => {
      const ordered = [...panels.values()].sort((a, b) => DOCKS.concat('hidden').indexOf(conf[a.id][0]) - DOCKS.concat('hidden').indexOf(conf[b.id][0]) || conf[a.id][1] - conf[b.id][1]);
      list.replaceChildren(...ordered.map(p => {
        const [dock] = conf[p.id];
        const siblings = ordered.filter(x => conf[x.id][0] === dock);
        const idx = siblings.indexOf(p);
        const swap = dir => {
          const other = siblings[idx + dir];
          if (!other) return;
          const a = conf[p.id][1], b = conf[other.id][1];
          conf[p.id][1] = b === a ? b + dir : b; conf[other.id][1] = a;
          persist(); apply(); draw();
        };
        return el('div', { class: 'layout-row' + (dock === 'hidden' ? ' off' : '') },
          el('span', { class: 'name' }, p.title),
          el('select', { onchange: e => { move(p.id, e.target.value); draw(); } },
            Object.entries(DOCK_NAMES).map(([k, v]) => el('option', { value: k, selected: k === dock }, v))),
          el('button', { type: 'button', class: 'small-btn', title: 'Più in alto / a sinistra', disabled: dock === 'hidden' || idx === 0, onclick: () => swap(-1) }, '▲'),
          el('button', { type: 'button', class: 'small-btn', title: 'Più in basso / a destra', disabled: dock === 'hidden' || idx === siblings.length - 1, onclick: () => swap(1) }, '▼'));
      }));
    };
    draw();
    dlg.append(el('form', { method: 'dialog', class: 'dlg' },
      el('h2', {}, '🧩 Disposizione della regia'),
      el('p', { class: 'muted small' }, 'Il video resta sempre al centro e si allarga quando nascondi i pannelli. Puoi anche usare i pulsanti ◀ ▼ ▶ – ✕ sulla barra di ogni pannello.'),
      el('div', { class: 'row' }, Object.entries(PRESETS).map(([k, v]) => el('button', { type: 'button', class: 'small-btn', onclick: () => { usePreset(k); draw(); } }, v.label))),
      el('div', { class: 'row' }, el('span', { class: 'muted small' }, 'Colonne laterali:'),
        ...[['stretti', 'Strette (video più grande)'], ['normali', 'Normali'], ['larghi', 'Larghe']].map(([k, l]) => el('button', { type: 'button', class: 'small-btn', onclick: () => setWidthPreset(k) }, l))),
      el('p', { class: 'muted small' }, 'Puoi anche trascinare il bordo di una colonna verso il video.'),
      list,
      el('div', { class: 'dlg-actions' },
        el('button', { type: 'button', class: 'small-btn', onclick: () => { dlg.close(); setFocus(true); } }, '🎬 Modalità focus'),
        el('button', { value: 'close', class: 'small-btn primary' }, 'Fatto'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  // ------------------------------------------------------------ modalità focus

  const bar = el('div', { class: 'focus-bar' });
  document.getElementById('previewArea')?.append(bar);

  function renderFocusBar() {
    if (!focus) { bar.replaceChildren(); return; }
    const f = ctx.focus;
    const live = f.isLive(), rec = f.isRec();
    bar.replaceChildren(
      el('button', { type: 'button', class: 'fb-btn' + (live ? ' live' : ''), onclick: () => { f.toggleLive(); setTimeout(renderFocusBar, 300); } }, live ? '■ Diretta' : '▶ Diretta'),
      el('button', { type: 'button', class: 'fb-btn' + (rec ? ' rec' : ''), onclick: () => { f.toggleRec(); setTimeout(renderFocusBar, 300); } }, rec ? '■ Rec' : '● Rec'),
      el('button', { type: 'button', class: 'fb-btn replay', onclick: () => f.replay() }, '⟲ Replay'),
      el('button', { type: 'button', class: 'fb-btn', onclick: () => f.highlight() }, '★'),
      el('span', { class: 'fb-sep' }),
      ...f.scenes().map((s, i) => el('button', { type: 'button', class: 'fb-btn scene' + (s.id === f.activeScene() ? ' on' : ''), onclick: () => { f.setScene(s.id); setTimeout(renderFocusBar, 100); } }, `${i + 1} ${s.name}`)),
      el('span', { class: 'fb-sep' }),
      el('button', { type: 'button', class: 'fb-btn', title: 'Esci dalla modalità focus', onclick: () => setFocus(false) }, '✕'));
  }

  function setFocus(on) {
    focus = on;
    persist();
    apply();
  }

  setInterval(() => { if (focus) renderFocusBar(); }, 1500);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && focus && !document.querySelector('dialog[open]')) setFocus(false);
    if ((e.key === 'f' || e.key === 'F') && !e.target.closest?.('input, textarea, select') && !document.querySelector('dialog[open]')) setFocus(!focus);
  });

  document.getElementById('btnLayout')?.addEventListener('click', openMenu);
  document.getElementById('btnFocus')?.addEventListener('click', () => setFocus(!focus));

  document.querySelectorAll('[data-panel]').forEach(wrapPanel);
  apply();

  return { apply, move, usePreset, setFocus, openMenu, setWidthPreset, get focus() { return focus; }, panels };
}
