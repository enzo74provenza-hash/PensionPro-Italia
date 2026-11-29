// Overlay integrati: funzionano senza PC e senza internet, disegnati direttamente
// dall'app. Si gestiscono dal pannello Proprietà o dal cellulare (telecomando).
//  - Sottopancia (nome e ruolo, con animazione d'entrata)
//  - Banner sponsor a rotazione (immagini dal dispositivo o dal sito)
//  - Scritta scorrevole
//  - Timer / countdown / orologio
//  - Immagini del sito (cartella media/ del repository, nessun relay)

const pad = n => String(n).padStart(2, '0');

function roundRect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

const easeOut = t => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

// Animazione d'entrata: se la sorgente non veniva disegnata da un po' (era nascosta
// o in un'altra scena), riparte l'animazione.
function entrance(rt, now, duration = 450) {
  if (!rt.lastDraw || now - rt.lastDraw > 250) rt.shownAt = now;
  rt.lastDraw = now;
  return easeOut((now - rt.shownAt) / duration);
}

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Le immagini del sito sono della stessa origine; le altre devono permettere CORS.
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Immagine non caricabile'));
    img.src = src;
  });
}

// ---------------------------------------------------------------- immagini del sito

// Indirizzi GitHub della cartella media, ricavati dall'indirizzo di GitHub Pages
// (utente.github.io/repository/…). Valori predefiniti se l'app è servita altrove (es. dal relay).
export function mediaLinks() {
  let owner = 'enzo74provenza-hash', repo = 'PensionPro-Italia';
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  if (m) { owner = m[1]; repo = location.pathname.split('/').filter(Boolean)[0] || repo; }
  const base = `https://github.com/${owner}/${repo}`;
  return {
    upload: `${base}/upload/main/streaming-studio/media`,
    folder: `${base}/tree/main/streaming-studio/media`,
    actions: `${base}/actions`,
  };
}

export async function listSiteImages() {
  const base = new URL('media/', location.href);
  const res = await fetch(new URL('index.json', base), { cache: 'no-store' });
  if (!res.ok) throw new Error('nessuna');
  const names = await res.json();
  return names.filter(n => /\.(png|jpe?g|gif|webp|svg)$/i.test(n)).map(n => ({ name: n, url: new URL(encodeURIComponent(n), base).toString() }));
}

// Finestra per scegliere una o più immagini caricate nella cartella media/ del sito.
export function pickSiteImages({ multiple = false } = {}) {
  return new Promise(async resolve => {
    const dlg = document.createElement('dialog');
    const form = document.createElement('form');
    form.method = 'dialog';
    form.className = 'dlg';
    const links = mediaLinks();
    form.innerHTML = '<h2>Immagini del sito</h2>'
      + `<div class="row"><a class="small-btn primary" href="${links.upload}" target="_blank" rel="noopener">📤 Carica immagini</a>`
      + `<a class="small-btn" href="${links.folder}" target="_blank" rel="noopener">📂 Apri la cartella</a>`
      + '<button type="button" class="small-btn" data-act="refresh">🔄 Aggiorna</button></div>'
      + '<div class="site-grid">Carico l\'elenco…</div>'
      + '<p class="muted small">«Carica immagini» apre GitHub già nella cartella <code>streaming-studio/media</code>: scegli le immagini e tocca <b>Commit changes</b>. Dopo circa un minuto tocca <b>🔄 Aggiorna</b> e compaiono qui.</p>'
      + '<div class="dlg-actions"><button value="cancel" class="small-btn">Annulla</button>'
      + (multiple ? '<button value="ok" class="small-btn primary">Aggiungi selezionate</button>' : '') + '</div>';
    dlg.append(form);
    document.body.append(dlg);
    dlg.showModal();
    const grid = form.querySelector('.site-grid');
    const chosen = new Set();
    form.querySelector('[data-act="refresh"]').onclick = () => load();
    const load = async () => {
    grid.textContent = 'Carico l\'elenco…';
    try {
      const list = await listSiteImages();
      if (!list.length) throw new Error('vuota');
      grid.replaceChildren(...list.map(it => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'site-img';
        b.innerHTML = `<img src="${it.url}" alt=""><span>${it.name.replace(/[<>&]/g, '')}</span>`;
        b.onclick = () => {
          if (!multiple) { chosen.clear(); chosen.add(it.url); dlg.close('ok'); return; }
          if (chosen.has(it.url)) chosen.delete(it.url); else chosen.add(it.url);
          b.classList.toggle('on', chosen.has(it.url));
        };
        return b;
      }));
    } catch {
      grid.textContent = 'Nessuna immagine caricata nel sito per ora: tocca «📤 Carica immagini».';
    }
    };
    load();
    dlg.addEventListener('close', () => {
      const ok = dlg.returnValue === 'ok';
      dlg.remove();
      resolve(ok ? [...chosen] : []);
    });
  });
}

