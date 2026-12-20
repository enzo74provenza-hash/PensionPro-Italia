// Archivio dei file video locali (IndexedDB): i video aggiunti come sorgente
// restano sul tablet anche dopo aver chiuso e riaperto l'app.

const DB = 'studioLive.files';
const STORE = 'files';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch(err => { dbp = null; throw err; });
  return dbp;
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

export const fileStore = {
  get: id => tx('readonly', s => s.get(id)).catch(() => undefined),
  put: (id, file) => tx('readwrite', s => s.put(file, id)),
  del: id => tx('readwrite', s => s.delete(id)).catch(() => {}),
  keys: () => tx('readonly', s => s.getAllKeys()).catch(() => []),
};

// Mappa itemId -> File che salva anche su IndexedDB.
export class PersistentFiles extends Map {
  constructor(onError) { super(); this.onError = onError; }
  set(id, file) {
    super.set(id, file);
    fileStore.put(id, file).catch(err => this.onError?.(err, file));
    try { navigator.storage?.persist?.(); } catch {}
    return this;
  }
  delete(id) { fileStore.del(id); return super.delete(id); }
  // Il file in memoria, oppure quello salvato sul tablet.
  async load(id) {
    if (super.has(id)) return super.get(id);
    const file = await fileStore.get(id);
    if (file) super.set(id, file);
    return file;
  }
  // Toglie dall'archivio i video di sorgenti che non esistono più.
  async prune(validIds) {
    const keep = new Set(validIds);
    for (const k of await fileStore.keys()) if (!keep.has(k)) fileStore.del(k);
  }
}
