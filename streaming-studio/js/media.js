// Gestione condivisa dei flussi delle periferiche (fotocamere): sui tablet
// la stessa fotocamera spesso non può essere aperta due volte, quindi più
// sorgenti che usano lo stesso dispositivo condividono un unico flusso.

const cache = new Map(); // chiave -> { promise, refs }

export const capabilities = {
  getUserMedia: !!navigator.mediaDevices?.getUserMedia,
  getDisplayMedia: !!navigator.mediaDevices?.getDisplayMedia,
  mediaRecorder: typeof MediaRecorder !== 'undefined',
  webrtc: typeof RTCPeerConnection !== 'undefined',
  captureStream: typeof HTMLCanvasElement !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream,
  secure: window.isSecureContext,
};

function cameraConstraints(s) {
  const [w, h] = (s.resolution || '1280x720').split('x').map(Number);
  const video = { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } };
  if (s.deviceId) video.deviceId = { exact: s.deviceId };
  else video.facingMode = s.facingMode || 'user';
  return { video, audio: false };
}

export async function acquireCamera(settings) {
  if (!capabilities.getUserMedia) throw new Error('Fotocamera non disponibile in questo browser (serve HTTPS).');
  const key = `cam:${settings.deviceId || settings.facingMode}:${settings.resolution}`;
  let entry = cache.get(key);
  if (!entry) {
    entry = { refs: 0, promise: navigator.mediaDevices.getUserMedia(cameraConstraints(settings)) };
    cache.set(key, entry);
    entry.promise.catch(() => cache.delete(key));
  }
  entry.refs++;
  const stream = await entry.promise;
  let released = false;
  return {
    stream,
    release() {
      if (released) return;
      released = true;
      entry.refs--;
      if (entry.refs <= 0) {
        stream.getTracks().forEach(t => t.stop());
        cache.delete(key);
      }
    },
  };
}

export async function listDevices(kind) {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter(d => d.kind === kind).map((d, i) => ({
    deviceId: d.deviceId,
    label: d.label || (kind === 'videoinput' ? `Fotocamera ${i + 1}` : `Microfono ${i + 1}`),
  }));
}

export function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

// Ridimensiona immagini grandi prima di salvarle (localStorage ha spazio limitato).
export async function shrinkImage(dataURL, maxSide = 1920) {
  const img = await loadImage(dataURL);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  if (scale === 1 && dataURL.length < 1_500_000) return dataURL;
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const isPng = dataURL.startsWith('data:image/png');
  return c.toDataURL(isPng ? 'image/png' : 'image/jpeg', 0.88);
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Immagine non valida'));
    img.src = src;
  });
}
