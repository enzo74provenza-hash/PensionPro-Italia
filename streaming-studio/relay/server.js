// Studio Live — relay WebSocket -> RTMP.
// Riceve dal tablet il video (WebM/MP4 di MediaRecorder) via WebSocket e lo
// inoltra con ffmpeg a YouTube, Twitch, Facebook o qualsiasi server RTMP(S).
// Serve anche l'app stessa, così basta un solo indirizzo.
//
// Variabili d'ambiente:
//   PORT         porta di ascolto (predefinita 8443 con TLS, 8080 senza)
//   RELAY_TOKEN  token obbligatorio per usare il relay (fortemente consigliato)
//   TLS_CERT     percorso del certificato (PEM) per servire in HTTPS/WSS
//   TLS_KEY      percorso della chiave privata (PEM)
//   FFMPEG       percorso di ffmpeg (predefinito: "ffmpeg" nel PATH)
//   HOST         indirizzo di ascolto (predefinito 0.0.0.0; 127.0.0.1 dietro un proxy HTTPS)
//   VIDEO_MODE   encode = ricodifica sempre (predefinito)
//                copy   = inoltra il video H.264 del tablet così com'è (server piccoli)
//                auto   = copia se il tablet invia H.264 e non serve ridimensionare
//   ALLOW_FILE_TARGET=1  consente target file:// (solo per test locali)
//   RESTREAM_CLIENT_ID / RESTREAM_CLIENT_SECRET  (o file restream.json) per «Collega account Restream»

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createRestreamHandler, restreamEnabled } from './restream.js';
import { handleFetch, handleOverlaySocket, findBrowser } from './overlay.js';

const RELAY_VERSION = 5;

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const TOKEN = process.env.RELAY_TOKEN || '';
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const tls = process.env.TLS_CERT && process.env.TLS_KEY;
const PORT = Number(process.env.PORT) || (tls ? 8443 : 8080);
const HOST = process.env.HOST || '0.0.0.0';
const VIDEO_MODE = ['copy', 'auto'].includes(process.env.VIDEO_MODE) ? process.env.VIDEO_MODE : 'encode';

// Ultime righe di registro (relay + ffmpeg), consultabili dal browser con /log?token=…
// così si può capire un problema anche senza accedere al server.
const LOG_MAX = 400;
const logLines = [];
function log(line, err = false) {
  (err ? process.stderr : process.stdout).write(line.endsWith('\n') ? line : line + '\n');
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  for (const l of line.split('\n')) if (l.trim()) logLines.push(`${ts}  ${l}`);
  if (logLines.length > LOG_MAX) logLines.splice(0, logLines.length - LOG_MAX);
}
const FFMPEG_VERSION = (() => {
  try { return (spawnSync(FFMPEG, ['-version'], { encoding: 'utf8' }).stdout || '').split('\n')[0] || 'ffmpeg non trovato'; }
  catch { return 'ffmpeg non trovato'; }
})();
// Aggiornamento del relay dal browser (/aggiorna?token=…): possibile solo se l'installazione
// cloud ha predisposto il comando di servizio con i permessi necessari.
// (/etc/sudoers.d non è leggibile dall'utente del relay: si chiede direttamente a sudo.)
const SELF_UPDATE = process.env.RELAY_CLOUD === '1' && (() => {
  try { return spawnSync('sudo', ['-n', '-l', '/usr/local/bin/studio-live', 'aggiorna-sfondo'], { stdio: 'ignore' }).status === 0; }
  catch { return false; }
})();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(appDir, '.' + rel);
  if (!file.startsWith(appDir + path.sep) || file.startsWith(path.join(appDir, 'relay'))) {
    res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }).end('Non trovato'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
    res.end(data);
  });
}

const restream = createRestreamHandler({ dir: here, relayToken: TOKEN });

// Stato del relay, usato dall'app per la diagnosi («Verifica relay»).
// Misura della velocità di upload del tablet verso il relay (qualità automatica).
function speedtest(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/speedtest') return false;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' }).end(); return true; }
  if (TOKEN && url.searchParams.get('token') !== TOKEN) { res.writeHead(401, cors).end('{"error":"token"}'); return true; }
  let bytes = 0;
  const t0 = Date.now();
  req.on('data', d => { bytes += d.length; if (bytes > 10 * 1024 * 1024) req.destroy(); });
  req.on('end', () => res.writeHead(200, cors).end(JSON.stringify({ bytes, ms: Date.now() - t0 })));
  return true;
}

