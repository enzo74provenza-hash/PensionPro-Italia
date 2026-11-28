// Collegamento all'account Restream (OAuth 2.0) gestito dal relay.
//
// Il client secret non può stare nell'app pubblica, quindi lo scambio del codice
// OAuth avviene qui. Il relay restituisce all'app soltanto la chiave di stream:
// i token di accesso non vengono salvati.
//
// Flusso:
//  1. l'app chiede una sessione (POST /restream/session, con il token del relay)
//  2. l'app apre la pagina di accesso Restream; state = { s: sessione, r: indirizzo del relay }
//  3. Restream rimanda all'app con ?code=…&state=…; quella pagina inoltra il codice
//     al relay (POST /restream/callback)
//  4. il relay scambia il codice, legge la chiave e la tiene per la sessione;
//     l'app la ritira con GET /restream/result
//
// Configurazione: variabili RESTREAM_CLIENT_ID e RESTREAM_CLIENT_SECRET oppure il
// file restream.json accanto a server.js: { "clientId": "…", "clientSecret": "…" }.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const API = process.env.RESTREAM_API || 'https://api.restream.io';
const AUTHORIZE_URL = process.env.RESTREAM_AUTHORIZE_URL || `${API}/login`;
const TOKEN_URL = process.env.RESTREAM_TOKEN_URL || `${API}/oauth/token`;
export const RESTREAM_INGEST = 'rtmp://live.restream.io/live';
const SESSION_TTL = 10 * 60 * 1000;

const sessions = new Map(); // id -> { created, result }

export function restreamEnabled(dir) { return loadConfig(dir).enabled; }

function loadConfig(dir) {
  let file = {};
  try { file = JSON.parse(fs.readFileSync(path.join(dir, 'restream.json'), 'utf8').replace(/^\uFEFF/, '')); /* PowerShell aggiunge il BOM */ } catch { /* assente */ }
  const clientId = process.env.RESTREAM_CLIENT_ID || file.clientId || '';
  const clientSecret = process.env.RESTREAM_CLIENT_SECRET || file.clientSecret || '';
  return { clientId, clientSecret, enabled: !!(clientId && clientSecret) };
}

function cleanup() {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.created > SESSION_TTL) sessions.delete(id);
}

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function readJson(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > limit) { reject(new Error('Richiesta troppo grande')); req.destroy(); }
    });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('JSON non valido')); } });
    req.on('error', reject);
  });
}

async function exchangeCode(cfg, code, redirectUri) {
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
  let res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${basic}` },
    body: form,
  });
  if (res.status === 400 || res.status === 401) {
    // Alcuni server OAuth vogliono le credenziali nel corpo invece che in Basic.
    const form2 = new URLSearchParams(form);
    form2.set('client_id', cfg.clientId);
    form2.set('client_secret', cfg.clientSecret);
    res = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form2 });
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`Restream ha rifiutato l'accesso (${res.status}${body.error ? ': ' + body.error : ''})`);
  }
  return body.access_token;
}

async function apiGet(pathname, accessToken) {
  const res = await fetch(API + pathname, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`Restream ${pathname}: errore ${res.status}`);
  return res.json();
}

// Restituisce true se la richiesta è stata gestita.
export function createRestreamHandler({ dir, relayToken }) {
  const authorized = (req, url) => {
    if (!relayToken) return true;
    const h = req.headers.authorization || '';
    return h === `Bearer ${relayToken}` || url.searchParams.get('token') === relayToken;
  };

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/restream/')) return false;
    if (req.method === 'OPTIONS') { send(res, 204); return true; }
    cleanup();
    const cfg = loadConfig(dir);

    try {
      if (url.pathname === '/restream/config' && req.method === 'GET') {
        send(res, 200, { enabled: cfg.enabled, clientId: cfg.enabled ? cfg.clientId : null, authorizeUrl: AUTHORIZE_URL, ingest: RESTREAM_INGEST });
        return true;
      }

      if (url.pathname === '/restream/session' && req.method === 'POST') {
        if (!authorized(req, url)) { send(res, 401, { error: 'Token del relay non valido' }); return true; }
        if (!cfg.enabled) { send(res, 409, { error: 'Restream non configurato sul relay' }); return true; }
        const id = crypto.randomBytes(18).toString('base64url');
        sessions.set(id, { created: Date.now(), result: null });
        send(res, 200, { session: id });
        return true;
      }

      if (url.pathname === '/restream/callback' && req.method === 'POST') {
        const { code, session, redirectUri } = await readJson(req);
        const s = sessions.get(session);
        if (!s) { send(res, 404, { error: 'Sessione scaduta: riprova dal pulsante «Collega account Restream».' }); return true; }
        if (!code || !redirectUri || !/^https?:\/\//.test(redirectUri)) { send(res, 400, { error: 'Dati mancanti' }); return true; }
        if (s.result) { send(res, 200, { ok: !s.result.error, username: s.result.username }); return true; }
        try {
          const access = await exchangeCode(cfg, code, redirectUri);
          const keyInfo = await apiGet('/v2/user/streamKey', access);
          if (!keyInfo.streamKey) throw new Error('Restream non ha restituito una chiave di stream');
          let username = '';
          try { username = (await apiGet('/v2/user/profile', access)).username || ''; } catch { /* facoltativo */ }
          s.result = { streamKey: keyInfo.streamKey, rtmpUrl: RESTREAM_INGEST, username };
          console.log(`[restream] account collegato${username ? ' (' + username + ')' : ''}`);
          send(res, 200, { ok: true, username });
        } catch (err) {
          s.result = { error: err.message };
          console.warn(`[restream] ${err.message}`);
          send(res, 502, { error: err.message });
        }
        return true;
      }

      if (url.pathname === '/restream/result' && req.method === 'GET') {
        if (!authorized(req, url)) { send(res, 401, { error: 'Token del relay non valido' }); return true; }
        const s = sessions.get(url.searchParams.get('session') || '');
        if (!s) { send(res, 404, { error: 'Sessione scaduta' }); return true; }
        if (!s.result) { send(res, 200, { pending: true }); return true; }
        sessions.delete(url.searchParams.get('session'));
        send(res, 200, s.result);
        return true;
      }

      send(res, 404, { error: 'Non trovato' });
    } catch (err) {
      send(res, 400, { error: err.message });
    }
    return true;
  };
}
