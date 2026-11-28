// Finestra «Archivio highlight»: partite, azioni salvate, anteprima, invio in onda,
// download singolo, montaggio e ZIP di tutti i video.
import { listMatches, clipParts, deleteClip, deleteMatch, usage } from './archive.js';
import { fmtTime } from './volley-model.js';
import { zip } from './xlsx.js';

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

const mb = b => `${(b / 1048576).toFixed(b > 104857600 ? 0 : 1)} MB`;
const slug = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60);

/**
 * ctx: { toast, saveBlob, playOnAir(parts), render(clips[{parts,title}], name, onProgress) → Blob }
 */
export async function openArchive(ctx) {
  const dlg = el('dialog', { class: 'archive-dlg' });
  const body = el('div', { class: 'archive-body' }, 'Carico l\'archivio…');
  const preview = el('video', { class: 'archive-preview', playsinline: true, controls: true });
  const status = el('div', { class: 'muted small' });
  let previewUrl = null;
  let stopAt = null;
  preview.addEventListener('timeupdate', () => { if (stopAt !== null && preview.currentTime >= stopAt) { preview.pause(); stopAt = null; } });

  dlg.append(el('form', { method: 'dialog', class: 'dlg wide' },
    el('h2', {}, '📁 Archivio highlight'),
    el('p', { class: 'muted small' }, 'Gli highlight restano salvati sul tablet anche chiudendo l\'app. Toccane uno per rivederlo qui sotto.'),
    preview, status, body,
    el('div', { class: 'dlg-actions' }, el('button', { value: 'close', class: 'small-btn primary' }, 'Chiudi'))));
  dlg.addEventListener('close', () => { preview.pause(); if (previewUrl) URL.revokeObjectURL(previewUrl); dlg.remove(); });
  document.body.append(dlg);
  dlg.showModal();

  async function showPreview(clip) {
    const parts = await clipParts(clip);
    if (!parts) { ctx.toast('Video non trovato nell\'archivio.', 'error'); return; }
    const p = parts[0];
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(p.blob);
    preview.src = previewUrl;
    await new Promise(r => { preview.onloadedmetadata = r; setTimeout(r, 3000); });
    // WebM senza indice: le posizioni sono sull'orologio, si allinea alla fine del file
    let from = p.from, to = p.to;
    if (!p.abs && isFinite(preview.duration)) { to = preview.duration; from = Math.max(0, to - p.len); }
    preview.currentTime = from;
    stopAt = to;
    preview.play().catch(() => {});
    status.textContent = `▶ ${clip.label} · minuto ${fmtTime(clip.vt)}`;
  }

  async function renderList(list, name) {
    const items = [];
    for (const c of list) {
      const parts = await clipParts(c);
      if (parts) items.push({ parts, title: { main: c.label, sub: `minuto ${fmtTime(c.vt)}` }, clip: c });
    }
    return items;
  }

  async function downloadOne(clip) {
    status.textContent = 'Preparo il video (richiede circa la durata della clip)…';
    const [item] = await renderList([clip]);
    if (!item) return;
    const blob = await ctx.render([{ parts: item.parts }], st => { status.textContent = st; });
    ctx.saveBlob(blob, `${slug(clip.label) || 'highlight'}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, true);
    status.textContent = '';
  }

  async function montage(match) {
    const items = await renderList(match.clips);
    if (!items.length) return;
    status.textContent = `Creo il montaggio di ${items.length} azioni (circa ${Math.round(items.reduce((s, i) => s + i.clip.len + 1.5, 0))} s)…`;
    const blob = await ctx.render(items.map(i => ({ parts: i.parts, title: i.title })), st => { status.textContent = st; });
    ctx.saveBlob(blob, `montaggio-${slug(match.title)}-${new Date(match.date).toISOString().slice(0, 10)}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, true);
    status.textContent = '';
  }

  async function zipAll(match) {
    const items = await renderList(match.clips);
    if (!items.length) return;
    const files = [];
    for (let i = 0; i < items.length; i++) {
      status.textContent = `Preparo il video ${i + 1} di ${items.length}…`;
      const blob = await ctx.render([{ parts: items[i].parts }], () => {});
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      files.push({ name: `${String(i + 1).padStart(2, '0')}-${slug(items[i].clip.label) || 'azione'}.${ext}`, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    status.textContent = 'Creo il file ZIP…';
    const z = zip(files);
    ctx.saveBlob(new Blob([z], { type: 'application/zip' }), `highlights-${slug(match.title)}-${new Date(match.date).toISOString().slice(0, 10)}.zip`, true);
    status.textContent = '';
  }

  async function refresh() {
    let matches;
    try { matches = await listMatches(); } catch (e) { body.replaceChildren(el('p', { class: 'warn' }, 'Archivio non disponibile su questo browser: ' + e.message)); return; }
    const u = await usage().catch(() => ({ bytes: 0 }));
    const head = el('p', { class: 'muted small' }, `${matches.reduce((s, m) => s + m.clips.length, 0)} highlight in ${matches.length} partite · spazio usato ${mb(u.bytes)}${u.quota ? ` (disponibile ${mb(u.quota)})` : ''}`);
    if (!matches.length) { body.replaceChildren(head, el('p', { class: 'muted' }, 'Ancora nessun highlight salvato. Attiva il buffer replay e premi ★ Highlight (oppure usa gli highlight automatici dello scouting).')); return; }
    const busy = fn => async () => { try { await fn(); } catch (e) { ctx.toast('Operazione non riuscita: ' + e.message, 'error'); status.textContent = ''; } };
    body.replaceChildren(head, ...matches.map(m => el('section', { class: 'card archive-match' },
      el('div', { class: 'card-head' },
        el('h3', {}, `${m.title} · ${new Date(m.date).toLocaleDateString('it-IT')}`),
        el('span', { class: 'muted small' }, `${m.clips.length} azioni`)),
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'small-btn', onclick: busy(() => montage(m)) }, '🎬 Montaggio'),
        el('button', { type: 'button', class: 'small-btn', onclick: busy(() => zipAll(m)) }, '🗜 ZIP di tutti i video'),
        el('button', { type: 'button', class: 'small-btn danger', onclick: busy(async () => { if (confirm(`Eliminare tutti gli highlight di «${m.title}»?`)) { await deleteMatch(m.id); refresh(); } }) }, '🗑 Elimina partita')),
      el('ul', { class: 'list' }, m.clips.map(c => el('li', {},
        el('span', { class: 'ico' }, c.auto ? '⚡' : '★'),
        el('span', { class: 'name', onclick: busy(() => showPreview(c)) }, c.label, el('div', { class: 'muted small' }, `minuto ${fmtTime(c.vt)} · ${Math.round(c.len)} s`)),
        el('button', { type: 'button', title: 'Rivedi', onclick: busy(() => showPreview(c)) }, '👁'),
        el('button', { type: 'button', title: 'Manda in onda', onclick: busy(async () => { const p = await clipParts(c); if (p) { ctx.playOnAir(p); ctx.toast('Highlight in onda'); } }) }, '📺'),
        el('button', { type: 'button', title: 'Scarica', onclick: busy(() => downloadOne(c)) }, '⬇'),
        el('button', { type: 'button', title: 'Elimina', onclick: busy(async () => { await deleteClip(c.id); refresh(); }) }, '✕')))))));
  }
  refresh();
}
