// Modello della partita di pallavolo: eventi di scouting, punteggio, rotazioni.
// Punteggio, set, battuta e rotazioni NON vengono salvati: si ricalcolano sempre
// dagli eventi (così "Annulla" e le correzioni sono sempre coerenti).

export const SKILLS = {
  S: 'Battuta', R: 'Ricezione', E: 'Alzata', A: 'Attacco', B: 'Muro', D: 'Difesa',
};
export const SKILL_ORDER = ['S', 'R', 'E', 'A', 'B', 'D'];
export const EVALS = ['#', '+', '!', '-', '/', '='];

export const EVAL_LABELS = {
  S: { '#': 'Ace', '+': 'Positiva', '!': 'Media', '-': 'Facile', '/': 'Ritorno diretto', '=': 'Errore' },
  R: { '#': 'Perfetta', '+': 'Positiva', '!': 'Staccata', '-': 'Negativa', '/': 'Ribaltata', '=': 'Errore (ace)' },
  E: { '#': 'Perfetta', '+': 'Buona', '!': 'Media', '-': 'Scarsa', '/': 'Ribaltata', '=': 'Errore' },
  A: { '#': 'Punto', '+': 'Positivo', '!': 'Rigiocato', '-': 'Difeso', '/': 'Murato', '=': 'Errore' },
  B: { '#': 'Punto', '+': 'Positivo', '!': 'Rigiocato', '-': 'Toccato', '/': 'Invasione', '=': 'Mani out' },
  D: { '#': 'Perfetta', '+': 'Positiva', '!': 'Rigiocabile', '-': 'Scarsa', '/': 'Ribaltata', '=': 'Errore' },
};

export const NOTE_CATEGORIES = [
  'Rotazione in difficoltà', 'Zona scoperta', 'Errore tattico', 'Cambio palla mancato', 'Punto chiave', 'Altro',
];

// Zone del campo (vista dal proprio campo, rete in alto): 4 3 2 / 5 6 1
export const ZONE_LAYOUT = [[4, 3, 2], [5, 6, 1]];

export const other = team => (team === 'home' ? 'away' : 'home');
export const nextRot = r => (r === 1 ? 6 : r - 1); // P1 → P6 → P5 → … → P2 → P1

const uid = () => Math.random().toString(36).slice(2, 10);

export function newMatch() {
  return {
    id: uid(),
    created: Date.now(),
    title: '',
    home: { name: 'Casa', short: 'CAS', color: '#1f6feb', players: [], logo: '', coach: '' },
    away: { name: 'Ospiti', short: 'OSP', color: '#d1242f', players: [], logo: '', coach: '' },
    // Formazione iniziale: numeri di maglia nelle posizioni 1–6 (zona 1 = battitore) e libero.
    lineup: { home: { pos: ['', '', '', '', '', ''], libero: '' }, away: { pos: ['', '', '', '', '', ''], libero: '' } },
    rules: { bestOf: 5, setPoints: 25, tiePoints: 15 },
    setConfig: [{ firstServe: 'home', rot: { home: 1, away: 1 } }],
    events: [],
    notes: [],
    autoHighlights: true,
  };
}

// Configurazione di inizio set (battuta iniziale e rotazioni di partenza).
export function setCfg(m, i) {
  const c = m.setConfig[i];
  if (c) return c;
  const first = m.setConfig[0]?.firstServe || 'home';
  return { firstServe: i % 2 === 0 ? first : other(first), rot: { home: 1, away: 1 } };
}

// Chi guadagna il punto con questo evento (null se l'azione continua).
export function pointFor(ev) {
  const opp = other(ev.team);
  switch (ev.skill) {
    case 'S': return ev.eval === '#' ? ev.team : ev.eval === '=' ? opp : null;
    case 'R': return ev.eval === '=' ? opp : null;
    case 'A': return ev.eval === '#' ? ev.team : (ev.eval === '=' || ev.eval === '/') ? opp : null;
    case 'B': return ev.eval === '#' ? ev.team : (ev.eval === '=' || ev.eval === '/') ? opp : null;
    case 'E': case 'D': return ev.eval === '=' ? opp : null;
    case 'P': return ev.team; // punto assegnato a mano (es. errore avversario generico)
    default: return null;
  }
}

