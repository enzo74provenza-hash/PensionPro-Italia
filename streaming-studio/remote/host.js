// Collegamento del cellulare (lato tablet):
//  - "Telecamera cellulare": sorgente video in arrivo da un cellulare (WebRTC)
//  - telecomando: dal cellulare si cambiano scene, si mostrano/nascondono gli
//    overlay, si modificano i testi, si lancia il replay e si aggiorna il punteggio.
//
// Il contatto tra i dispositivi avviene tramite il server pubblico gratuito di
// PeerJS; audio, video e comandi viaggiano poi direttamente tra cellulare e tablet.
// Ogni link contiene un codice segreto: chi non ce l'ha viene rifiutato.
import { loadPeer, peerOptions, qrSvg, randomId } from './libs.js';
import { registerExternalTypes } from './external.js';
import { cameraZoom } from '../js/sources.js';

const STORE_KEY = 'studioLive.remote.v1';

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

function loadIds() {
  try {
    const v = JSON.parse(localStorage.getItem(STORE_KEY));
    if (v?.id && v?.key) return v;
  } catch { /* ignora */ }
  const v = { id: `studiolive-${randomId(14)}`, key: randomId(20) };
  localStorage.setItem(STORE_KEY, JSON.stringify(v));
  return v;
}

/**
 * ctx: { TYPES, runtimes, state, audio, toast, getActiveScene, setActiveScene, sceneOf,
 *        renderSources, renderProps, getSelectedId, save, addItem, getSport, getStatus }
 */
