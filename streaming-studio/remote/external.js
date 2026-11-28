// Overlay da sorgente esterna:
//  - "Immagine da link": PNG/JPG/GIF da un indirizzo web, aggiornata ogni N secondi.
//  - "Pagina web": pagina di overlay (Singular, Uno, StreamElements…) renderizzata
//    dal relay sul PC con sfondo trasparente e inviata al tablet come immagini.
//
// Le immagini vengono SEMPRE caricate in modalità CORS: un'immagine non autorizzata
// "sporcherebbe" il canvas e bloccherebbe diretta e registrazione. Se un sito non
// autorizza l'uso, l'immagine passa dal relay (che la scarica e la riserve).

function relayBases(settings) {
  if (!settings.relayUrl) return null;
  try {
    const u = new URL(settings.relayUrl);
    const ws = new URL(u);
    u.protocol = u.protocol === 'ws:' ? 'http:' : 'https:';
    u.pathname = u.pathname.replace(/\/relay\/?$/, '') || '/';
    u.search = ''; u.hash = '';
    ws.pathname = ws.pathname.replace(/\/relay\/?$/, '') || '/';
    ws.search = ''; ws.hash = '';
    return { http: u.toString().replace(/\/$/, ''), ws: ws.toString().replace(/\/$/, '') };
  } catch { return null; }
}

function loadCorsImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('load'));
    img.src = src;
  });
}

function drawFit(ctx, src, sw, sh, item, fit) {
  if (!sw || !sh) return;
  const { x, y, w, h } = item;
  if (fit === 'contain') {
    const k = Math.min(w / sw, h / sh);
    ctx.drawImage(src, x + (w - sw * k) / 2, y + (h - sh * k) / 2, sw * k, sh * k);
  } else {
    ctx.drawImage(src, x, y, w, h);
  }
}

