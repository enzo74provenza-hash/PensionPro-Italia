// Overlay esterni serviti dal relay:
//  - GET /fetch?url=…        proxy per immagini di siti che non ne permettono l'uso diretto
//  - WS  /overlay?url=…      pagina web renderizzata con Edge/Chrome del PC (puppeteer-core),
//                            inviata al tablet come PNG trasparenti solo quando cambia.

import fs from 'node:fs';
import crypto from 'node:crypto';

const MAX_IMAGE = 15 * 1024 * 1024;
const MAX_PAGES = 4;

const isHttpUrl = s => { try { const u = new URL(s); return u.protocol === 'http:' || u.protocol === 'https:'; } catch { return false; } };

// ---------------------------------------------------------------- proxy immagini

export async function handleFetch(req, res, { relayToken }) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/fetch') return false;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (relayToken && url.searchParams.get('token') !== relayToken) { res.writeHead(401, cors).end('Token non valido'); return true; }
  const target = url.searchParams.get('url') || '';
  if (!isHttpUrl(target)) { res.writeHead(400, cors).end('URL non valido'); return true; }
  try {
    const r = await fetch(target, { redirect: 'follow', headers: { 'User-Agent': 'StudioLive-Relay' } });
    const type = r.headers.get('content-type') || '';
    if (!r.ok) { res.writeHead(502, cors).end(`Errore ${r.status}`); return true; }
    if (!type.startsWith('image/')) { res.writeHead(415, cors).end('Il link non è un\'immagine'); return true; }
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_IMAGE) { res.writeHead(413, cors).end('Immagine troppo grande'); return true; }
    res.writeHead(200, { ...cors, 'Content-Type': type });
    res.end(buf);
  } catch (err) {
    res.writeHead(502, cors).end('Impossibile scaricare: ' + err.message);
  }
  return true;
}

// ---------------------------------------------------------------- pagine web

export function findBrowser() {
  if (process.env.BROWSER_PATH && fs.existsSync(process.env.BROWSER_PATH)) return process.env.BROWSER_PATH;
  const pf = process.env['PROGRAMFILES'] || 'C:\\Program Files';
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    `${pf86}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${pf}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${pf}\\Google\\Chrome\\Application\\chrome.exe`,
    `${pf86}\\Google\\Chrome\\Application\\chrome.exe`,
    `${local}\\Google\\Chrome\\Application\\chrome.exe`,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  ];
  return candidates.find(p => p && fs.existsSync(p)) || null;
}

let browserPromise = null;
let openPages = 0;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = (async () => {
      let puppeteer;
      try { puppeteer = (await import('puppeteer-core')).default; } catch {
        throw new Error('Sul relay manca il componente per le pagine web: esegui «npm install» nella cartella relay');
      }
      const executablePath = findBrowser();
      if (!executablePath) throw new Error('Sul PC non trovo Edge o Chrome per mostrare le pagine web');
      const browser = await puppeteer.launch({
        executablePath,
        headless: true,
        args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling'],
      });
      browser.on('disconnected', () => { browserPromise = null; });
      return browser;
    })();
    browserPromise.catch(() => { browserPromise = null; });
  }
  return browserPromise;
}

export function handleOverlaySocket(ws, req, { relayToken }) {
  const q = new URL(req.url, 'http://x').searchParams;
  if (relayToken && q.get('token') !== relayToken) { ws.close(4001, 'Token del relay non valido'); return; }
  const target = q.get('url') || '';
  if (!isHttpUrl(target)) { ws.close(4002, 'Indirizzo della pagina non valido'); return; }
  if (openPages >= MAX_PAGES) { ws.close(4003, 'Troppe pagine web aperte sul relay'); return; }
  const w = Math.min(3840, Math.max(320, Number(q.get('w')) || 1280));
  const h = Math.min(2160, Math.max(240, Number(q.get('h')) || 720));
  const fps = Math.min(15, Math.max(1, Number(q.get('fps')) || 5));
  const transparent = q.get('transparent') !== '0';

  let page = null;
  let closed = false;
  let lastHash = '';
  openPages++;
  const send = obj => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };

  ws.on('close', async () => {
    closed = true;
    openPages--;
    try { await page?.close(); } catch { /* già chiusa */ }
  });

  (async () => {
    try {
      const browser = await getBrowser();
      if (closed) return;
      page = await browser.newPage();
      await page.setViewport({ width: w, height: h });
      if (transparent) {
        // Sfondo trasparente anche per le pagine che non lo impostano.
        await page.evaluateOnNewDocument(() => {
          const style = () => {
            const s = document.createElement('style');
            s.textContent = 'html,body{background:transparent !important}';
            (document.head || document.documentElement).appendChild(s);
          };
          if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', style); else style();
        });
      }
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30000 });
      console.log(`[overlay] pagina aperta: ${new URL(target).host} (${w}×${h}, ${fps} fps)`);
      send({ ready: true });
      while (!closed) {
        const t0 = Date.now();
        const buf = await page.screenshot({ type: 'png', omitBackground: transparent });
        const hash = crypto.createHash('sha1').update(buf).digest('hex');
        if (hash !== lastHash && ws.readyState === ws.OPEN && ws.bufferedAmount < 8 * 1024 * 1024) {
          ws.send(buf);
          lastHash = hash;
        }
        await new Promise(r => setTimeout(r, Math.max(0, 1000 / fps - (Date.now() - t0))));
      }
    } catch (err) {
      if (closed) return;
      console.warn('[overlay]', err.message);
      send({ error: err.message.slice(0, 200) });
      ws.close(1011, 'Pagina non disponibile');
    }
  })();
}