function pickLocalFiles(accept, multiple) {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.click();
  });
}

// ---------------------------------------------------------------- registrazione tipi

/**
 * ctx: { restartItem(item), save(), shrinkImage(dataURL, maxSide), fileToDataURL(file), toast }
 */
export function registerBuiltinOverlays(TYPES, ctx) {
  // ------------------------------------------------------------ sottopancia
  TYPES.lowerThird = {
    label: 'Sottopancia', icon: '🏷', desc: 'Nome e ruolo con animazione d\'entrata',
    keepAspect: true, autoSize: true,
    available: () => true,
    defaults: () => ({ title: 'Mario Rossi', subtitle: 'Allenatore', size: 40, color: '#1f6feb', bg: '#11151f', textColor: '#ffffff', subColor: '#c9d3ff', animate: true }),
    fields: [
      { key: 'title', label: 'Nome / titolo', type: 'text' },
      { key: 'subtitle', label: 'Ruolo / sottotitolo', type: 'text' },
      { key: 'size', label: 'Dimensione', type: 'range', min: 16, max: 120, step: 1 },
      { key: 'color', label: 'Colore di accento', type: 'color' },
      { key: 'bg', label: 'Colore di sfondo', type: 'color' },
      { key: 'textColor', label: 'Colore del nome', type: 'color' },
      { key: 'subColor', label: 'Colore del ruolo', type: 'color' },
      { key: 'animate', label: 'Animazione d\'entrata', type: 'checkbox' },
    ],
    remoteFields: ['title', 'subtitle'],
    async create() { return { release() {} }; },
    draw(g, item, rt) {
      const s = item.settings;
      const now = performance.now();
      const t = s.animate ? entrance(rt, now) : 1;
      const fs = s.size, sub = Math.round(fs * 0.6), padX = fs * 0.6, accent = fs * 0.25;
      g.font = `700 ${fs}px system-ui, sans-serif`;
      const w1 = g.measureText(s.title || ' ').width;
      g.font = `500 ${sub}px system-ui, sans-serif`;
      const w2 = s.subtitle ? g.measureText(s.subtitle).width : 0;
      const W = accent + padX * 2 + Math.max(w1, w2);
      const h1 = fs * 1.45, h2 = s.subtitle ? sub * 1.6 : 0;
      item.w = W; item.h = h1 + h2;
      g.save();
      // Entrata: si apre da sinistra verso destra.
      g.beginPath();
      g.rect(item.x, item.y, W * t, item.h);
      g.clip();
      g.fillStyle = s.bg;
      g.fillRect(item.x, item.y, W, h1);
      g.fillStyle = s.color;
      g.fillRect(item.x, item.y, accent, item.h);
      if (h2) {
        g.globalAlpha *= 0.92;
        g.fillStyle = s.color;
        g.fillRect(item.x + accent, item.y + h1, W - accent, h2);
        g.globalAlpha /= 0.92;
      }
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      g.fillStyle = s.textColor;
      g.font = `700 ${fs}px system-ui, sans-serif`;
      g.fillText(s.title || '', item.x + accent + padX, item.y + h1 / 2);
      if (h2) {
        g.fillStyle = s.subColor;
        g.font = `500 ${sub}px system-ui, sans-serif`;
        g.fillText(s.subtitle, item.x + accent + padX, item.y + h1 + h2 / 2);
      }
      g.restore();
    },
  };

  // ------------------------------------------------------------ sponsor a rotazione
  TYPES.sponsors = {
    label: 'Banner sponsor', icon: '🔁', desc: 'Loghi o banner che si alternano da soli',
    keepAspect: false,
    available: () => true,
    defaults: () => ({ images: [], interval: 8, fit: 'contain', bg: '#ffffff', bgOn: false, radius: 12 }),
    fields: [
      { type: 'button', label: '📁 Aggiungi immagini dal dispositivo', action: item => addSponsors(item, 'local') },
      { type: 'button', label: '🌐 Aggiungi immagini del sito', action: item => addSponsors(item, 'site') },
      { type: 'button', label: '🗑 Togli tutte le immagini', action: item => { item.settings.images = []; ctx.restartItem(item); } },
      { key: 'interval', label: 'Secondi per immagine', type: 'number' },
      { key: 'fit', label: 'Adattamento', type: 'select', options: [['contain', 'Adatta (mantiene proporzioni)'], ['stretch', 'Estendi al riquadro']] },
      { key: 'bgOn', label: 'Sfondo dietro alle immagini', type: 'checkbox' },
      { key: 'bg', label: 'Colore di sfondo', type: 'color' },
      { key: 'radius', label: 'Angoli arrotondati', type: 'range', min: 0, max: 60, step: 1 },
    ],
    async create(item) {
      const imgs = [];
      for (const src of item.settings.images) {
        try { imgs.push(await loadImg(src)); } catch { /* immagine non disponibile */ }
      }
      if (!imgs.length) throw new Error('Aggiungi le immagini degli sponsor nelle proprietà');
      return { imgs, start: performance.now(), release() {} };
    },
    draw(g, item, rt) {
      const s = item.settings;
      const per = Math.max(2, Number(s.interval) || 8) * 1000;
      const el = performance.now() - rt.start;
      const i = Math.floor(el / per) % rt.imgs.length;
      const into = el % per;
      const fade = 600;
      const drawOne = (img, alpha) => {
        if (alpha <= 0) return;
        const prev = g.globalAlpha;
        g.globalAlpha = prev * alpha;
        const { x, y, w, h } = item;
        if (s.fit === 'stretch') g.drawImage(img, x, y, w, h);
        else {
          const k = Math.min(w / img.naturalWidth, h / img.naturalHeight);
          const dw = img.naturalWidth * k, dh = img.naturalHeight * k;
          g.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
        }
        g.globalAlpha = prev;
      };
      if (s.bgOn) { g.fillStyle = s.bg; roundRect(g, item.x, item.y, item.w, item.h, s.radius); g.fill(); }
      g.save();
      roundRect(g, item.x, item.y, item.w, item.h, s.radius);
      g.clip();
      if (rt.imgs.length > 1 && into < fade) {
        const prevImg = rt.imgs[(i - 1 + rt.imgs.length) % rt.imgs.length];
        drawOne(prevImg, 1 - into / fade);
        drawOne(rt.imgs[i], into / fade);
      } else drawOne(rt.imgs[i], 1);
      g.restore();
    },
  };

  async function addSponsors(item, from) {
    let added = [];
    if (from === 'site') added = await pickSiteImages({ multiple: true });
    else {
      const files = await pickLocalFiles('image/*', true);
      for (const f of files) added.push(await ctx.shrinkImage(await ctx.fileToDataURL(f), 900));
    }
    if (!added.length) return;
    item.settings.images = [...item.settings.images, ...added];
    ctx.restartItem(item);
    ctx.toast(`${added.length} immagini aggiunte (${item.settings.images.length} in totale)`, 'ok');
  }

  // ------------------------------------------------------------ scritta scorrevole
  TYPES.ticker = {
    label: 'Scritta scorrevole', icon: '📰', desc: 'Testo che scorre (risultati, avvisi, sponsor)',
    keepAspect: false,
    available: () => true,
    defaults: () => ({ text: 'Benvenuti alla diretta! • Seguiteci sui nostri canali', label: 'LIVE', size: 30, speed: 110, color: '#ffffff', bg: '#11151f', labelBg: '#e5484d' }),
    fields: [
      { key: 'text', label: 'Testo che scorre', type: 'textarea' },
      { key: 'label', label: 'Etichetta fissa a sinistra (vuota = nessuna)', type: 'text' },
      { key: 'size', label: 'Dimensione', type: 'range', min: 14, max: 80, step: 1 },
      { key: 'speed', label: 'Velocità', type: 'range', min: 20, max: 400, step: 5 },
      { key: 'color', label: 'Colore del testo', type: 'color' },
      { key: 'bg', label: 'Colore della fascia', type: 'color' },
      { key: 'labelBg', label: 'Colore dell\'etichetta', type: 'color' },
    ],
    remoteFields: ['text', 'label'],
    async create() { return { start: performance.now(), release() {} }; },
    draw(g, item, rt) {
      const s = item.settings;
      const fs = s.size;
      const H = Math.round(fs * 1.8);
      item.h = H;
      g.fillStyle = s.bg;
      g.fillRect(item.x, item.y, item.w, H);
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      let left = item.x;
      if (s.label) {
        g.font = `800 ${fs}px system-ui, sans-serif`;
        const lw = g.measureText(s.label).width + fs * 1.2;
        g.fillStyle = s.labelBg;
        g.fillRect(item.x, item.y, lw, H);
        g.fillStyle = '#fff';
        g.fillText(s.label, item.x + fs * 0.6, item.y + H / 2);
        left += lw;
      }
      g.save();
      g.beginPath();
      g.rect(left, item.y, item.x + item.w - left, H);
      g.clip();
      g.font = `600 ${fs}px system-ui, sans-serif`;
      g.fillStyle = s.color;
      const text = (s.text || '').replace(/\s*\n\s*/g, '   •   ') + '     •     ';
      const tw = Math.max(1, g.measureText(text).width);
      const offset = ((performance.now() - rt.start) / 1000 * s.speed) % tw;
      for (let x = left - offset + fs * 0.5; x < item.x + item.w; x += tw) g.fillText(text, x, item.y + H / 2);
      g.restore();
    },
  };

  // ------------------------------------------------------------ timer
  const timerMs = s => {
    const run = s.runningSince ? Date.now() - s.runningSince : 0;
    return (s.elapsed || 0) + run;
  };
  const fmt = ms => {
    const t = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  };
  const timerAction = (item, action) => {
    const s = item.settings;
    if (action === 'start' && !s.runningSince) s.runningSince = Date.now();
    if (action === 'pause' && s.runningSince) { s.elapsed = timerMs(s); s.runningSince = 0; }
    if (action === 'reset') { s.elapsed = 0; s.runningSince = 0; }
    ctx.save();
    ctx.refreshProps?.(item);
  };
  TYPES.timer = {
    label: 'Timer / countdown', icon: '⏱', desc: 'Conto alla rovescia, cronometro o orologio',
    keepAspect: true, autoSize: true,
    available: () => true,
    defaults: () => ({ mode: 'countdown', minutes: 5, label: 'Si comincia tra', endText: 'Si comincia!', size: 48, color: '#ffffff', bg: '#11151f', bgOn: true, elapsed: 0, runningSince: 0 }),
    fields: [
      { type: 'button', label: '▶ Avvia', action: item => timerAction(item, 'start') },
      { type: 'button', label: '⏸ Pausa', action: item => timerAction(item, 'pause') },
      { type: 'button', label: '⏮ Azzera', action: item => timerAction(item, 'reset') },
      { key: 'mode', label: 'Tipo', type: 'select', options: [['countdown', 'Conto alla rovescia'], ['stopwatch', 'Cronometro'], ['clock', 'Orologio']] },
      { key: 'minutes', label: 'Minuti del conto alla rovescia', type: 'number' },
      { key: 'label', label: 'Scritta sopra (facoltativa)', type: 'text' },
      { key: 'endText', label: 'Scritta a fine conto alla rovescia', type: 'text' },
      { key: 'size', label: 'Dimensione', type: 'range', min: 16, max: 200, step: 1 },
      { key: 'color', label: 'Colore', type: 'color' },
      { key: 'bgOn', label: 'Sfondo', type: 'checkbox' },
      { key: 'bg', label: 'Colore di sfondo', type: 'color' },
    ],
    remoteFields: ['label'],
    timerAction,
    async create() { return { release() {} }; },
    draw(g, item) {
      const s = item.settings;
      let main;
      if (s.mode === 'clock') { const d = new Date(); main = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
      else if (s.mode === 'stopwatch') main = fmt(timerMs(s));
      else {
        const left = (Number(s.minutes) || 0) * 60000 - timerMs(s);
        main = left <= 0 && (s.elapsed || s.runningSince) ? (s.endText || '00:00') : fmt(left + 999);
      }
      const fs = s.size, lab = Math.round(fs * 0.45), padd = fs * 0.4;
      g.font = `800 ${fs}px system-ui, sans-serif`;
      const mw = g.measureText(main).width;
      g.font = `600 ${lab}px system-ui, sans-serif`;
      const lw = s.label ? g.measureText(s.label).width : 0;
      const W = Math.max(mw, lw) + padd * 2;
      const H = fs * 1.25 + (s.label ? lab * 1.4 : 0) + padd;
      item.w = W; item.h = H;
      if (s.bgOn) { g.fillStyle = s.bg; roundRect(g, item.x, item.y, W, H, fs * 0.25); g.fill(); }
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = s.color;
      let y = item.y + padd / 2;
      if (s.label) {
        g.globalAlpha *= 0.85;
        g.font = `600 ${lab}px system-ui, sans-serif`;
        g.fillText(s.label, item.x + W / 2, y + lab * 0.7);
        g.globalAlpha /= 0.85;
        y += lab * 1.4;
      }
      g.font = `800 ${fs}px system-ui, sans-serif`;
      g.fillText(main, item.x + W / 2, y + fs * 0.62);
    },
  };

  // ------------------------------------------------------------ immagine del sito
  TYPES.siteImage = {
    label: 'Immagine del sito', icon: '🗂', desc: 'Grafiche caricate nella cartella media del sito (senza PC)',
    keepAspect: true,
    available: () => true,
    defaults: () => ({ url: '', fit: 'stretch' }),
    fields: [
      { type: 'button', label: '🗂 Scegli un\'altra immagine del sito', action: async item => { const [u] = await pickSiteImages(); if (u) { item.settings.url = u; ctx.restartItem(item); } } },
      { key: 'fit', label: 'Adattamento', type: 'select', options: [['stretch', 'Estendi al riquadro'], ['contain', 'Adatta (mantiene proporzioni)']] },
    ],
    async create(item) {
      if (!item.settings.url) throw new Error('Scegli un\'immagine del sito nelle proprietà');
      const img = await loadImg(item.settings.url).catch(() => { throw new Error('Immagine del sito non trovata: è stata cancellata?'); });
      return { img, release() {} };
    },
    size: rt => [rt.img.naturalWidth, rt.img.naturalHeight],
    draw(g, item, rt) {
      const { x, y, w, h } = item, img = rt.img;
      if (item.settings.fit === 'contain') {
        const k = Math.min(w / img.naturalWidth, h / img.naturalHeight);
        g.drawImage(img, x + (w - img.naturalWidth * k) / 2, y + (h - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
      } else g.drawImage(img, x, y, w, h);
    },
  };
}