export function initRemote(ctx) {
  registerExternalTypes(ctx.TYPES, { getSettings: () => ctx.state.settings, restartItem: ctx.restartItem });

  let ids = loadIds();
  let peer = null;
  let ready = null;
  let peerState = 'spento';
  const streams = new Map(); // slot (id sorgente) -> { stream, call, name }
  const controls = new Set();
  let stateTimer = null;

  // ------------------------------------------------------------ connessione

  function start() {
    if (ready) return ready;
    ready = (async () => {
      const Peer = await loadPeer();
      let attempts = 0;
      const open = () => new Promise((resolve, reject) => {
        peerState = 'connessione…';
        const p = new Peer(ids.id, peerOptions());
        p.on('open', () => { peerState = 'pronto'; resolve(p); });
        p.on('call', onCall);
        p.on('connection', onConnection);
        p.on('disconnected', () => { peerState = 'riconnessione…'; if (!p.destroyed) setTimeout(() => p.reconnect(), 2000); });
        p.on('error', err => {
          if (err.type === 'unavailable-id' && attempts++ < 10) {
            // L'identificativo è ancora occupato dalla sessione precedente (pagina ricaricata).
            p.destroy();
            setTimeout(() => open().then(resolve, reject), 3000);
          } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
            peerState = 'server non raggiungibile';
            if (peerState !== 'pronto') reject(new Error('Server di collegamento non raggiungibile: serve internet'));
          } else if (err.type === 'peer-unavailable') {
            /* un cellulare si è scollegato: nessun problema */
          } else {
            console.warn('[remote]', err.type, err.message);
          }
        });
      });
      peer = await open();
      stateTimer = setInterval(broadcast, 1000);
      return peer;
    })();
    ready.catch(err => { ready = null; peerState = 'errore'; ctx.toast(err.message, 'error'); });
    return ready;
  }

  function resetIds() {
    if (!confirm('Generare nuovi codici? I cellulari collegati e i QR già stampati smetteranno di funzionare.')) return;
    localStorage.removeItem(STORE_KEY);
    ids = loadIds();
    clearInterval(stateTimer);
    peer?.destroy();
    peer = null; ready = null;
    for (const c of controls) c.close();
    start();
    ctx.toast('Nuovi codici generati: riscansiona i QR sui cellulari.', 'ok');
  }

  // ------------------------------------------------------------ telecamere

  function itemById(id) {
    for (const s of ctx.state.scenes) { const it = s.items.find(i => i.id === id); if (it) return it; }
    return null;
  }

  function onCall(call) {
    const md = call.metadata || {};
    const item = itemById(md.slot);
    if (md.key !== ids.key || !item || item.type !== 'phoneCam') { call.close(); return; }
    call.answer();
    call.on('stream', stream => attach(item, stream, call, md.name));
    call.on('close', () => detach(item.id, call));
    call.on('error', () => detach(item.id, call));
  }

  function attach(item, stream, call, name) {
    const prev = streams.get(item.id);
    if (prev && prev.call !== call) prev.call.close();
    streams.set(item.id, { stream, call, name });
    const rt = ctx.runtimes.get(item.id);
    if (rt?.el) bindStream(item, rt, stream);
    ctx.toast(`📱 ${name || 'Cellulare'} collegato come «${item.name}»`, 'ok');
  }

  function bindStream(item, rt, stream) {
    rt.el.srcObject = stream;
    rt.el.play().catch(() => {});
    rt.error = undefined;
    rt.onerror?.();
    ctx.audio.remove(item.id);
    if (stream.getAudioTracks().length) {
      ctx.audio.addStream(item.id, item.name, stream, item.audio);
      ctx.audio.setActive(item.id, ctx.sceneOf(item.id)?.id === ctx.state.activeSceneId, 0);
    }
  }

  function detach(slot, call) {
    const cur = streams.get(slot);
    if (!cur || cur.call !== call) return;
    streams.delete(slot);
    const rt = ctx.runtimes.get(slot);
    if (rt?.el) {
      rt.el.srcObject = null;
      rt.error = 'Cellulare scollegato: riapri il link sul telefono';
      rt.onerror?.();
    }
    ctx.audio.remove(slot);
  }

  ctx.TYPES.phoneCam = {
    label: 'Telecamera cellulare', icon: '📱', desc: 'Un cellulare come telecamera senza fili',
    keepAspect: true,
    available: () => typeof RTCPeerConnection !== 'undefined',
    defaults: () => ({ fit: 'cover', mirror: false, dzoom: 1, panX: 0, panY: 0 }),
    fields: [
      { type: 'button', label: '📱 Collega il cellulare (QR)', action: item => showCameraQr(item) },
      { type: 'button', label: '🔍＋ Avvicina (zoom del cellulare)', action: item => sendCam(item, { t: 'zoomStep', dir: 1 }) },
      { type: 'button', label: '🔍－ Allontana', action: item => sendCam(item, { t: 'zoomStep', dir: -1 }) },
      { type: 'button', label: '↔ Grandangolo: tutto il campo', action: item => sendCam(item, { t: 'wide' }) },
      { type: 'button', label: '1× Zoom normale', action: item => sendCam(item, { t: 'reset' }) },
      { key: 'dzoom', label: 'Zoom digitale (per cellulari senza zoom)', type: 'range', min: 1, max: 4, step: 0.05 },
      { key: 'panX', label: 'Sposta inquadratura ← →', type: 'range', min: -1, max: 1, step: 0.02 },
      { key: 'panY', label: 'Sposta inquadratura ↑ ↓', type: 'range', min: -1, max: 1, step: 0.02 },
      { key: 'fit', label: 'Adattamento', type: 'select', options: [['cover', 'Riempi (ritaglia)'], ['contain', 'Adatta (bande)'], ['stretch', 'Estendi']] },
      { key: 'mirror', label: 'Specchia immagine', type: 'checkbox' },
    ],
    async create(item) {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.autoplay = true;
      v.setAttribute('playsinline', '');
      const rt = { el: v, release: () => { v.srcObject = null; ctx.audio.remove(item.id); } };
      start();
      const s = streams.get(item.id);
      if (s) setTimeout(() => bindStream(item, rt, s.stream), 0);
      else rt.error = 'In attesa del cellulare: tocca «Collega il cellulare» nelle proprietà';
      return rt;
    },
    size: rt => [rt.el.videoWidth, rt.el.videoHeight],
    draw(g, item, rt) {
      const el = rt.el, sw = el.videoWidth, sh = el.videoHeight;
      if (!sw || !sh) return;
      const { x, y, w, h } = item;
      const fit = item.settings.fit;
      let sx = 0, sy = 0, cw = sw, ch = sh, dx = x, dy = y, dw = w, dh = h;
      if (fit === 'cover') {
        if (sw / sh > w / h) { cw = sh * w / h; sx = (sw - cw) / 2; } else { ch = sw * h / w; sy = (sh - ch) / 2; }
      } else if (fit === 'contain') {
        const k = Math.min(w / sw, h / sh); dw = sw * k; dh = sh * k; dx = x + (w - dw) / 2; dy = y + (h - dh) / 2;
      }
      // Zoom digitale con spostamento dell'inquadratura.
      const dz = Math.max(1, Number(item.settings.dzoom) || 1);
      if (dz > 1) {
        const nw = cw / dz, nh = ch / dz;
        sx += (cw - nw) / 2 * (1 + (Number(item.settings.panX) || 0));
        sy += (ch - nh) / 2 * (1 + (Number(item.settings.panY) || 0));
        cw = nw; ch = nh;
      }
      if (item.settings.mirror) {
        g.save(); g.translate(dx + dw, dy); g.scale(-1, 1); g.drawImage(el, sx, sy, cw, ch, 0, 0, dw, dh); g.restore();
      } else g.drawImage(el, sx, sy, cw, ch, dx, dy, dw, dh);
    },
  };

  // ------------------------------------------------------------ telecomando

  const camCtls = new Map(); // slot -> { conn, caps } canale dati con il cellulare-telecamera

  function sendCam(item, msg) {
    const c = camCtls.get(item.id);
    if (!c?.conn.open) { ctx.toast('Il cellulare non è collegato a questa sorgente.', 'error'); return; }
    if (!c.caps?.zoom) { ctx.toast('Questo cellulare non permette lo zoom dal browser: usa lo zoom digitale qui sotto.', 'error'); return; }
    c.conn.send(msg);
  }

  function onConnection(conn) {
    if (conn.metadata?.key !== ids.key) { conn.on('open', () => conn.close()); return; }
    if (conn.metadata?.role === 'cam') {
      const slot = conn.metadata.slot;
      conn.on('open', () => camCtls.set(slot, { conn, caps: null }));
      conn.on('data', msg => {
        if (msg?.t !== 'camcaps') return;
        const c = camCtls.get(slot) || { conn };
        c.caps = msg;
        camCtls.set(slot, c);
        if (ctx.getSelectedId() === slot) ctx.renderProps();
      });
      conn.on('close', () => { if (camCtls.get(slot)?.conn === conn) camCtls.delete(slot); });
      return;
    }
    conn.on('open', () => {
      controls.add(conn);
      conn.send(snapshot());
      ctx.toast(`📱 Telecomando collegato${conn.metadata?.name ? ': ' + conn.metadata.name : ''}`, 'ok');
    });
    conn.on('data', msg => { try { command(msg); } catch (e) { console.warn(e); } broadcast(); });
    conn.on('close', () => controls.delete(conn));
    conn.on('error', () => controls.delete(conn));
  }

  function snapshot() {
    const scene = ctx.getActiveScene();
    const sport = ctx.getSport();
    const v = sport?.store;
    return {
      t: 'state',
      scenes: ctx.state.scenes.map(s => ({ id: s.id, name: s.name })),
      active: ctx.state.activeSceneId,
      items: [...scene.items].reverse().map(i => {
        const t = ctx.TYPES[i.type];
        const fields = {};
        for (const k of t?.remoteFields || []) fields[k] = i.settings[k] ?? '';
        return {
          id: i.id, name: i.name, icon: t?.icon || '•', type: i.type, visible: i.visible,
          text: i.type === 'text' ? i.settings.text : undefined,
          fields: t?.remoteFields ? fields : undefined,
          timer: i.type === 'timer' ? { running: !!i.settings.runningSince } : undefined,
          zoom: i.type === 'camera' || i.type === 'phoneCam' ? true : undefined,
        };
      }),
      replay: { active: !!sport?.player.active, buffer: !!sport?.buffer.active },
      status: ctx.getStatus(),
      volley: v ? {
        home: { name: v.match.home.name, short: v.match.home.short, color: v.match.home.color },
        away: { name: v.match.away.name, short: v.match.away.short, color: v.match.away.color },
        score: v.d.score, won: v.d.won, serving: v.d.serving, set: v.d.current + 1, over: v.d.over,
      } : null,
    };
  }

  let lastSent = '';
  function broadcast(force = false) {
    if (!controls.size) return;
    const snap = snapshot();
    const json = JSON.stringify(snap);
    if (!force && json === lastSent) return;
    lastSent = json;
    for (const c of controls) if (c.open) c.send(snap);
  }

  function command(msg) {
    if (!msg || typeof msg !== 'object') return;
    const sport = ctx.getSport();
    const scene = ctx.getActiveScene();
    const item = msg.id ? scene.items.find(i => i.id === msg.id) : null;
    switch (msg.t) {
      case 'scene': if (ctx.state.scenes.some(s => s.id === msg.id)) ctx.setActiveScene(msg.id); break;
      case 'visible': if (item) { item.visible = !!msg.v; ctx.renderSources(); ctx.save(); } break;
      case 'text':
        if (item && item.type === 'text' && typeof msg.text === 'string') {
          item.settings.text = msg.text.slice(0, 500);
          ctx.save();
          if (ctx.getSelectedId() === item.id) ctx.renderProps();
        }
        break;
      case 'fields': {
        const allowed = item ? ctx.TYPES[item.type]?.remoteFields || [] : [];
        if (item && msg.values && typeof msg.values === 'object') {
          for (const k of allowed) if (typeof msg.values[k] === 'string') item.settings[k] = msg.values[k].slice(0, 500);
          ctx.save();
          if (ctx.getSelectedId() === item.id) ctx.renderProps();
        }
        break;
      }
      case 'timer':
        if (item?.type === 'timer' && ['start', 'pause', 'reset'].includes(msg.action)) ctx.TYPES.timer.timerAction(item, msg.action);
        break;
      case 'camzoom': {
        const act = ['in', 'out', 'wide', 'reset'].includes(msg.action) ? msg.action : null;
        if (!item || !act) break;
        if (item.type === 'camera') cameraZoom(item, act).then(() => ctx.save());
        if (item.type === 'phoneCam') {
          const c = camCtls.get(item.id);
          if (c?.conn.open && c.caps?.zoom) c.conn.send(act === 'in' || act === 'out' ? { t: 'zoomStep', dir: act === 'in' ? 1 : -1 } : { t: act });
        }
        break;
      }
      case 'dzoom':
        if (item && (item.type === 'camera' || item.type === 'phoneCam')) {
          const s = item.settings;
          if (msg.action === 'in') s.dzoom = Math.min(4, (Number(s.dzoom) || 1) * 1.25);
          if (msg.action === 'out') s.dzoom = Math.max(1, (Number(s.dzoom) || 1) * 0.8);
          if (msg.action === 'reset') { s.dzoom = 1; s.panX = 0; s.panY = 0; }
          if (['left', 'right'].includes(msg.action)) s.panX = Math.max(-1, Math.min(1, (Number(s.panX) || 0) + (msg.action === 'right' ? 0.2 : -0.2)));
          if (['up', 'down'].includes(msg.action)) s.panY = Math.max(-1, Math.min(1, (Number(s.panY) || 0) + (msg.action === 'down' ? 0.2 : -0.2)));
          ctx.save();
          if (ctx.getSelectedId() === item.id) ctx.renderProps();
        }
        break;
      case 'replay': sport?.replayButton(); break;
      case 'stopReplay': sport?.stopReplay(); break;
      case 'highlight': sport?.addHighlight('Azione segnata dal telecomando'); break;
      case 'point': if (msg.team === 'home' || msg.team === 'away') sport?.panel.manualPoint(msg.team); break;
      case 'undo': sport?.panel.undo(); break;
      case 'timeout': if (msg.team === 'home' || msg.team === 'away') sport?.panel.timeout(msg.team); break;
      default: break;
    }
  }

  // ------------------------------------------------------------ QR e pannello

  function phoneLink(params) {
    const u = new URL('remote/phone.html', location.href);
    u.search = '';
    const p = new URLSearchParams({ h: ids.id, k: ids.key, ...params });
    const custom = localStorage.getItem('studioLive.peerServer');
    if (custom) p.set('ps', btoa(custom));
    u.hash = p.toString();
    return u.toString();
  }

  async function qrDialog(title, link, lines) {
    const dlg = el('dialog', { class: 'remote-dlg' });
    const qrBox = el('div', { class: 'qr' }, 'Creo il codice QR…');
    const status = el('div', { class: 'muted small' });
    dlg.append(el('form', { method: 'dialog', class: 'dlg' },
      el('h2', {}, title),
      qrBox,
      el('ol', { class: 'small' }, lines.map(l => el('li', {}, l))),
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'small-btn', onclick: async () => { try { await navigator.clipboard.writeText(link); status.textContent = 'Link copiato.'; } catch { status.textContent = link; } } }, '📋 Copia link'),
        navigator.share ? el('button', { type: 'button', class: 'small-btn', onclick: () => navigator.share({ title: 'Studio Live', url: link }).catch(() => {}) }, '📤 Invia link') : null),
      status,
      el('div', { class: 'dlg-actions' }, el('button', { value: 'close', class: 'small-btn primary' }, 'Chiudi'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    try { qrBox.innerHTML = await qrSvg(link, 260); } catch (e) { qrBox.textContent = e.message + ' — usa «Copia link».'; }
    start().then(() => { status.textContent = 'Il tablet è pronto: inquadra il QR con il cellulare.'; }).catch(() => {});
  }

  function showCameraQr(item) {
    qrDialog(`Collega un cellulare a «${item.name}»`, phoneLink({ mode: 'cam', slot: item.id, n: item.name }), [
      'Inquadra il QR con la fotocamera del cellulare e apri il link.',
      'Sul cellulare tocca «Avvia telecamera» e consenti l\'accesso a fotocamera (e microfono, se vuoi l\'audio).',
      'Tieni il cellulare acceso e con la pagina aperta: il video arriva qui come sorgente.',
    ]);
  }

  function showRemoteDialog() {
    const cams = ctx.state.scenes.flatMap(s => s.items.filter(i => i.type === 'phoneCam').map(i => ({ i, s })));
    const dlg = el('dialog', { class: 'remote-dlg' });
    const body = el('form', { method: 'dialog', class: 'dlg' },
      el('h2', {}, '📱 Cellulare'),
      el('p', { class: 'muted small' }, `Stato del collegamento: ${peerState}. Telecomandi collegati: ${controls.size}. Telecamere collegate: ${streams.size}.`),
      el('div', { class: 'type-grid' },
        el('button', { type: 'button', onclick: () => { dlg.close(); qrDialog('Cellulare come telecomando', phoneLink({ mode: 'ctl' }), [
          'Inquadra il QR con il cellulare e apri il link.',
          'Dal cellulare puoi cambiare scena, mostrare o nascondere gli overlay, modificare i testi, lanciare il replay e aggiornare il punteggio.',
        ]); } }, el('span', { class: 'big' }, '🎛'), 'Telecomando', el('small', {}, 'Regia, overlay, replay e punteggio dal cellulare')),
        el('button', { type: 'button', onclick: () => { dlg.close(); const it = ctx.addItem('phoneCam'); if (it) showCameraQr(it); } }, el('span', { class: 'big' }, '📷'), 'Nuova telecamera', el('small', {}, 'Aggiunge una sorgente «Telecamera cellulare» alla scena attiva'))),
      cams.length ? el('div', {}, el('div', { class: 'muted small' }, 'Telecamere cellulare già presenti:'),
        el('ul', { class: 'list' }, cams.map(({ i, s }) => el('li', { onclick: () => { dlg.close(); showCameraQr(i); } },
          el('span', { class: 'ico' }, '📱'), el('span', { class: 'name' }, `${i.name} · scena «${s.name}»`), el('span', { class: 'muted small' }, streams.has(i.id) ? 'collegata' : 'QR'))))) : null,
      el('div', { class: 'dlg-actions' },
        el('button', { type: 'button', class: 'small-btn danger', onclick: () => { dlg.close(); resetIds(); } }, 'Rigenera codici'),
        el('button', { value: 'close', class: 'small-btn primary' }, 'Chiudi')));
    dlg.append(body);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    start().catch(() => {});
  }

  const btn = el('button', { class: 'icon-btn wide', title: 'Collega un cellulare', onclick: showRemoteDialog }, '📱');
  document.querySelector('.top-actions')?.prepend(btn);

  // Se ci sono già telecamere cellulare nelle scene, il tablet si rende subito raggiungibile.
  if (ctx.state.scenes.some(s => s.items.some(i => i.type === 'phoneCam'))) start().catch(() => {});

  return { start, broadcast, snapshot, command, streams, controls, get ids() { return ids; }, phoneLink };
}
