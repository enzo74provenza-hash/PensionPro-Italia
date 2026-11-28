// Modulo "Sport" di Studio Live: replay istantaneo, highlights, scouting pallavolo
// e tabellone in sovrimpressione. Tutto il codice sportivo vive in questa cartella;
// l'app principale chiama solo initSport().
import { ReplayBuffer, ClipPlayer, drawContain, renderClips } from './replay.js';
import { VolleyStore, VolleyPanel } from './volley-ui.js';
import { fmtTime } from './volley-model.js';
import { drawLogo, drawScoreBar, drawResultCard, drawLineupCard, getLogo } from './graphics.js';
import { saveHighlight } from './archive.js';
import { openArchive } from './archive-ui.js';

const PREFS_KEY = 'studioLive.sport.v1';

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

function loadPrefs() {
  const def = { bufferOn: false, autoBuffer: true, replaySeconds: 10, slowmo: false, pipLive: true, preRoll: 10, postRoll: 3 };
  try { const p = { ...def, ...JSON.parse(localStorage.getItem(PREFS_KEY)) }; p.replaySeconds = 10; return p; } catch { return def; }
}

/**
 * ctx: {
 *   TYPES, compositor, programCanvas, getOutStream, audio, toast, saveBlob,
 *   getSettings, getTimes: () => ({ liveSince, recSince })
 * }
 */
