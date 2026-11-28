// Grafiche di pallavolo disegnate sul canvas: tabellone (due stili), formazione e
// risultato finale. Le stesse funzioni servono per la diretta e per le immagini PNG.

const logoCache = new Map(); // url -> { img, ok }

// Restituisce il logo se già caricato, altrimenti avvia il caricamento (null intanto).
export function getLogo(url) {
  if (!url) return null;
  let e = logoCache.get(url);
  if (!e) {
    const img = new Image();
    if (!url.startsWith('data:')) img.crossOrigin = 'anonymous';
    e = { img, ok: false };
    img.onload = () => { e.ok = true; };
    img.src = url;
    logoCache.set(url, e);
  }
  return e.ok ? e.img : null;
}

// Attende il caricamento dei loghi (per le immagini PNG da scaricare).
export async function preloadLogos(urls) {
  await Promise.all(urls.filter(Boolean).map(u => new Promise(res => {
    getLogo(u);
    const e = logoCache.get(u);
    if (e.ok) return res();
    e.img.addEventListener('load', res, { once: true });
    e.img.addEventListener('error', res, { once: true });
    setTimeout(res, 4000);
  })));
}

function roundRect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function shade(hex, amt) {
  const n = parseInt((hex || '#888888').slice(1), 16);
  const c = v => Math.max(0, Math.min(255, v + amt));
  return `rgb(${c(n >> 16)}, ${c((n >> 8) & 255)}, ${c(n & 255)})`;
}