function health(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/health') return false;
  const body = {
    app: 'studio-live-relay',
    version: RELAY_VERSION,
    tokenOk: TOKEN ? url.searchParams.get('token') === TOKEN : true,
    puppeteer: fs.existsSync(path.join(here, 'node_modules', 'puppeteer-core')),
    browser: !!findBrowser(),
    restream: restreamEnabled(here),
    videoMode: VIDEO_MODE,
    cloud: process.env.RELAY_CLOUD === '1',
    ffmpeg: FFMPEG_VERSION.replace(/ Copyright.*/, ''),
    selfUpdate: SELF_UPDATE,
  };
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(body));
  return true;
}

function maintenance(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/log' && url.pathname !== '/aggiorna') return false;
  const head = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
  if (!TOKEN || url.searchParams.get('token') !== TOKEN) {
    res.writeHead(401, head).end('Token mancante o errato: aggiungi ?token=LA-TUA-PASSWORD all\'indirizzo.');
    return true;
  }
  if (url.pathname === '/log') {
    const intro = [`Studio Live relay v${RELAY_VERSION} — modalità video: ${VIDEO_MODE}`, FFMPEG_VERSION, `Avviato: ${STARTED}`, ''];
    res.writeHead(200, head).end([...intro, ...(logLines.length ? logLines : ['(nessun evento registrato)'])].join('\n') + '\n');
    return true;
  }
  if (!SELF_UPDATE) {
    res.writeHead(501, head).end('Aggiornamento dal browser non disponibile su questo server: usa «sudo studio-live aggiorna».');
    return true;
  }
  const p = spawn('sudo', ['-n', '/usr/local/bin/studio-live', 'aggiorna-sfondo'], { detached: true, stdio: 'ignore' });
  p.on('error', () => {});
  p.unref();
  log('[relay] aggiornamento richiesto dal browser');
  res.writeHead(202, head).end('Aggiornamento avviato. Il relay si riavvia da solo tra 1–3 minuti: poi controlla /health (version).\n');
  return true;
}
const STARTED = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

async function handleHttp(req, res) {
  if (health(req, res)) return;
  if (maintenance(req, res)) return;
  if (speedtest(req, res)) return;
  if (await restream(req, res)) return;
  if (await handleFetch(req, res, { relayToken: TOKEN })) return;
  serveStatic(req, res);
}

const server = tls
  ? https.createServer({ cert: fs.readFileSync(process.env.TLS_CERT), key: fs.readFileSync(process.env.TLS_KEY) }, handleHttp)
  : http.createServer(handleHttp);

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
const overlayWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
overlayWss.on('connection', (ws, req) => handleOverlaySocket(ws, req, { relayToken: TOKEN }));

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://x');
  const target = pathname === '/relay' ? wss : pathname === '/overlay' ? overlayWss : null;
  if (!target) { socket.destroy(); return; }
  target.handleUpgrade(req, socket, head, ws => target.emit('connection', ws, req));
});

const clamp = (v, min, max, def) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};

