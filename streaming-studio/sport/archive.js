// Archivio permanente degli highlight (IndexedDB): resta anche chiudendo l'app.
//
// Per risparmiare spazio il video di un tratto di registrazione (segmento del
// buffer) viene salvato una volta sola; ogni highlight ne ricorda inizio e fine.
// Le posizioni sono salvate sul tempo reale del file (abs), così restano valide
// anche quando il file del segmento viene sostituito da una versione più lunga.

const DB_NAME = 'studioLive-archive';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('segments')) db.createObjectStore('segments', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips', { keyPath: 'id' }).createIndex('matchId', 'matchId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function tx(storeNames, mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    const stores = Object.fromEntries([].concat(storeNames).map(n => [n, t.objectStore(n)]));
    let result;
    Promise.resolve(fn(stores)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Operazione annullata'));
  }));
}

const reqP = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

// Durata reale del file (Infinity per i WebM senza indice).
export function blobDuration(blob) {
  return new Promise(resolve => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    const url = URL.createObjectURL(blob);
    const done = d => { URL.revokeObjectURL(url); resolve(d); };
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(NaN);
    setTimeout(() => done(NaN), 5000);
    v.src = url;
  });
}

let persistAsked = false;

/**
 * Salva un highlight.
 * h: { id, label, vt, auto, created }, part: { blob, from, to, len, segId }, match: { id, title }
 */
export async function saveHighlight(h, part, match) {
  if (!part?.blob) return null;
  if (!persistAsked) { persistAsked = true; navigator.storage?.persist?.().catch(() => {}); }
  const dur = await blobDuration(part.blob);
  const abs = isFinite(dur) && dur > 0;
  const len = part.len ?? (part.to - part.from);
  const from = abs ? Math.max(0, dur - len) : part.from;
  const to = abs ? dur : part.to;
  const segId = part.segId || `seg-${h.id}`;
  await tx(['segments', 'clips'], 'readwrite', async ({ segments, clips }) => {
    const existing = await reqP(segments.get(segId));
    // Il file più recente di un segmento contiene anche tutto quello precedente.
    if (!existing || existing.blob.size < part.blob.size) {
      segments.put({ id: segId, blob: part.blob, type: part.blob.type, updated: Date.now() });
    }
    clips.put({
      id: h.id, matchId: match.id, matchTitle: match.title, matchDate: match.date || Date.now(),
      created: h.created || Date.now(), label: h.label, vt: h.vt, auto: !!h.auto,
      segId, from, to, len, abs,
    });
  });
  return { from, to, abs };
}

export async function listClips() {
  const all = await tx('clips', 'readonly', ({ clips }) => reqP(clips.getAll()));
  return (all || []).sort((a, b) => a.created - b.created);
}

// Raggruppa per partita (dalla più recente).
export async function listMatches() {
  const clips = await listClips();
  const map = new Map();
  for (const c of clips) {
    if (!map.has(c.matchId)) map.set(c.matchId, { id: c.matchId, title: c.matchTitle, date: c.matchDate, clips: [] });
    map.get(c.matchId).clips.push(c);
  }
  return [...map.values()].sort((a, b) => b.date - a.date);
}

// Parti riproducibili di un highlight archiviato.
export async function clipParts(clip) {
  const seg = await tx('segments', 'readonly', ({ segments }) => reqP(segments.get(clip.segId)));
  if (!seg) return null;
  return [{ blob: seg.blob, from: clip.from, to: clip.to, len: clip.len, abs: clip.abs }];
}

async function cleanupSegments() {
  await tx(['segments', 'clips'], 'readwrite', async ({ segments, clips }) => {
    const used = new Set((await reqP(clips.getAll())).map(c => c.segId));
    const keys = await reqP(segments.getAllKeys());
    for (const k of keys) if (!used.has(k)) segments.delete(k);
  });
}

export async function deleteClip(id) {
  await tx('clips', 'readwrite', ({ clips }) => clips.delete(id));
  await cleanupSegments();
}

export async function deleteMatch(matchId) {
  await tx('clips', 'readwrite', async ({ clips }) => {
    const ids = await reqP(clips.index('matchId').getAllKeys(matchId));
    for (const id of ids) clips.delete(id);
  });
  await cleanupSegments();
}

export async function usage() {
  let bytes = 0;
  await tx('segments', 'readonly', async ({ segments }) => {
    for (const s of await reqP(segments.getAll())) bytes += s.blob?.size || 0;
  });
  let quota = null;
  try { const e = await navigator.storage?.estimate?.(); quota = e?.quota ?? null; } catch { /* non disponibile */ }
  return { bytes, quota };
}