// Logo della squadra dentro un cerchio/quadrato; se manca, cerchio colorato con la sigla.
export function drawLogo(g, team, cx, cy, size) {
  const img = getLogo(team.logo);
  if (img) {
    const k = Math.min(size / img.naturalWidth, size / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    g.drawImage(img, cx - w / 2, cy - h / 2, w, h);
    return;
  }
  g.fillStyle = team.color;
  g.beginPath();
  g.arc(cx, cy, size / 2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.font = `800 ${size * 0.34}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText((team.short || team.name || '?').slice(0, 3).toUpperCase(), cx, cy + size * 0.02);
}

function fitText(g, text, maxW, weight, size, min = 8) {
  let s = size;
  g.font = `${weight} ${s}px system-ui, sans-serif`;
  while (s > min && g.measureText(text).width > maxW) {
    s -= 1;
    g.font = `${weight} ${s}px system-ui, sans-serif`;
  }
  return s;
}

// ---------------------------------------------------------------- tabellone a barra

// Disegna il tabellone stile "barra" largo `w`; restituisce l'altezza usata.
export function drawScoreBar(g, x, y, w, m, d, { size = 40, showSets = true, showLogos = true, bg = '#0d1117' } = {}) {
  const fs = size, H = fs * 1.9, half = w / 2;
  const center = fs * 4.2; // riquadro centrale con punti
  g.fillStyle = bg;
  roundRect(g, x, y, w, H, fs * 0.3);
  g.fill();
  const side = (team, dir) => {
    const t = m[team];
    const edge = dir < 0 ? x : x + w;
    const inner = x + half + dir * center / 2; // bordo del riquadro centrale, dal lato della squadra
    // fascia colore squadra
    g.fillStyle = t.color;
    g.fillRect(dir < 0 ? x + fs * 0.25 : x + w - fs * 0.45, y + H * 0.2, fs * 0.2, H * 0.6);
    let cursor = edge - dir * fs * 0.7;
    if (showLogos) {
      drawLogo(g, t, cursor - dir * fs * 0.6, y + H / 2, fs * 1.25);
      cursor -= dir * fs * 1.4;
    }
    // set vinti (vicino al centro)
    g.font = `800 ${fs * 0.9}px system-ui, sans-serif`;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    const setsX = inner + dir * fs * 0.75;
    g.fillStyle = shade(t.color, 60);
    roundRect(g, setsX - fs * 0.55, y + H * 0.22, fs * 1.1, H * 0.56, fs * 0.15);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(String(d.won[team]), setsX, y + H / 2);
    // nome
    const nameMax = Math.abs(setsX + dir * fs * 1.3 - cursor);
    const ns = fitText(g, t.name, nameMax, 700, fs * 0.85);
    g.font = `700 ${ns}px system-ui, sans-serif`;
    g.textAlign = dir < 0 ? 'left' : 'right';
    g.fillStyle = '#fff';
    g.fillText(t.name, cursor, y + H / 2);
    // battuta
    if (d.serving === team && !d.over) {
      g.fillStyle = '#f5c518';
      g.beginPath();
      g.arc(setsX + dir * fs * 0.95, y + H / 2, fs * 0.16, 0, Math.PI * 2);
      g.fill();
    }
  };
  side('home', -1);
  side('away', 1);
  // centro: punti
  g.fillStyle = '#ffffff';
  roundRect(g, x + half - center / 2, y + H * 0.12, center, H * 0.76, fs * 0.2);
  g.fill();
  g.fillStyle = '#0d1117';
  g.font = `900 ${fs * 1.05}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(`${d.score.home}  -  ${d.score.away}`, x + half, y + H * 0.47);
  g.font = `700 ${fs * 0.32}px system-ui, sans-serif`;
  g.fillStyle = '#56607a';
  g.fillText(d.over ? 'FINALE' : `SET ${d.current + 1}`, x + half, y + H * 0.8);
  let total = H;
  if (showSets && d.sets.length) {
    const chipH = fs * 0.8, chipW = fs * 2.1, gap = fs * 0.2;
    const cw = d.sets.length * chipW + (d.sets.length - 1) * gap;
    let cx = x + half - cw / 2;
    const cy = y + H + fs * 0.15;
    g.font = `700 ${fs * 0.42}px system-ui, sans-serif`;
    for (const s of d.sets) {
      g.fillStyle = 'rgba(13,17,23,.88)';
      roundRect(g, cx, cy, chipW, chipH, fs * 0.15);
      g.fill();
      g.fillStyle = '#e8eaf0';
      g.fillText(`${s.home}-${s.away}`, cx + chipW / 2, cy + chipH / 2);
      cx += chipW + gap;
    }
    total += fs * 0.15 + chipH;
  }
  return total;
}

// ---------------------------------------------------------------- risultato finale

export function drawResultCard(g, x, y, w, h, m, d, { title = '', subtitle = '', background = true } = {}) {
  // Formato quasi quadrato (es. immagine per i social): si scala sulla larghezza.
  const s = h > w * 0.75 ? w / 1400 : Math.min(w / 1920, h / 1080);
  if (background) {
    const grad = g.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, shade(m.home.color, -90));
    grad.addColorStop(0.5, '#0b0e15');
    grad.addColorStop(1, shade(m.away.color, -90));
    g.fillStyle = grad;
    roundRect(g, x, y, w, h, 28 * s);
    g.fill();
  }
  const cx = x + w / 2;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const heading = title || (d.over ? 'RISULTATO FINALE' : d.sets.length ? `FINE ${d.sets.length}° SET` : 'PUNTEGGIO');
  g.fillStyle = '#ffd27a';
  g.font = `800 ${64 * s}px system-ui, sans-serif`;
  g.fillText(heading, cx, y + h * 0.13);
  if (subtitle || m.title) {
    g.fillStyle = '#c9d3ff';
    g.font = `500 ${38 * s}px system-ui, sans-serif`;
    g.fillText(subtitle || m.title, cx, y + h * 0.21);
  }
  // squadre
  const rowY = y + h * 0.47;
  const logo = (h > w * 0.75 ? 250 : 300) * s;
  const team = (key, tx) => {
    const t = m[key];
    const win = d.over && d.winner === key;
    drawLogo(g, t, tx, rowY - 30 * s, logo);
    const ns = fitText(g, t.name, w * 0.3, 800, 54 * s);
    g.font = `800 ${ns}px system-ui, sans-serif`;
    g.fillStyle = win ? '#ffffff' : '#d5dbe8';
    g.fillText(t.name, tx, rowY + logo / 2 + 34 * s);
    g.fillStyle = t.color;
    g.fillRect(tx - 90 * s, rowY + logo / 2 + 70 * s, 180 * s, 8 * s);
  };
  team('home', x + w * 0.2);
  team('away', x + w * 0.8);
  // set vinti
  g.font = `900 ${230 * s}px system-ui, sans-serif`;
  g.fillStyle = '#ffffff';
  g.fillText(`${d.won.home}`, cx - 170 * s, rowY - 20 * s);
  g.fillText(`${d.won.away}`, cx + 170 * s, rowY - 20 * s);
  g.fillStyle = '#7f8aa3';
  g.fillText('-', cx, rowY - 30 * s);
  // parziali
  const sets = d.sets.length ? d.sets : [];
  if (sets.length) {
    const chipW = 190 * s, chipH = 96 * s, gap = 22 * s;
    const total = sets.length * chipW + (sets.length - 1) * gap;
    let px = cx - total / 2;
    const py = y + h * 0.78;
    sets.forEach((st, i) => {
      g.fillStyle = 'rgba(255,255,255,.08)';
      roundRect(g, px, py, chipW, chipH, 16 * s);
      g.fill();
      g.fillStyle = st.winner === 'home' ? m.home.color : m.away.color;
      g.fillRect(px, py + chipH - 8 * s, chipW, 8 * s);
      g.fillStyle = '#9aa4ba';
      g.font = `600 ${24 * s}px system-ui, sans-serif`;
      g.fillText(`${i + 1}° SET`, px + chipW / 2, py + 24 * s);
      g.fillStyle = '#ffffff';
      g.font = `800 ${40 * s}px system-ui, sans-serif`;
      g.fillText(`${st.home}-${st.away}`, px + chipW / 2, py + 60 * s);
      px += chipW + gap;
    });
  }
  g.fillStyle = '#7f8aa3';
  g.font = `500 ${26 * s}px system-ui, sans-serif`;
  g.fillText(new Date(m.created).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }), cx, y + h * 0.94);
}

