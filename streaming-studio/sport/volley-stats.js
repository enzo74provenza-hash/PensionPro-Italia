// Statistiche e analisi dello scouting di pallavolo.
import { EVALS, other, playerName, SKILLS, fmtTime } from './volley-model.js';

const pct = (a, b) => (b ? a / b : null);
export const fmtPct = v => (v === null || v === undefined ? '–' : `${Math.round(v * 100)}%`);

function scoutEvents(m, d, { team, set } = {}) {
  return m.events.filter(e => !e._ignored && SKILLS[e.skill]
    && (team ? e.team === team : true)
    && (set === undefined || set === null || set === 'all' ? true : e._set === Number(set)));
}

const keyOf = e => (e.player === null || e.player === undefined || e.player === '' ? 'nd' : String(e.player));

function count(list, skill, ev) {
  return list.filter(e => e.skill === skill && (ev ? ev.includes(e.eval) : true)).length;
}

// ---------------------------------------------------------------- tabellino

export function boxScore(m, d, team, set = 'all') {
  const evs = scoutEvents(m, d, { team, set });
  const byPlayer = new Map();
  for (const e of evs) {
    const k = keyOf(e);
    if (!byPlayer.has(k)) byPlayer.set(k, []);
    byPlayer.get(k).push(e);
  }
  const row = (label, list, number = null) => {
    const ace = count(list, 'S', '#');
    const errB = count(list, 'S', '=');
    const attP = count(list, 'A', '#');
    const errA = count(list, 'A', '=');
    const murati = count(list, 'A', '/');
    const muri = count(list, 'B', '#');
    const totA = count(list, 'A');
    return {
      label, number,
      battute: count(list, 'S'), ace, errB,
      ricezioni: count(list, 'R'), errR: count(list, 'R', '='),
      attacchi: totA, attP, errA, murati, killPct: pct(attP, totA), effA: pct(attP - errA - murati, totA),
      muri,
      punti: ace + attP + muri,
      errori: errB + errA + count(list, 'R', '=') + count(list, 'E', '=') + count(list, 'D', '=') + count(list, 'B', '/='),
    };
  };
  const roster = new Map(m[team].players.map(p => [String(p.number), p]));
  const keys = [...byPlayer.keys()].sort((a, b) => (a === 'nd') - (b === 'nd') || Number(a) - Number(b));
  const rows = keys.map(k => row(k === 'nd' ? 'N. non leggibile' : playerName(m, team, k), byPlayer.get(k), k === 'nd' ? null : Number(k)));
  // Giocatori a referto senza azioni registrate.
  for (const [num, p] of roster) if (!byPlayer.has(num)) rows.push(row(playerName(m, team, num), [], Number(num)));
  rows.sort((a, b) => (a.number === null) - (b.number === null) || (a.number ?? 0) - (b.number ?? 0));
  return { rows, total: row('Totale squadra', evs) };
}

// ---------------------------------------------------------------- ricezione / battuta / attacco

function evalBreakdown(list) {
  const o = { tot: list.length };
  for (const v of EVALS) o[v] = list.filter(e => e.eval === v).length;
  return o;
}

export function receptionAnalysis(m, d, team, set = 'all') {
  const evs = scoutEvents(m, d, { team, set }).filter(e => e.skill === 'R');
  const rowOf = (label, list) => {
    const b = evalBreakdown(list);
    return { label, ...b, posPct: pct(b['#'] + b['+'], b.tot), prfPct: pct(b['#'], b.tot), errPct: pct(b['='], b.tot), negPct: pct(b['-'] + b['/'] + b['='], b.tot) };
  };
  const groups = groupBy(evs, keyOf);
  const players = [...groups].map(([k, l]) => rowOf(k === 'nd' ? 'N. non leggibile' : playerName(m, team, k), l));
  const zones = zoneStats(evs, e => e.zone, l => ({ posPct: pct(l.filter(e => '#+'.includes(e.eval)).length, l.length) }));
  return { players, total: rowOf('Totale', evs), zones };
}

