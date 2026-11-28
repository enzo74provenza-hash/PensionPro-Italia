// Caricamento su richiesta delle librerie esterne (servono solo per il cellulare).
const loaded = new Map();

function loadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  if (!loaded.has(src)) {
    loaded.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => (window[globalName] ? resolve(window[globalName]) : reject(new Error(`${globalName} non disponibile`)));
      s.onerror = () => { loaded.delete(src); reject(new Error('Impossibile scaricare la libreria: serve la connessione a internet')); };
      document.head.append(s);
    }));
  }
  return loaded.get(src);
}

// PeerJS: mette in contatto tablet e cellulare tramite il server pubblico gratuito;
// audio e video passano poi direttamente tra i due dispositivi (WebRTC).
export const loadPeer = () => loadScript('https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js', 'Peer');

export const loadQr = () => loadScript('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js', 'qrcode');

// Opzioni del server di contatto. Per test o per un server proprio si può impostare
// localStorage 'studioLive.peerServer' = {"host":"…","port":9000,"path":"/","secure":false}
export function peerOptions() {
  let custom = null;
  try { custom = JSON.parse(localStorage.getItem('studioLive.peerServer') || 'null'); } catch { /* ignora */ }
  return { debug: 0, ...(custom || {}) };
}

export async function qrSvg(text, size = 240) {
  const qrcode = await loadQr();
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const cells = qr.getModuleCount();
  return qr.createSvgTag({ cellSize: Math.max(2, Math.floor(size / (cells + 8))), margin: 4, scalable: true });
}

export const randomId = (n = 12) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
};