// ---------------------------------------------------------------- formazione

export const ROLE_NAMES = { P: 'Palleggiatore', Pal: 'Palleggiatore', S: 'Schiacciatore', Sch: 'Schiacciatore', O: 'Opposto', Opp: 'Opposto', C: 'Centrale', Cen: 'Centrale', L: 'Libero', Lib: 'Libero' };

export function drawLineupCard(g, x, y, w, h, m, teamKey, { title = 'FORMAZIONE', background = true } = {}) {
  const t = m[teamKey];
  const lineup = m.lineup?.[teamKey] || {};
  const find = num => t.players.find(p => String(p.number) === String(num));
  const s = Math.min(w / 1920, h / 1080);
  if (background) {
    const grad = g.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, shade(t.color, -40));
    grad.addColorStop(1, '#0b0e15');
    g.fillStyle = grad;
    roundRect(g, x, y, w, h, 28 * s);
    g.fill();
  }
  // intestazione
  drawLogo(g, t, x + 150 * s, y + 130 * s, 170 * s);
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillStyle = '#ffd27a';
  g.font = `800 ${40 * s}px system-ui, sans-serif`;
  g.fillText(title, x + 270 * s, y + 92 * s);
  const ns = fitText(g, t.name, w - 330 * s, 900, 76 * s);
  g.font = `900 ${ns}px system-ui, sans-serif`;
  g.fillStyle = '#ffffff';
  g.fillText(t.name, x + 270 * s, y + 160 * s);

  const pos = lineup.pos || [];
  const hasLineup = pos.some(Boolean);
  if (hasLineup) {
    // campo: rete in alto, zone 4 3 2 / 5 6 1
    const cw = Math.min(w * 0.62, 1100 * s), chh = cw * 0.62;
    const cxl = x + (w - cw) / 2 - (lineup.libero ? 120 * s : 0), cyt = y + 270 * s;
    g.fillStyle = 'rgba(199,107,44,.28)';
    roundRect(g, cxl, cyt, cw, chh, 12 * s);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,.75)';
    g.lineWidth = 4 * s;
    g.strokeRect(cxl, cyt, cw, chh);
    g.beginPath(); g.moveTo(cxl, cyt + chh / 3); g.lineTo(cxl + cw, cyt + chh / 3); g.stroke(); // linea dei 3 metri
    g.fillStyle = '#ffffff';
    g.fillRect(cxl - 14 * s, cyt - 10 * s, cw + 28 * s, 10 * s); // rete
    const layout = [[4, 3, 2], [5, 6, 1]];
    layout.forEach((row, r) => row.forEach((zone, c) => {
      const num = pos[zone - 1];
      if (!num) return;
      const p = find(num) || { number: num };
      const px = cxl + cw * (c + 0.5) / 3;
      const py = cyt + (r === 0 ? chh * 0.12 : chh * 0.64);
      g.fillStyle = t.color;
      g.beginPath(); g.arc(px, py, 58 * s, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 5 * s; g.stroke();
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.font = `900 ${56 * s}px system-ui, sans-serif`;
      g.fillText(String(p.number), px, py + 2 * s);
      const label = p.name || '';
      const ls = fitText(g, label, cw / 3 - 20 * s, 700, 34 * s);
      g.font = `700 ${ls}px system-ui, sans-serif`;
      g.fillText(label, px, py + 92 * s);
      if (p.role) {
        g.fillStyle = '#d5dbe8';
        g.font = `500 ${22 * s}px system-ui, sans-serif`;
        g.fillText(ROLE_NAMES[p.role] || p.role, px, py + 124 * s);
      }
    }));
    if (lineup.libero) {
      const p = find(lineup.libero) || { number: lineup.libero };
      const lx = cxl + cw + 150 * s, ly = cyt + chh / 2;
      g.fillStyle = '#f5c518';
      g.beginPath(); g.arc(lx, ly, 58 * s, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#111';
      g.textAlign = 'center';
      g.font = `900 ${56 * s}px system-ui, sans-serif`;
      g.fillText(String(p.number), lx, ly + 2 * s);
      g.fillStyle = '#fff';
      g.font = `700 ${32 * s}px system-ui, sans-serif`;
      g.fillText(p.name || '', lx, ly + 92 * s);
      g.fillStyle = '#d5dbe8';
      g.font = `600 ${22 * s}px system-ui, sans-serif`;
      g.fillText('LIBERO', lx, ly - 86 * s);
    }
  } else {
    // senza formazione: elenco dei giocatori a referto
    const list = [...t.players].sort((a, b) => Number(a.number) - Number(b.number));
    const cols = list.length > 8 ? 2 : 1;
    const perCol = Math.ceil(list.length / cols) || 1;
    const rowH = Math.min(70 * s, (h - 340 * s) / perCol);
    g.textAlign = 'left';
    list.forEach((p, i) => {
      const col = Math.floor(i / perCol), row = i % perCol;
      const px = x + 160 * s + col * (w / 2 - 80 * s), py = y + 300 * s + row * rowH;
      g.fillStyle = t.color;
      roundRect(g, px, py - rowH * 0.4, 84 * s, rowH * 0.8, 10 * s);
      g.fill();
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.font = `900 ${rowH * 0.48}px system-ui, sans-serif`;
      g.fillText(String(p.number), px + 42 * s, py);
      g.textAlign = 'left';
      g.font = `700 ${rowH * 0.44}px system-ui, sans-serif`;
      g.fillText(p.name || '', px + 104 * s, py);
      const nameW = g.measureText(p.name || '').width;
      if (p.role) {
        g.fillStyle = '#c9d3ff';
        g.font = `500 ${rowH * 0.32}px system-ui, sans-serif`;
        g.fillText(ROLE_NAMES[p.role] || p.role, px + 104 * s + nameW + 20 * s, py + 2 * s);
      }
    });
    if (!list.length) {
      g.fillStyle = '#c9d3ff';
      g.textAlign = 'center';
      g.font = `600 ${40 * s}px system-ui, sans-serif`;
      g.fillText('Inserisci giocatori e formazione nello Scout → Squadre', x + w / 2, y + h / 2);
    }
  }
  if (t.coach) {
    g.textAlign = 'center';
    g.fillStyle = '#d5dbe8';
    g.font = `600 ${32 * s}px system-ui, sans-serif`;
    g.fillText(`Allenatore: ${t.coach}`, x + w / 2, y + h - 70 * s);
  }
}

// Immagine PNG da scaricare/condividere.
export async function renderPng(drawFn, width, height, logos) {
  await preloadLogos(logos);
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const g = c.getContext('2d');
  g.fillStyle = '#0b0e15';
  g.fillRect(0, 0, width, height);
  drawFn(g, width, height);
  return new Promise(res => c.toBlob(res, 'image/png'));
}