export function serveAnalysis(m, d, team, set = 'all') {
  const evs = scoutEvents(m, d, { team, set }).filter(e => e.skill === 'S');
  const rowOf = (label, list) => {
    const b = evalBreakdown(list);
    return { label, ...b, acePct: pct(b['#'], b.tot), errPct: pct(b['='], b.tot), eff: pct(b['#'] + b['+'] * 0.5 - b['='], b.tot) };
  };
  const players = [...groupBy(evs, keyOf)].map(([k, l]) => rowOf(k === 'nd' ? 'N. non leggibile' : playerName(m, team, k), l));
  const zones = zoneStats(evs, e => e.zone, l => ({ acePct: pct(l.filter(e => e.eval === '#').length, l.length) }));
  return { players, total: rowOf('Totale', evs), zones };
}

export function attackAnalysis(m, d, team, set = 'all') {
  const evs = scoutEvents(m, d, { team, set }).filter(e => e.skill === 'A');
  const rowOf = (label, list) => {
    const b = evalBreakdown(list);
    return { label, ...b, killPct: pct(b['#'], b.tot), errPct: pct(b['='] + b['/'], b.tot), eff: pct(b['#'] - b['='] - b['/'], b.tot) };
  };
  const players = [...groupBy(evs, keyOf)].map(([k, l]) => rowOf(k === 'nd' ? 'N. non leggibile' : playerName(m, team, k), l));
  const fromZones = zoneStats(evs, e => e.zone, l => ({ killPct: pct(l.filter(e => e.eval === '#').length, l.length), eff: pct(l.filter(e => e.eval === '#').length - l.filter(e => '=/'.includes(e.eval)).length, l.length) }));
  const toZones = zoneStats(evs, e => e.zoneTo, l => ({ killPct: pct(l.filter(e => e.eval === '#').length, l.length) }));

  // Attacco in base alla qualità della ricezione nella stessa azione (cambio palla).
  const byRec = {};
  for (const q of ['#', '+', '!', '-']) byRec[q] = [];
  byRec.free = [];
  for (const r of d.rallies) {
    const rec = r.events.find(e => e.skill === 'R' && e.team === team);
    const att = r.events.find(e => e.skill === 'A' && e.team === team);
    if (!att || (set !== 'all' && r.set !== Number(set))) continue;
    if (rec && byRec[rec.eval]) byRec[rec.eval].push(att);
    else if (!rec && r.serving === team) byRec.free.push(att); // contrattacco
  }
  const afterReception = Object.entries(byRec).map(([q, l]) => rowOf(q === 'free' ? 'Contrattacco (in break)' : `Dopo ricezione ${q}`, l));
  return { players, total: rowOf('Totale', evs), fromZones, toZones, afterReception };
}