import { diagnoseRelay } from './relaycheck.js';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)(\?|#|$)/i;
export const looksLikeImage = url => IMAGE_EXT.test(url || '');

// Spiega perché un'immagine non si carica (le risposte del relay sono leggibili).
async function explainFailure(s, getSettings) {
  const pageHint = looksLikeImage(s.url) ? '' : ' Se è l\'indirizzo di una pagina di overlay, usa il pulsante «trasformala in Pagina web» qui sotto.';
  if (!s.proxy) return 'Il sito non permette di usare l\'immagine direttamente: attiva «Passa dal relay».' + pageHint;
  const settings = explainFailure.getSettings();
  const r = relayBases(settings);
  if (!r) return 'Configura prima il relay (Impostazioni → Diretta).';
  try {
    const res = await fetch(`${r.http}/fetch?url=${encodeURIComponent(s.url)}${settings.relayToken ? `&token=${encodeURIComponent(settings.relayToken)}` : ''}`, { cache: 'no-store' });
    if (res.ok) return 'L\'immagine scaricata dal relay non è valida.' + pageHint;
    const text = (await res.text()).slice(0, 120);
    if (res.status === 415) return 'Questo indirizzo è una pagina web, non un\'immagine: usa il pulsante «trasformala in Pagina web» qui sotto.';
    if (res.status === 401) return 'Token del relay non corretto: riscansiona il QR del relay.';
    if (res.status === 502) return `Il relay non riesce a raggiungere il sito (${text}). Controlla l'indirizzo.`;
    return `Il relay ha risposto con errore ${res.status}: ${text}`;
  } catch {
    const d = await diagnoseRelay(settings, 'stream');
    return d.ok ? 'Il relay non ha risposto alla richiesta dell\'immagine: riprova.' : d.message;
  }
}

export function registerExternalTypes(TYPES, { getSettings, restartItem }) {
  // Trasforma una sorgente «Immagine da link» in «Pagina web» mantenendo indirizzo e posizione.
  explainFailure.getSettings = getSettings;
  const toWebPage = item => {
    const url = item.settings.url;
    item.type = 'webPage';
    if (item.name.startsWith(TYPES.imageUrl.label)) item.name = item.name.replace(TYPES.imageUrl.label, TYPES.webPage.label);
    item.settings = { ...TYPES.webPage.defaults(), url };
    restartItem?.(item);
  };

  TYPES.imageUrl = {
    label: 'Immagine da link', icon: '🔗', desc: 'Overlay PNG/GIF da un indirizzo web, aggiornato da solo',
    keepAspect: true,
    fitOnRecover: true,
    available: () => true,
    defaults: () => ({ url: '', refresh: 0, proxy: false, fit: 'stretch' }),
    fields: [
      { key: 'url', label: 'Indirizzo dell\'immagine (https://…)', type: 'text', restart: true },
      { key: 'refresh', label: 'Aggiorna ogni (secondi, 0 = mai)', type: 'number', restart: true },
      { key: 'proxy', label: 'Passa dal relay (per siti che bloccano l\'uso)', type: 'checkbox', restart: true },
      { key: 'fit', label: 'Adattamento', type: 'select', options: [['stretch', 'Estendi al riquadro'], ['contain', 'Adatta (mantiene proporzioni)']] },
      { type: 'button', label: '🌐 È una pagina web: trasformala in «Pagina web»', action: toWebPage },
    ],
    async create(item) {
      const s = item.settings;
      if (!/^https?:\/\//.test(s.url || '')) throw new Error('Inserisci l\'indirizzo dell\'immagine nelle proprietà');
      const rt = { img: null, timer: null, release() { clearInterval(rt.timer); } };
      const build = () => {
        const bust = s.refresh > 0 ? `${s.url.includes('?') ? '&' : '?'}_t=${Date.now()}` : '';
        if (!s.proxy) return s.url + bust;
        const r = relayBases(getSettings());
        if (!r) throw new Error('Per «Passa dal relay» configura prima il relay (Impostazioni → Diretta)');
        const token = getSettings().relayToken;
        return `${r.http}/fetch?url=${encodeURIComponent(s.url + bust)}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
      };
      try {
        rt.img = await loadCorsImage(build());
      } catch (e) {
        if (e.message !== 'load') throw e;
        throw new Error(await explainFailure(s));
      }
      if (s.refresh > 0) {
        rt.timer = setInterval(async () => {
          try { rt.img = await loadCorsImage(build()); rt.stale = false; } catch { rt.stale = true; }
        }, Math.max(2, Number(s.refresh)) * 1000);
      }
      return rt;
    },
    size: rt => [rt.img?.naturalWidth || 0, rt.img?.naturalHeight || 0],
    draw(ctx, item, rt) {
      if (rt.img) drawFit(ctx, rt.img, rt.img.naturalWidth, rt.img.naturalHeight, item, item.settings.fit);
    },
  };

  TYPES.webPage = {
    label: 'Pagina web (overlay)', icon: '🌐', desc: 'Overlay da pagina web (Singular, Uno…), tramite il relay sul PC',
    keepAspect: true,
    available: () => true,
    defaults: () => ({ url: '', fps: 5, transparent: true }),
    fields: [
      { key: 'url', label: 'Indirizzo della pagina di overlay (https://…)', type: 'text', restart: true },
      { key: 'fps', label: 'Aggiornamenti al secondo (1–15)', type: 'number', restart: true },
      { key: 'transparent', label: 'Sfondo trasparente', type: 'checkbox', restart: true },
      { type: 'restart', label: '🔄 Ricarica la pagina' },
    ],
    async create(item) {
      const s = item.settings;
      if (!/^https?:\/\//.test(s.url || '')) throw new Error('Inserisci l\'indirizzo della pagina nelle proprietà');
      const r = relayBases(getSettings());
      if (!r) throw new Error('Le pagine web passano dal relay sul PC: configuralo in Impostazioni → Diretta');
      const settings = getSettings();
      const [W, H] = settings.resolution.split('x').map(Number);
      const u = new URL(`${r.ws}/overlay`);
      u.searchParams.set('url', s.url);
      u.searchParams.set('w', W);
      u.searchParams.set('h', H);
      u.searchParams.set('fps', Math.min(15, Math.max(1, Number(s.fps) || 5)));
      u.searchParams.set('transparent', s.transparent ? '1' : '0');
      if (settings.relayToken) u.searchParams.set('token', settings.relayToken);

      const rt = { bitmap: null, ws: null, closed: false };
      // Lo stato si vede nell'elenco delle sorgenti (mai nella diretta).
      const setStatus = msg => {
        const next = rt.bitmap ? undefined : (msg || undefined);
        if (rt.error !== next) { rt.error = next; rt.onerror?.(); }
      };
      rt.release = () => { rt.closed = true; rt.ws?.close(); rt.bitmap?.close?.(); };
      setStatus('Connessione al relay…');
      const connect = () => {
        const ws = new WebSocket(u);
        ws.binaryType = 'blob';
        rt.ws = ws;
        ws.onopen = () => setStatus('Caricamento della pagina…');
        ws.onmessage = async ev => {
          if (typeof ev.data === 'string') {
            try { const msg = JSON.parse(ev.data); if (msg.error) setStatus(msg.error); } catch { /* ignora */ }
            return;
          }
          try {
            const bmp = await createImageBitmap(ev.data);
            const old = rt.bitmap;
            rt.bitmap = bmp;
            setStatus('');
            old?.close?.();
          } catch { /* fotogramma non valido */ }
        };
        let opened = false;
        ws.addEventListener('open', () => { opened = true; });
        ws.onclose = async e => {
          if (rt.closed) return;
          let msg = e.reason;
          if (!msg) {
            // Chiusura senza motivo: si chiede al relay cosa non va.
            setStatus('Verifico il relay…');
            const d = await diagnoseRelay(getSettings(), 'overlay');
            msg = d.ok ? (opened ? 'Connessione con il relay interrotta: nuovo tentativo…' : 'Il relay non ha accettato la pagina: nuovo tentativo…') : d.message;
          }
          setStatus(msg);
          setTimeout(() => { if (!rt.closed) connect(); }, 5000);
        };
      };
      connect();
      return rt;
    },
    draw(ctx, item, rt) {
      if (rt.bitmap) ctx.drawImage(rt.bitmap, item.x, item.y, item.w, item.h);
    },
  };
}
