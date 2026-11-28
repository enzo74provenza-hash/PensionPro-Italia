// Qualità automatica in base alla connessione.
//  - misura della velocità di upload (verso il relay, se c'è)
//  - scelta del profilo: bitrate e altezza del video inviato
//  - la composizione delle scene non cambia: si riduce solo il video in uscita

import { relayHttpBase } from '../remote/relaycheck.js';

// Profili dal più alto al più basso. minMbps = upload necessario (con margine).
export const PROFILES = [
  { minMbps: 9, bitrate: 6000, height: 1080, label: '1080p alta qualità' },
  { minMbps: 6.5, bitrate: 4500, height: 1080, label: '1080p' },
  { minMbps: 4.5, bitrate: 3000, height: 720, label: '720p' },
  { minMbps: 3, bitrate: 2000, height: 720, label: '720p risparmio' },
  { minMbps: 1.8, bitrate: 1200, height: 540, label: '540p' },
  { minMbps: 1, bitrate: 700, height: 360, label: '360p' },
  { minMbps: 0, bitrate: 450, height: 360, label: '360p minima' },
];

// Profilo per una certa velocità di upload, senza superare la risoluzione delle scene.
export function chooseProfile(mbps, canvasHeight) {
  const list = PROFILES.filter(p => p.height <= canvasHeight || p === PROFILES[PROFILES.length - 1]);
  const p = list.find(x => mbps >= x.minMbps) || list[list.length - 1];
  // Mai oltre il 70% dell'upload misurato.
  const bitrate = Math.max(300, Math.min(p.bitrate, Math.round(mbps * 1000 * 0.7)));
  return { ...p, bitrate };
}

// Profilo immediatamente inferiore (per scendere quando la rete non regge).
export function lowerProfile(current, canvasHeight) {
  const list = PROFILES.filter(p => p.height <= canvasHeight || p === PROFILES[PROFILES.length - 1]);
  const i = list.findIndex(p => p.bitrate < current.bitrate);
  return i >= 0 ? { ...list[i] } : null;
}

// Altezza consigliata per un bitrate (usata dall'adattamento WebRTC).
export function heightForBitrate(kbps, canvasHeight) {
  const h = kbps >= 4000 ? 1080 : kbps >= 1800 ? 720 : kbps >= 1000 ? 540 : 360;
  return Math.min(h, canvasHeight);
}

function randomBlob(bytes) {
  const buf = new Uint8Array(bytes);
  // Dati casuali (non comprimibili): bastano blocchi da 64 KB ripetuti con variazioni.
  const chunk = new Uint8Array(65536);
  crypto.getRandomValues(chunk);
  for (let i = 0; i < bytes; i += chunk.length) { chunk[0] = i & 255; buf.set(chunk.subarray(0, Math.min(chunk.length, bytes - i)), i); }
  return new Blob([buf]);
}

/**
 * Misura l'upload. Restituisce { mbps, method, note }.
 * Con il relay: invio di dati di prova (1 MB, poi 4 MB se la rete è veloce).
 * Senza relay: stima del browser (navigator.connection), meno precisa.
 */
export async function measureUpload(settings, { timeoutMs = 8000 } = {}) {
  let base = null;
  try { if (settings.relayUrl) base = relayHttpBase(settings.relayUrl); } catch { /* URL non valido */ }
  if (base) {
    try {
      const token = settings.relayToken ? `?token=${encodeURIComponent(settings.relayToken)}` : '';
      const send = async bytes => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        const t0 = performance.now();
        const res = await fetch(`${base}/speedtest${token}`, { method: 'POST', body: randomBlob(bytes), signal: ctrl.signal, cache: 'no-store' });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`errore ${res.status}`);
        await res.json();
        return (bytes * 8) / ((performance.now() - t0) / 1000) / 1e6;
      };
      let mbps = await send(1_000_000);
      if (mbps > 4) mbps = Math.max(mbps, await send(4_000_000));
      return { mbps, method: 'relay', note: 'misurata verso il relay' };
    } catch (e) {
      // relay non raggiungibile: si prova la stima del browser
    }
  }
  const c = navigator.connection;
  if (c && c.downlink) {
    // downlink è la velocità in download: l'upload di solito è più basso.
    const guess = c.downlink * (/wifi|ethernet/.test(c.type || '') ? 0.5 : 0.35);
    return { mbps: guess, method: 'stima', note: 'stima del browser (attiva il relay per una misura precisa)' };
  }
  return { mbps: 3, method: 'predefinita', note: 'misura non disponibile: uso 720p prudente' };
}

export const fmtMbps = v => `${v >= 10 ? Math.round(v) : (Math.round(v * 10) / 10).toString().replace('.', ',')} Mbps`;