function groupBy(list, fn) {
  const m = new Map();
  for (const x of list) { const k = fn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
}

function zoneStats(list, zoneFn, extra) {
  const withZone = list.filter(e => zoneFn(e));
  const out = {};
  for (let z = 1; z <= 6; z++) {
    const l = withZone.filter(e => Number(zoneFn(e)) === z);
    out[z] = { n: l.length, share: pct(l.length, withZone.length), ...extra(l) };
  }
  out.totalWithZone = withZone.length;
  return out;
}

// ---------------------------------------------------------------- cambio palla / break per rotazione

export function rotationAnalysis(m, d, team, set = 'all') {
  const rows = [];
  for (const r of [1, 6, 5, 4, 3, 2]) {
    const rec = d.rallies.filter(x => x.serving !== team && x.rot[team] === r && (set === 'all' || x.set === Number(set)));
    const srv = d.rallies.filter(x => x.serving === team && x.rot[team] === r && (set === 'all' || x.set === Number(set)));
    const so = rec.filter(x => x.winner === team).length;
    const bp = srv.filter(x => x.winner === team).length;
    rows.push({ rot: `P${r}`, rotN: r, ricezione: rec.length, cambiPalla: so, soPct: pct(so, rec.length), battuta: srv.length, break: bp, bpPct: pct(bp, srv.length), saldo: so + bp - (rec.length - so) - (srv.length - bp) });
  }
  const allRec = d.rallies.filter(x => x.serving !== team && (set === 'all' || x.set === Number(set)));
  const allSrv = d.rallies.filter(x => x.serving === team && (set === 'all' || x.set === Number(set)));
  const so = allRec.filter(x => x.winner === team).length;
  const bp = allSrv.filter(x => x.winner === team).length;

  // Cambio palla in base alla qualità della ricezione.
  const byQuality = ['#', '+', '!', '-', '/'].map(q => {
    const l = allRec.filter(x => x.events.some(e => e.skill === 'R' && e.team === team && e.eval === q));
    const w = l.filter(x => x.winner === team).length;
    return { label: `Ricezione ${q}`, azioni: l.length, vinte: w, soPct: pct(w, l.length) };
  });

  // Cambio palla contro i singoli battitori avversari (se scoutati).
  const opp = other(team);
  const byServer = [...groupBy(allRec.filter(x => x.events.some(e => e.skill === 'S' && e.team === opp)),
    x => keyOf(x.events.find(e => e.skill === 'S' && e.team === opp)))].map(([k, l]) => {
    const w = l.filter(x => x.winner === team).length;
    return { label: k === 'nd' ? 'Battitore n.d.' : playerName(m, opp, k), azioni: l.length, vinte: w, soPct: pct(w, l.length) };
  }).sort((a, b) => (a.soPct ?? 1) - (b.soPct ?? 1));

  return {
    rows,
    total: { ricezione: allRec.length, cambiPalla: so, soPct: pct(so, allRec.length), battuta: allSrv.length, break: bp, bpPct: pct(bp, allSrv.length) },
    byQuality, byServer,
  };
}

// Zone in cui l'avversario attacca/batte di più sul nostro campo.
export function opponentTargets(m, d, team, set = 'all') {
  const opp = other(team);
  const atk = scoutEvents(m, d, { team: opp, set }).filter(e => e.skill === 'A');
  const srv = scoutEvents(m, d, { team: opp, set }).filter(e => e.skill === 'S');
  return {
    attack: zoneStats(atk, e => e.zoneTo, l => ({ killPct: pct(l.filter(e => e.eval === '#').length, l.length) })),
    serve: zoneStats(srv, e => e.zone, l => ({ acePct: pct(l.filter(e => e.eval === '#').length, l.length) })),
  };
}

// ---------------------------------------------------------------- per set

export function setSummary(m, d) {
  return d.sets.map((s, i) => {
    const t = team => boxScore(m, d, team, i).total;
    const h = t('home'), a = t('away');
    return { set: i + 1, home: s.home, away: s.away, winner: s.winner, hAce: h.ace, hErrB: h.errB, hAttP: h.attP, hErrA: h.errA, hMuri: h.muri, aAce: a.ace, aErrB: a.errB, aAttP: a.attP, aErrA: a.errA, aMuri: a.muri };
  });
}

// Azioni chiave con minutaggio (punti diretti, errori, note).
export function keyMoments(m, d) {
  const list = [];
  for (const e of m.events) {
    if (e._ignored || !e._point || !SKILLS[e.skill]) continue;
    if (e.eval === '#' || e.eval === '=' || e.eval === '/') {
      list.push({ vt: e.vt, set: e._set + 1, score: `${e._score.home}-${e._score.away}`, text: `${m[e.team].short} ${playerName(m, e.team, e.player)} ${SKILLS[e.skill]} ${e.eval}`, point: e._point });
    }
  }
  return list;
}

// ---------------------------------------------------------------- indicazioni

export function suggestions(m, d, team = 'home') {
  const out = [];
  const name = m[team].name;
  const opp = other(team);
  const rec = receptionAnalysis(m, d, team).total;
  const atk = attackAnalysis(m, d, team);
  const srv = serveAnalysis(m, d, team).total;
  const rot = rotationAnalysis(m, d, team);
  const tgt = opponentTargets(m, d, team);

  if (rec.tot >= 10) {
    if (rec.posPct < 0.45) out.push({ area: 'Ricezione', text: `Ricezione positiva solo al ${fmtPct(rec.posPct)} (${rec.tot} ricezioni): dedicare lavoro specifico alla ricezione sulla battuta ${tgtServeHint(tgt)}.` });
    if (rec.errPct >= 0.1) out.push({ area: 'Ricezione', text: `${rec['=']} ace subiti (${fmtPct(rec.errPct)}): rivedere posizionamento e comunicazione in seconda linea.` });
    const weak = receptionAnalysis(m, d, team).players.filter(p => p.tot >= 6 && p.posPct < 0.35);
    for (const p of weak) out.push({ area: 'Ricezione', text: `${p.label}: positività ${fmtPct(p.posPct)} su ${p.tot}. Valutare protezione in ricezione o lavoro individuale.` });
  }
  if (atk.total.tot >= 10) {
    if (atk.total.eff < 0.2) out.push({ area: 'Attacco', text: `Efficienza d'attacco bassa (${fmtPct(atk.total.eff)}): lavorare sulle soluzioni contro muro schierato e sulla gestione della palla staccata.` });
    const neg = atk.afterReception.find(r => r.label === 'Dopo ricezione -');
    if (neg && neg.tot >= 4 && neg.killPct < 0.25) out.push({ area: 'Cambio palla', text: `Su ricezione negativa l'attacco chiude solo il ${fmtPct(neg.killPct)}: allenare la palla alta in banda e il pallonetto/mani-out.` });
    const zones = Object.entries(atk.fromZones).filter(([z, v]) => Number(z) && v.n >= 4).sort((a, b) => (a[1].eff ?? 0) - (b[1].eff ?? 0));
    if (zones.length && zones[0][1].eff < 0.1) out.push({ area: 'Attacco', text: `Attacco da zona ${zones[0][0]} poco efficace (eff. ${fmtPct(zones[0][1].eff)} su ${zones[0][1].n}).` });
  }
  if (srv.tot >= 10) {
    if (srv.errPct > 0.15) out.push({ area: 'Battuta', text: `Errori in battuta al ${fmtPct(srv.errPct)} (${srv['=']} su ${srv.tot}): lavorare sulla continuità prima di aumentare il rischio.` });
    if (srv.acePct < 0.04 && srv.errPct < 0.08) out.push({ area: 'Battuta', text: 'Battuta poco incisiva: si può alzare il rischio su bersagli precisi.' });
  }
  const badRot = rot.rows.filter(r => r.ricezione >= 5 && r.soPct !== null && r.soPct < 0.45).sort((a, b) => a.soPct - b.soPct);
  for (const r of badRot) out.push({ area: 'Rotazioni', text: `Cambio palla in difficoltà in ${r.rot}: ${fmtPct(r.soPct)} (${r.cambiPalla}/${r.ricezione}). Provare soluzioni alternative in quella rotazione (sistema di ricezione, primo tempo, pipe).` });
  const weakBreak = rot.rows.filter(r => r.battuta >= 5 && r.bpPct !== null && r.bpPct < 0.3);
  for (const r of weakBreak) out.push({ area: 'Rotazioni', text: `Pochi break-point in ${r.rot} (${fmtPct(r.bpPct)}): curare battuta e muro-difesa in quella rotazione.` });
  const hardServer = rot.byServer.find(s => s.azioni >= 5 && s.soPct < 0.45);
  if (hardServer) out.push({ area: 'Prossima partita', text: `Il battitore ${hardServer.label} (${m[opp].name}) ci ha messo in difficoltà: cambio palla ${fmtPct(hardServer.soPct)}. Preparare la ricezione sulla sua battuta.` });
  const at = Object.entries(tgt.attack).filter(([z]) => Number(z)).sort((a, b) => b[1].n - a[1].n);
  if (tgt.attack.totalWithZone >= 8 && at[0][1].share >= 0.3) out.push({ area: 'Muro-difesa', text: `L'avversario indirizza il ${fmtPct(at[0][1].share)} degli attacchi in zona ${at[0][0]}: rinforzare la copertura difensiva di quella zona.` });
  const notes = m.notes.filter(n => n.category === 'Zona scoperta' || n.category === 'Rotazione in difficoltà');
  if (notes.length) out.push({ area: 'Video', text: `Rivedere nel video le ${notes.length} annotazioni tattiche (zone scoperte / rotazioni in difficoltà) ai minuti indicati: ${notes.slice(0, 6).map(n => fmtTime(n.vt)).join(', ')}${notes.length > 6 ? '…' : ''}.` });
  if (!out.length) out.push({ area: 'Generale', text: `Dati ancora insufficienti per indicazioni affidabili su ${name}: servono più azioni scoutate (almeno 10 per fondamentale).` });
  return out;
}

function tgtServeHint(tgt) {
  const z = Object.entries(tgt.serve).filter(([k]) => Number(k)).sort((a, b) => b[1].n - a[1].n)[0];
  return z && z[1].n >= 3 ? `in zona ${z[0]} (la più cercata dall'avversario)` : 'avversaria';
}