export function initSport(ctx) {
  const prefs = loadPrefs();
  const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignora */ } };
  const buffer = new ReplayBuffer({ segmentSeconds: 40 });
  const player = new ClipPlayer({ muted: true });
  const highlights = [];
  const matchStart = Date.now();
  let replayFade = { start: 0, ending: 0 };

  // Minutaggio: tempo della registrazione, altrimenti della diretta, altrimenti dall'avvio.
  const videoTime = () => {
    const { liveSince, recSince } = ctx.getTimes();
    if (recSince) return { sec: (Date.now() - recSince) / 1000, src: 'registrazione' };
    if (liveSince) return { sec: (Date.now() - liveSince) / 1000, src: 'diretta' };
    return { sec: (Date.now() - matchStart) / 1000, src: 'sessione' };
  };

  // ------------------------------------------------------------ buffer replay

  function startBuffer() {
    if (buffer.active) return;
    try {
      const s = ctx.getSettings();
      // Il buffer registra il feed pulito: i replay non finiscono dentro altri replay.
      buffer.start(ctx.getCleanStream(), { videoBitrate: Number(s.videoBitrate), audioBitrate: Number(s.audioBitrate) });
      prefs.bufferOn = true; savePrefs();
    } catch (err) {
      ctx.toast('Impossibile avviare il buffer replay: ' + err.message, 'error');
    }
    renderCard();
  }

  function stopBuffer() {
    buffer.stop();
    prefs.bufferOn = false; savePrefs();
    renderCard();
  }

  async function playReplay(seconds = prefs.replaySeconds, parts = null) {
    if (!parts) {
      if (!buffer.active) { ctx.toast('Attiva prima il buffer replay (pannello «Replay e highlights»).', 'error'); return; }
      if (buffer.available < 1.5) { ctx.toast('Buffer ancora vuoto: attendi qualche secondo.'); return; }
      parts = await buffer.clipFresh(seconds);
    }
    replayFade = { start: performance.now(), ending: 0 };
    player.play(parts, { rate: prefs.slowmo ? 0.5 : 1 });
    renderCard();
  }

  // Pulsante REPLAY: 10 secondi dell'azione. Se il buffer è spento lo accende.
  function replayButton() {
    if (!buffer.active) {
      startBuffer();
      ctx.toast('Buffer replay attivato: premi di nuovo REPLAY tra qualche secondo.');
      return;
    }
    const avail = buffer.available;
    if (avail < 3) { ctx.toast('Buffer ancora vuoto: attendi qualche secondo.'); return; }
    if (avail < 10) ctx.toast(`Buffer avviato da poco: replay di ${Math.floor(avail)} s (dai prossimi secondi sarà sempre di 10 s).`);
    playReplay(10);
  }

  function stopReplay() {
    if (!player.active) return;
    replayFade.ending = performance.now();
    setTimeout(() => { player.stop(); renderCard(); }, 300);
  }
  player.onended = () => { replayFade.ending = 0; renderCard(); };

  // Sovrimpressione del replay sul programma.
  let lastReplayFrame = null; // ultimo fotogramma del replay, per i passaggi tra un segmento e l'altro
  ctx.compositor.overlays.push((g, now, clean) => {
    if (!player.active) { lastReplayFrame = null; return; }
    const W = g.canvas.width, H = g.canvas.height;
    let a = Math.min(1, (now - replayFade.start) / 300);
    if (replayFade.ending) a = Math.max(0, 1 - (now - replayFade.ending) / 300);
    g.globalAlpha = a;
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    const el = player.el;
    if (el.videoWidth && el.readyState >= 2) {
      drawContain(g, el, W, H);
      // Copia dell'ultimo fotogramma: se il video si ferma un istante (cambio segmento,
      // ricerca) si continua a mostrare quello invece di far lampeggiare la diretta.
      if (!lastReplayFrame) { lastReplayFrame = document.createElement('canvas'); }
      if (lastReplayFrame.width !== W) { lastReplayFrame.width = W; lastReplayFrame.height = H; }
      lastReplayFrame.getContext('2d').drawImage(g.canvas, 0, 0);
    } else if (lastReplayFrame) {
      g.drawImage(lastReplayFrame, 0, 0);
    }
    // Etichetta "REPLAY"
    const s = H / 720;
    g.fillStyle = 'rgba(229,72,77,.92)';
    const label = player.rate < 1 ? 'REPLAY · SLOW MOTION' : 'REPLAY';
    g.font = `800 ${Math.round(30 * s)}px system-ui, sans-serif`;
    const w = g.measureText(label).width + 36 * s;
    // in alto a destra, per non coprire il tabellone (di solito in alto a sinistra)
    const x0 = W - 28 * s - w;
    g.fillRect(x0, 28 * s, w, 52 * s);
    g.fillStyle = '#fff';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(label, x0 + 18 * s, 55 * s);

    // Riquadro LIVE: chi guarda la diretta non perde il gioco durante il replay.
    if (prefs.pipLive && clean) {
      const pw = Math.round(W * 0.28), ph = Math.round(pw * H / W);
      const px = W - pw - 28 * s, py = H - ph - 28 * s;
      g.fillStyle = '#fff';
      g.fillRect(px - 3 * s, py - 3 * s, pw + 6 * s, ph + 6 * s);
      g.drawImage(clean, px, py, pw, ph);
      g.fillStyle = 'rgba(229,72,77,.95)';
      g.font = `800 ${Math.round(20 * s)}px system-ui, sans-serif`;
      const lw = g.measureText('● LIVE').width + 20 * s;
      g.fillRect(px + 8 * s, py + 8 * s, lw, 32 * s);
      g.fillStyle = '#fff';
      g.fillText('● LIVE', px + 18 * s, py + 25 * s);
    }
    g.globalAlpha = 1;
  });

  // Il buffer parte da solo quando inizia la diretta o la registrazione.
  setInterval(() => {
    const { liveSince, recSince } = ctx.getTimes();
    if (prefs.autoBuffer && (liveSince || recSince) && !buffer.active) {
      startBuffer();
      ctx.toast('Buffer replay attivato: il replay sarà disponibile tra pochi secondi.');
    }
  }, 2000);

  // ------------------------------------------------------------ highlights

  function addHighlight(label, { auto = false, vt = null } = {}) {
    if (!buffer.active) {
      if (!auto) ctx.toast('Attiva il buffer replay per salvare gli highlights.', 'error');
      return;
    }
    const time = vt ?? videoTime().sec;
    // Si attende il "dopo azione" e poi si salvano i secondi precedenti + successivi.
    const total = prefs.preRoll + prefs.postRoll;
    const h = { id: Math.random().toString(36).slice(2, 9), label, vt: time, auto, parts: null, created: Date.now(), pending: true, seconds: total };
    highlights.unshift(h);
    renderCard();
    setTimeout(async () => {
      h.parts = await buffer.clipFresh(total);
      h.pending = false;
      renderCard();
      // Salvataggio permanente nell'archivio (resta anche chiudendo l'app).
      try {
        const m = store.match;
        await saveHighlight(h, h.parts[0], { id: m.id, title: m.title || `${m.home.name} – ${m.away.name}`, date: m.created });
        h.saved = true;
      } catch (err) {
        h.saveError = true;
        ctx.toast('Highlight non salvato nell\'archivio: ' + (err?.message || err), 'error');
      }
      renderCard();
    }, prefs.postRoll * 1000);
    if (!auto) ctx.toast(`★ Highlight: ${label}`, 'ok');
  }

  async function exportClips(list, name) {
    const ready = list.filter(h => h.parts?.length);
    if (!ready.length) return;
    const s = ctx.getSettings();
    const [W, H] = s.resolution.split('x').map(Number);
    ctx.toast(`Creo il video (${ready.length > 1 ? 'montaggio di ' + ready.length + ' azioni' : 'circa ' + ready[0].seconds + ' s'}): attendi…`);
    try {
      ctx.audio.ensure();
      const blob = await renderClips(ready.map(h => ({ parts: h.parts, title: ready.length > 1 ? { main: h.label, sub: `minuto ${fmtTime(h.vt)}` } : null })), {
        width: W, height: H, fps: Number(s.fps) || 30, videoBitrate: Math.max(3000, Number(s.videoBitrate)), audioCtx: ctx.audio.ctx,
        onProgress: (i, n) => { status.textContent = i < n ? `Esportazione ${i + 1}/${n}…` : ''; },
      });
      ctx.saveBlob(blob, `${name}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, true);
    } catch (err) {
      ctx.toast('Esportazione non riuscita: ' + err.message, 'error');
    }
  }

  // ------------------------------------------------------------ pannello in regia

  const status = el('div', { class: 'muted small' });
  const card = el('section', { class: 'card sport-card', 'data-panel': 'replay', 'data-title': 'Replay e highlights' });
  document.querySelector('.panel.right')?.insertBefore(card, document.querySelector('.panel.right .card.grow'));

  function renderCard() {
    const hl = highlights.map(h => el('li', {},
      el('span', { class: 'ico' }, h.auto ? '⚡' : '★'),
      el('span', { class: 'name' }, h.label, el('div', { class: 'muted small' }, `min ${fmtTime(h.vt)}${h.pending ? ' · in salvataggio…' : h.saved ? ' · 📁 archiviato' : h.saveError ? ' · ⚠ non archiviato' : ''}`)),
      el('button', { title: 'Manda in onda', disabled: !h.parts, onclick: () => playReplay(0, h.parts) }, '▶'),
      el('button', { title: 'Scarica', disabled: !h.parts, onclick: () => exportClips([h], `highlight-${fmtTime(h.vt).replace(/:/g, '-')}`) }, '⬇'),
      el('button', { title: 'Elimina', onclick: () => { highlights.splice(highlights.indexOf(h), 1); renderCard(); } }, '✕')));
    card.replaceChildren(...[
      el('div', { class: 'card-head' }, el('h2', {}, 'Replay e highlights'),
        el('button', { class: 'small-btn', title: 'Highlight salvati di tutte le partite', onclick: () => openArchive({
          toast: ctx.toast,
          saveBlob: ctx.saveBlob,
          playOnAir: parts => playReplay(0, parts),
          render: (clips, onStatus) => {
            const s = ctx.getSettings();
            const [W, H] = s.resolution.split('x').map(Number);
            ctx.audio.ensure();
            return renderClips(clips, { width: W, height: H, fps: Number(s.fps) || 30, videoBitrate: Math.max(3000, Number(s.videoBitrate)), audioCtx: ctx.audio.ctx,
              onProgress: (i, n) => onStatus(i < n ? `Elaborazione ${i + 1} di ${n}…` : '') });
          },
        }) }, '📁 Archivio'),
        el('button', { class: 'small-btn' + (buffer.active ? ' on' : ''), onclick: () => (buffer.active ? stopBuffer() : startBuffer()) }, buffer.active ? '● Buffer attivo' : 'Attiva buffer')),
      player.active
        ? el('button', { class: 'big-btn replay-btn active', onclick: stopReplay }, '■ Torna al live')
        : el('button', { class: 'big-btn replay-btn', onclick: replayButton }, '⟲ REPLAY 10s'),
      el('div', { class: 'row' },
        el('button', { class: 'small-btn' + (prefs.slowmo ? ' on' : ''), onclick: () => { prefs.slowmo = !prefs.slowmo; player.setRate(prefs.slowmo ? 0.5 : 1); savePrefs(); renderCard(); } }, '🐢 Slow-mo'),
        el('button', { class: 'small-btn' + (prefs.pipLive ? ' on' : ''), title: 'Durante il replay mostra il live in un riquadro', onclick: () => { prefs.pipLive = !prefs.pipLive; savePrefs(); renderCard(); } }, '▣ Live nel riquadro'),
        el('button', { class: 'small-btn', disabled: !buffer.active, onclick: () => addHighlight(`Azione al minuto ${fmtTime(videoTime().sec)}`) }, '★ Highlight')),
      el('div', { class: 'muted small' }, 'Il replay va solo in diretta: la registrazione della partita continua senza interruzioni (feed pulito).'),
      highlights.length ? el('ul', { class: 'list hl-list' }, hl) : el('div', { class: 'muted small' }, buffer.active ? `Tasti: R replay · H highlight. Ogni highlight salva ${prefs.preRoll}s prima e ${prefs.postRoll}s dopo.` : 'Il buffer registra di continuo gli ultimi secondi dell\'uscita per i replay (usa un po\' di batteria).'),
      highlights.some(h => h.parts) ? el('button', { class: 'small-btn', onclick: () => exportClips([...highlights].reverse(), `montaggio-highlights-${new Date().toISOString().slice(0, 10)}`) }, `🎬 Scarica montaggio (${highlights.filter(h => h.parts).length})`) : null,
      status,
    ].flat().filter(Boolean));
  }

  // ------------------------------------------------------------ pallavolo

  const store = new VolleyStore();
  const panel = new VolleyPanel(store, {
    toast: ctx.toast,
    saveBlob: ctx.saveBlob,
    videoTime,
    programCanvas: ctx.programCanvas,
    highlight: (label, opts) => addHighlight(label, opts),
    replay: () => replayButton(),
  });

  const btn = el('button', { class: 'icon-btn wide', title: 'Scouting pallavolo', onclick: () => panel.show() }, '🏐 Scout');
  document.querySelector('.top-actions')?.prepend(btn);

  // Tabellone come sorgente posizionabile nelle scene.
  ctx.TYPES.volleyScore = {
    label: 'Tabellone pallavolo', icon: '🏐', desc: 'Punteggio e set dallo scouting',
    keepAspect: true, autoSize: true,
    available: () => true,
    defaults: () => ({ size: 40, style: 'compact', showSets: true, showLogos: true, bg: '#0d1117', opacity: 0.92 }),
    fields: [
      { key: 'style', label: 'Stile', type: 'select', options: [['compact', 'Compatto (due righe)'], ['bar', 'Barra larga (in basso)']] },
      { key: 'size', label: 'Dimensione', type: 'range', min: 16, max: 120, step: 1 },
      { key: 'showLogos', label: 'Mostra i loghi delle squadre', type: 'checkbox' },
      { key: 'showSets', label: 'Mostra parziali dei set', type: 'checkbox' },
      { key: 'bg', label: 'Colore di sfondo', type: 'color' },
    ],
    async create() { return { release() {} }; },
    draw(g, item) {
      const m = store.match, d = store.d, s = item.settings;
      const fs = s.size;
      if (s.style === 'bar') {
        const W = fs * 24;
        const prev = g.globalAlpha;
        g.globalAlpha = prev * (s.opacity ?? 0.92);
        const h = drawScoreBar(g, item.x, item.y, W, m, d, { size: fs, showSets: s.showSets, showLogos: s.showLogos !== false, bg: s.bg });
        g.globalAlpha = prev;
        item.w = W; item.h = h;
        return;
      }
      const logoW = s.showLogos !== false && (m.home.logo || m.away.logo) ? fs * 1.3 : 0;
      const rowH = fs * 1.5, pad = fs * 0.4;
      g.font = `700 ${fs}px system-ui, sans-serif`;
      const nameW = Math.max(g.measureText(m.home.name).width, g.measureText(m.away.name).width);
      const setsW = s.showSets ? d.sets.length * fs * 1.4 : 0;
      const W = pad * 3 + fs * 0.5 + logoW + nameW + fs * 0.9 + fs * 1.2 + setsW + fs * 2.2 + pad;
      const Hh = rowH * 2 + pad * 2;
      item.w = W; item.h = Hh;
      g.fillStyle = s.bg;
      g.globalAlpha *= s.opacity ?? 0.92;
      g.fillRect(item.x, item.y, W, Hh);
      g.globalAlpha /= s.opacity ?? 0.92;
      g.textBaseline = 'middle';
      ['home', 'away'].forEach((t, i) => {
        const y = item.y + pad + rowH * i;
        const cy = y + rowH / 2;
        let x = item.x + pad;
        g.fillStyle = m[t].color;
        g.fillRect(x, y + rowH * 0.15, fs * 0.35, rowH * 0.7);
        x += fs * 0.35 + pad;
        if (logoW) { drawLogo(g, m[t], x + logoW / 2 - fs * 0.1, cy, fs * 1.1); x += logoW; }
        g.fillStyle = '#fff';
        g.textAlign = 'left';
        g.font = `700 ${fs}px system-ui, sans-serif`;
        g.fillText(m[t].name, x, cy);
        x += nameW + pad;
        // battuta
        if (d.serving === t && !d.over) {
          g.fillStyle = '#f5c518';
          g.beginPath(); g.arc(x + fs * 0.3, cy, fs * 0.22, 0, Math.PI * 2); g.fill();
        }
        x += fs * 0.9;
        g.fillStyle = '#9fb4ff';
        g.textAlign = 'center';
        g.fillText(String(d.won[t]), x + fs * 0.6, cy);
        x += fs * 1.2;
        if (s.showSets) {
          g.font = `400 ${fs * 0.75}px system-ui, sans-serif`;
          g.fillStyle = '#aab3c5';
          d.sets.forEach((st, k) => g.fillText(String(st[t]), x + fs * 0.7 + k * fs * 1.4, cy));
          x += setsW;
        }
        g.font = `800 ${fs * 1.1}px system-ui, sans-serif`;
        g.fillStyle = '#fff';
        g.fillText(String(d.score[t]), x + fs * 1.1, cy);
      });
    },
  };

  // Formazione e risultato finale (grafiche a tutto schermo o in un riquadro).
  ctx.TYPES.volleyLineup = {
    label: 'Formazione pallavolo', icon: '📋', desc: 'Sei titolari in campo, libero, allenatore e logo',
    keepAspect: true,
    available: () => true,
    defaults: () => ({ team: 'home', title: 'FORMAZIONE', background: true }),
    fields: [
      { key: 'team', label: 'Squadra', type: 'select', options: [['home', 'Squadra di casa'], ['away', 'Squadra ospite']] },
      { key: 'title', label: 'Titolo', type: 'text' },
      { key: 'background', label: 'Sfondo', type: 'checkbox' },
      { type: 'button', label: '✏️ Modifica formazione e logo (Scout → Squadre)', action: () => { panel.tab = 'teams'; panel.show(); } },
    ],
    remoteFields: ['title'],
    async create() { return { release() {} }; },
    draw(g, item) {
      drawLineupCard(g, item.x, item.y, item.w, item.h, store.match, item.settings.team, { title: item.settings.title, background: item.settings.background });
    },
  };

  ctx.TYPES.volleyResult = {
    label: 'Risultato pallavolo', icon: '🏆', desc: 'Loghi, set vinti e parziali (fine set o finale)',
    keepAspect: true,
    available: () => true,
    defaults: () => ({ title: '', subtitle: '', background: true }),
    fields: [
      { key: 'title', label: 'Titolo (vuoto = automatico: «Fine set», «Risultato finale»)', type: 'text' },
      { key: 'subtitle', label: 'Sottotitolo (es. campionato, giornata)', type: 'text' },
      { key: 'background', label: 'Sfondo', type: 'checkbox' },
      { type: 'button', label: '🖼 Scarica immagine del risultato', action: () => panel.downloadResultImage() },
    ],
    remoteFields: ['title', 'subtitle'],
    async create() { return { release() {} }; },
    draw(g, item) {
      drawResultCard(g, item.x, item.y, item.w, item.h, store.match, store.d, item.settings);
    },
  };

  // Precarica i loghi, così compaiono al primo fotogramma.
  getLogo(store.match.home.logo); getLogo(store.match.away.logo);

  // Scorciatoie da tastiera.
  document.addEventListener('keydown', e => {
    if (e.target.closest?.('input, textarea, select') || document.querySelector('dialog[open]')) return;
    if (e.key === 'r' || e.key === 'R') { player.active ? stopReplay() : replayButton(); }
    if (e.key === 'h' || e.key === 'H') addHighlight(`Azione al minuto ${fmtTime(videoTime().sec)}`);
  });

  renderCard();
  if (prefs.bufferOn) setTimeout(startBuffer, 1500);

  return { buffer, player, highlights, store, panel, playReplay, replayButton, stopReplay, addHighlight, videoTime, exportClips };
}