// Coppie di eventi che descrivono lo stesso punto visto dalle due squadre
// (es. ace + errore in ricezione): il punto si conta una volta sola.
const PAIRS = [['S#', 'R='], ['A/', 'B#'], ['A#', 'B='], ['A#', 'D=']];
function sameRallyPair(a, b) {
  if (!a || a.team === b.team) return false;
  const x = a.skill + a.eval, y = b.skill + b.eval;
  return PAIRS.some(([p, q]) => (x === p && y === q) || (x === q && y === p));
}

// Ricostruisce tutto lo stato della partita dagli eventi.
export function derive(m) {
  const { bestOf, setPoints, tiePoints } = m.rules;
  const toWin = Math.ceil(bestOf / 2);
  const sets = [];
  const rallies = [];
  const won = { home: 0, away: 0 };
  let si = 0;
  let cfg = setCfg(m, 0);
  let score = { home: 0, away: 0 };
  let serving = cfg.firstServe;
  let rot = { ...cfg.rot };
  let timeouts = { home: 0, away: 0 };
  let over = false;
  let prev = null;
  let prevPoint = null;
  const newRally = () => ({ index: rallies.length, set: si, serving, rot: { ...rot }, score: { ...score }, events: [], winner: null });
  let rally = newRally();

  for (const ev of m.events) {
    ev._set = si;
    ev._score = { ...score };
    ev._serving = serving;
    ev._rot = { ...rot };
    ev._rally = rally.index;
    ev._point = null;
    ev._linked = false;
    if (over) { ev._ignored = true; continue; }
    ev._ignored = false;

    if (ev.skill === 'T') { timeouts[ev.team]++; continue; }
    if (ev.skill === 'X') { // correzione manuale della rotazione
      rot[ev.team] = Number(ev.eval) || 1;
      rally.rot = { ...rot };
      continue;
    }

    let p = pointFor(ev);
    // Secondo evento della stessa azione (punto già assegnato dall'evento precedente).
    if (sameRallyPair(prev, ev) && prevPoint && prevPoint === pointFor(ev)) {
      const last = rallies[rallies.length - 1];
      if (last) { last.events.push(ev); ev._rally = last.index; ev._set = last.set; ev._score = { ...last.score }; ev._serving = last.serving; ev._rot = { ...last.rot }; }
      ev._linked = true;
      prev = ev; prevPoint = null;
      continue;
    }
    rally.events.push(ev);
    prev = ev;
    prevPoint = p;
    if (!p) continue;

    ev._point = p;
    score[p]++;
    rally.winner = p;
    rallies.push(rally);
    if (p !== serving) { rot[p] = nextRot(rot[p]); serving = p; } // cambio palla: chi riconquista la battuta ruota

    const target = si === bestOf - 1 ? tiePoints : setPoints;
    if (score[p] >= target && score[p] - score[other(p)] >= 2) {
      sets.push({ home: score.home, away: score.away, winner: p, timeouts });
      won[p]++;
      if (won[p] >= toWin) { over = true; rally = newRally(); continue; }
      si++;
      cfg = setCfg(m, si);
      score = { home: 0, away: 0 };
      serving = cfg.firstServe;
      rot = { ...cfg.rot };
      timeouts = { home: 0, away: 0 };
    }
    rally = newRally();
  }

  return {
    sets, won, current: si, score, serving, rot, timeouts, over, rallies,
    winner: over ? (won.home > won.away ? 'home' : 'away') : null,
  };
}

export function playerName(m, team, number) {
  if (number === null || number === undefined || number === '') return 'n.d.';
  const p = m[team].players.find(x => String(x.number) === String(number));
  return p?.name ? `#${number} ${p.name}` : `#${number}`;
}

export function describeEvent(m, ev) {
  const team = m[ev.team]?.short || ev.team;
  if (ev.skill === 'T') return `${team}: time-out`;
  if (ev.skill === 'X') return `${team}: rotazione corretta in P${ev.eval}`;
  if (ev.skill === 'P') return `${team}: punto${ev.text ? ' (' + ev.text + ')' : ''}`;
  const z = ev.zone ? ` z${ev.zone}${ev.zoneTo ? '→' + ev.zoneTo : ''}` : '';
  return `${team} ${playerName(m, ev.team, ev.player)} · ${SKILLS[ev.skill]} ${ev.eval} ${EVAL_LABELS[ev.skill][ev.eval]}${z}`;
}

export function fmtTime(sec) {
  if (sec === null || sec === undefined || !isFinite(sec)) return '--:--';
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  const p = n => String(n).padStart(2, '0');
  return h ? `${h}:${p(mm)}:${p(ss)}` : `${p(mm)}:${p(ss)}`;
}