function validTarget(target) {
  // Caratteri che non compaiono mai in un indirizzo RTMP/chiave stream: con ffmpeg 4.4 alcuni
  // lo mandano in crash (SIGSEGV) invece di dare un errore.
  if (/["'#`<>\\{}|^\s]/.test(target) || target.length > 600) return false;
  try {
    const u = new URL(target);
    if (u.protocol === 'rtmp:' || u.protocol === 'rtmps:') return true;
    if (u.protocol === 'file:' && process.env.ALLOW_FILE_TARGET === '1') return true;
  } catch { /* non valido */ }
  return false;
}

function redact(target) {
  // Non scrivere la chiave di stream nei log.
  return target.replace(/\/[^/]+$/, '/****');
}

wss.on('connection', (ws, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  if (TOKEN && q.get('token') !== TOKEN) {
    log('[relay] connessione rifiutata: token errato');
    ws.close(4001, 'Token del relay non valido');
    return;
  }
  // Toglie spazi/a capo incollati con la chiave: ffmpeg li scambierebbe per parametri librtmp.
  const target = (q.get('target') || '').replace(/\s+/g, '');
  if (!validTarget(target)) {
    log('[relay] connessione rifiutata: destinazione RTMP non valida');
    ws.close(4002, 'Destinazione RTMP non valida');
    return;
  }
  const vb = clamp(q.get('vb'), 300, 12000, 2500);
  const ab = clamp(q.get('ab'), 64, 320, 128);
  const fps = clamp(q.get('fps'), 15, 60, 30);
  // Altezza del video in uscita (qualità automatica): 0 = come arriva dal tablet.
  const outH = clamp(q.get('h'), 0, 2160, 0);
  const out = target.startsWith('file:') ? fileURLToPath(target) : target;

  const mime = (q.get('mime') || '').toLowerCase();
  const isH264 = /h264|avc1/.test(mime);
  const copy = isH264 && (VIDEO_MODE === 'copy' || (VIDEO_MODE === 'auto' && !outH));
  const video = copy
    ? ['-c:v', 'copy']
    : [
      ...(outH >= 240 ? ['-vf', `scale=-2:${outH - (outH % 2)}`] : []),
      '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'main',
      '-pix_fmt', 'yuv420p', '-r', String(fps), '-g', String(fps * 2), '-keyint_min', String(fps * 2), '-sc_threshold', '0',
      '-b:v', `${vb}k`, '-maxrate', `${vb}k`, '-bufsize', `${vb * 2}k`,
    ];

  const args = [
    '-hide_banner', '-loglevel', 'warning', '-y',
    '-fflags', '+genpts', '-thread_queue_size', '1024',
    '-i', 'pipe:0',
    '-map', '0:v:0', '-map', '0:a:0?',
    ...video,
    '-c:a', 'aac', '-b:a', `${ab}k`, '-ar', '44100', '-ac', '2',
    '-f', 'flv', out,
  ];

  log(`[relay] nuova diretta -> ${redact(target)} (${copy ? 'video inoltrato senza ricodifica' : `${vb} kbps, ${fps} fps${outH ? `, ${outH}p` : ''}`}; dal tablet: ${mime || '?'})`);
  const ff = spawn(FFMPEG, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let lastErr = '';
  ff.stderr.on('data', d => { lastErr = d.toString().trim().split('\n').pop(); log(`[ffmpeg] ${d}`, true); });
  ff.stdin.on('error', () => { /* ffmpeg terminato */ });
  ff.on('error', err => {
    lastErr = err.code === 'ENOENT' ? 'ffmpeg non installato sul server' : err.message;
    log(`[relay] errore avvio ffmpeg: ${lastErr}`, true);
  });
  ff.on('close', (code, signal) => {
    const why = code === null ? `segnale ${signal}` : `codice ${code}`;
    log(`[relay] ffmpeg terminato (${why})`);
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ error: lastErr || `ffmpeg terminato (${why})` }));
      ws.close(1011, 'ffmpeg terminato');
    }
  });

  ws.send(JSON.stringify({ ready: true }));

  ws.on('message', (data, isBinary) => {
    if (!isBinary) return;
    if (ff.stdin.writable) ff.stdin.write(data);
  });
  ws.on('close', () => {
    log('[relay] tablet disconnesso');
    ff.stdin.end();
    setTimeout(() => ff.kill('SIGINT'), 3000);
  });
});

server.listen(PORT, HOST, () => {
  const proto = tls ? 'https' : 'http';
  console.log(`Studio Live relay su ${proto}://${HOST}:${PORT}  (app: /, relay: ${tls ? 'wss' : 'ws'}://…:${PORT}/relay)`);
  if (fs.existsSync(path.join(here, 'restream.json')) || process.env.RESTREAM_CLIENT_ID) console.log('Collegamento account Restream: configurato');
  if (!TOKEN) console.warn('ATTENZIONE: RELAY_TOKEN non impostato, chiunque raggiunga il server può usarlo.');
  if (VIDEO_MODE !== 'encode') console.log(`Modalità video: ${VIDEO_MODE}`);
  if (!tls && HOST !== '127.0.0.1') console.warn('Senza HTTPS il tablet non darà accesso a fotocamera/microfono: usa TLS_CERT/TLS_KEY o un tunnel HTTPS.');
});
