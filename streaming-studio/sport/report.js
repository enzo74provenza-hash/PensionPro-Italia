// Report finale della partita: Excel (.xlsx) e pagina stampabile (PDF dal browser).
import { buildXlsx } from './xlsx.js';
import { derive, describeEvent, fmtTime, SKILLS, other } from './volley-model.js';
import {
  boxScore, receptionAnalysis, attackAnalysis, serveAnalysis, rotationAnalysis,
  opponentTargets, setSummary, keyMoments, suggestions, fmtPct,
} from './volley-stats.js';

const H = v => ({ v, style: 'header' });
const B = v => ({ v, style: 'bold' });
const P = v => ({ v: v ?? null, style: 'pct' });
const T = v => ({ v, style: 'title' });

function matchTitle(m) {
  return m.title || `${m.home.name} – ${m.away.name}`;
}

function setsLine(d) {
  return d.sets.map(s => `${s.home}-${s.away}`).join(', ');
}

export function buildReportSheets(m, scoutTeam = 'home') {
  const d = derive(m);
  const teams = ['home', 'away'];
  const date = new Date(m.created).toLocaleDateString('it-IT');
  const sheets = [];

  // Riepilogo + indicazioni
  const sum = [
    [T(`Report partita: ${matchTitle(m)}`)],
    [`Data: ${date}`],
    [],
    [H('Squadra'), H('Set vinti'), H('Punti totali')],
    ...teams.map(t => [B(m[t].name), d.won[t], d.rallies.filter(r => r.winner === t).length]),
    [],
    [B('Parziali'), setsLine(d) || '–'],
    [],
    [H('Indicatori'), H(m.home.name), H(m.away.name)],
  ];
  const tot = t => boxScore(m, d, t).total;
  const rot = t => rotationAnalysis(m, d, t).total;
  const rec = t => receptionAnalysis(m, d, t).total;
  const atk = t => attackAnalysis(m, d, t).total;
  const indicator = (label, fn, pct = false) => [label, ...teams.map(t => (pct ? P(fn(t)) : fn(t)))];
  sum.push(
    indicator('Ace', t => tot(t).ace),
    indicator('Errori in battuta', t => tot(t).errB),
    indicator('Attacchi punto', t => tot(t).attP),
    indicator('Errori in attacco', t => tot(t).errA),
    indicator('Attacchi murati', t => tot(t).murati),
    indicator('Muri punto', t => tot(t).muri),
    indicator('Ricezione positiva %', t => rec(t).posPct, true),
    indicator('Ricezione perfetta %', t => rec(t).prfPct, true),
    indicator('Attacco: % punto', t => atk(t).killPct, true),
    indicator('Attacco: efficienza', t => atk(t).eff, true),
    indicator('Cambio palla %', t => rot(t).soPct, true),
    indicator('Break-point %', t => rot(t).bpPct, true),
    [],
    [H('Indicazioni per l\'allenamento e la prossima partita'), H('')],
    ...suggestions(m, d, scoutTeam).map(s => [B(s.area), s.text]),
  );
  sheets.push({ name: 'Riepilogo', rows: sum, widths: [34, 90, 16] });

  // Tabellino per set
  const ss = setSummary(m, d);
  sheets.push({
    name: 'Tabellino per set',
    freezeRow: 2,
    widths: [6, 12, ...Array(10).fill(11)],
    rows: [
      [H(''), H('Punteggio'), H(`${m.home.short} ace`), H(`${m.home.short} err.batt.`), H(`${m.home.short} att.punto`), H(`${m.home.short} err.att.`), H(`${m.home.short} muri`), H(`${m.away.short} ace`), H(`${m.away.short} err.batt.`), H(`${m.away.short} att.punto`), H(`${m.away.short} err.att.`), H(`${m.away.short} muri`)],
      [H('Set')],
      ...ss.map(s => [s.set, `${s.home}-${s.away}`, s.hAce, s.hErrB, s.hAttP, s.hErrA, s.hMuri, s.aAce, s.aErrB, s.aAttP, s.aErrA, s.aMuri]),
    ],
  });

  // Tabellino giocatori (totale e per set) per entrambe le squadre
  for (const t of teams) {
    const rows = [[T(`Tabellino ${m[t].name}`)], []];
    const header = [H('Giocatore'), H('Punti'), H('Battute'), H('Ace'), H('Err. batt.'), H('Ricezioni'), H('Err. ric.'), H('Attacchi'), H('Att. punto'), H('Err. att.'), H('Murati'), H('% punto'), H('Eff. att.'), H('Muri punto')];
    const line = r => [r.label, r.punti, r.battute, r.ace, r.errB, r.ricezioni, r.errR, r.attacchi, r.attP, r.errA, r.murati, P(r.killPct), P(r.effA), r.muri];
    const block = (title, set) => {
      const bs = boxScore(m, d, t, set);
      rows.push([B(title)], header, ...bs.rows.map(line), line(bs.total).map((v, i) => (i === 0 ? B(v) : v)), []);
    };
    block('Partita completa', 'all');
    d.sets.forEach((s, i) => block(`Set ${i + 1} (${s.home}-${s.away})`, i));
    if (!d.over && d.current >= d.sets.length) block(`Set ${d.current + 1} (in corso)`, d.current);
    sheets.push({ name: `Giocatori ${m[t].short}`, rows, widths: [26, ...Array(13).fill(10)] });
  }

  // Ricezione
  const recRows = [[T('Analisi ricezione')], []];
  for (const t of teams) {
    const r = receptionAnalysis(m, d, t);
    recRows.push([B(m[t].name)], [H('Giocatore'), H('Tot'), H('#'), H('+'), H('!'), H('-'), H('/'), H('='), H('Positiva %'), H('Perfetta %'), H('Errori %')]);
    for (const p of [...r.players, r.total]) recRows.push([p.label, p.tot, p['#'], p['+'], p['!'], p['-'], p['/'], p['='], P(p.posPct), P(p.prfPct), P(p.errPct)]);
    recRows.push([], [H('Zona di ricezione'), H('Ricezioni'), H('Quota'), H('Positiva %')]);
    for (let z = 1; z <= 6; z++) recRows.push([`Zona ${z}`, r.zones[z].n, P(r.zones[z].share), P(r.zones[z].posPct)]);
    recRows.push([]);
  }
  sheets.push({ name: 'Ricezione', rows: recRows, widths: [24, 9, 7, 7, 7, 7, 7, 7, 12, 12, 11] });

  // Attacco
  const atkRows = [[T('Analisi attacco')], []];
  for (const t of teams) {
    const a = attackAnalysis(m, d, t);
    atkRows.push([B(m[t].name)], [H('Giocatore'), H('Tot'), H('#'), H('+'), H('!'), H('-'), H('/'), H('='), H('% punto'), H('Errori %'), H('Efficienza')]);
    for (const p of [...a.players, a.total]) atkRows.push([p.label, p.tot, p['#'], p['+'], p['!'], p['-'], p['/'], p['='], P(p.killPct), P(p.errPct), P(p.eff)]);
    atkRows.push([], [H('Situazione'), H('Attacchi'), H('% punto'), H('Efficienza')]);
    for (const r of a.afterReception) atkRows.push([r.label, r.tot, P(r.killPct), P(r.eff)]);
    atkRows.push([], [H('Zona di partenza'), H('Attacchi'), H('Quota'), H('% punto'), H('Efficienza')]);
    for (let z = 1; z <= 6; z++) atkRows.push([`Zona ${z}`, a.fromZones[z].n, P(a.fromZones[z].share), P(a.fromZones[z].killPct), P(a.fromZones[z].eff)]);
    atkRows.push([], [H('Zona di destinazione'), H('Attacchi'), H('Quota'), H('% punto')]);
    for (let z = 1; z <= 6; z++) atkRows.push([`Zona ${z}`, a.toZones[z].n, P(a.toZones[z].share), P(a.toZones[z].killPct)]);
    atkRows.push([]);
  }
  sheets.push({ name: 'Attacco', rows: atkRows, widths: [26, 9, 7, 7, 7, 7, 7, 7, 10, 10, 11] });

  // Battuta
  const srvRows = [[T('Analisi battuta')], []];
  for (const t of teams) {
    const s = serveAnalysis(m, d, t);
    srvRows.push([B(m[t].name)], [H('Giocatore'), H('Tot'), H('#'), H('+'), H('!'), H('-'), H('/'), H('='), H('Ace %'), H('Errori %')]);
    for (const p of [...s.players, s.total]) srvRows.push([p.label, p.tot, p['#'], p['+'], p['!'], p['-'], p['/'], p['='], P(p.acePct), P(p.errPct)]);
    srvRows.push([], [H('Zona bersaglio'), H('Battute'), H('Quota'), H('Ace %')]);
    for (let z = 1; z <= 6; z++) srvRows.push([`Zona ${z}`, s.zones[z].n, P(s.zones[z].share), P(s.zones[z].acePct)]);
    srvRows.push([]);
  }
  sheets.push({ name: 'Battuta', rows: srvRows, widths: [24, 9, 7, 7, 7, 7, 7, 7, 10, 10] });

  // Rotazioni e cambio palla
  const rotRows = [[T('Cambio palla e break-point per rotazione')], [`Rotazione = posizione del palleggiatore (P1 = palleggiatore in zona 1).`], []];
  for (const t of teams) {
    const r = rotationAnalysis(m, d, t);
    rotRows.push([B(m[t].name)], [H('Rotazione'), H('In ricezione'), H('Cambi palla'), H('Cambio palla %'), H('In battuta'), H('Break'), H('Break %'), H('Saldo punti')]);
    for (const x of r.rows) rotRows.push([x.rot, x.ricezione, x.cambiPalla, P(x.soPct), x.battuta, x.break, P(x.bpPct), x.saldo]);
    rotRows.push([B('Totale'), r.total.ricezione, r.total.cambiPalla, P(r.total.soPct), r.total.battuta, r.total.break, P(r.total.bpPct)]);
    rotRows.push([], [H('Cambio palla per qualità ricezione'), H('Azioni'), H('Vinte'), H('%')]);
    for (const q of r.byQuality) rotRows.push([q.label, q.azioni, q.vinte, P(q.soPct)]);
    if (r.byServer.length) {
      rotRows.push([], [H(`Cambio palla contro i battitori di ${m[other(t)].name}`), H('Azioni'), H('Vinte'), H('%')]);
      for (const q of r.byServer) rotRows.push([q.label, q.azioni, q.vinte, P(q.soPct)]);
    }
    const tg = opponentTargets(m, d, t);
    rotRows.push([], [H(`Zone del campo ${m[t].short} più attaccate dall'avversario`), H('Attacchi'), H('Quota'), H('% punto avv.')]);
    for (let z = 1; z <= 6; z++) rotRows.push([`Zona ${z}`, tg.attack[z].n, P(tg.attack[z].share), P(tg.attack[z].killPct)]);
    rotRows.push([]);
  }
  sheets.push({ name: 'Rotazioni', rows: rotRows, widths: [44, 12, 12, 14, 12, 10, 10, 12] });

  // Annotazioni tattiche e azioni chiave
  const noteRows = [[T('Annotazioni tattiche')], [H('Minuto video'), H('Set'), H('Punteggio'), H('Categoria'), H('Rotazione'), H('Zona'), H('Nota')]];
  for (const n of m.notes) noteRows.push([fmtTime(n.vt), n.set + 1, n.score, n.category, n.rot ? `P${n.rot}` : '', n.zone ? `Zona ${n.zone}` : '', n.text || '']);
  noteRows.push([], [T('Azioni chiave')], [H('Minuto video'), H('Set'), H('Punteggio'), H('Azione'), H('Punto a')]);
  for (const k of keyMoments(m, d)) noteRows.push([fmtTime(k.vt), k.set, k.score, k.text, m[k.point].name]);
  sheets.push({ name: 'Note e minutaggio', rows: noteRows, widths: [13, 6, 11, 26, 11, 9, 60] });

  // Elenco eventi
  const evRows = [[H('Minuto video'), H('Set'), H('Punteggio'), H('Squadra'), H('Rot.'), H('N.'), H('Giocatore'), H('Fondamentale'), H('Valutazione'), H('Zona'), H('Direzione'), H('Punto a'), H('Descrizione')]];
  for (const e of m.events) {
    if (e._ignored) continue;
    evRows.push([fmtTime(e.vt), e._set + 1, `${e._score.home}-${e._score.away}`, m[e.team].name, `P${e._rot[e.team]}`, e.player ?? '', e.player != null ? (m[e.team].players.find(p => String(p.number) === String(e.player))?.name || '') : '', SKILLS[e.skill] || e.skill, e.eval || '', e.zone || '', e.zoneTo || '', e._point ? m[e._point].name : '', describeEvent(m, e)]);
  }
  sheets.push({ name: 'Eventi', rows: evRows, freezeRow: 1, widths: [12, 5, 10, 16, 6, 5, 18, 13, 11, 6, 9, 14, 60] });

  return sheets;
}

export function buildXlsxReport(m, scoutTeam) {
  return buildXlsx(buildReportSheets(m, scoutTeam));
}

// Pagina HTML stampabile (Condividi → Stampa → Salva come PDF).
export function buildHtmlReport(m, scoutTeam = 'home') {
  const sheets = buildReportSheets(m, scoutTeam);
  const cellText = c => {
    if (c === null || c === undefined) return '';
    if (typeof c === 'object') {
      if (c.style === 'pct') return fmtPct(c.v);
      return String(c.v ?? '');
    }
    return String(c);
  };
  const esc = s => s.replace(/[&<>]/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[x]));
  const body = sheets.map(sh => {
    const rows = sh.rows.map(r => {
      if (!r || !r.length) return '<tr class="gap"><td></td></tr>';
      const isHeader = r.some(c => c && typeof c === 'object' && c.style === 'header');
      const tag = isHeader ? 'th' : 'td';
      const cls = r.length === 1 && r[0] && typeof r[0] === 'object' && (r[0].style === 'title' || r[0].style === 'bold') ? ` class="${r[0].style}"` : '';
      return `<tr${cls}>${r.map(c => `<${tag}${cls && r.length === 1 ? ` colspan="14"` : ''}>${esc(cellText(c))}</${tag}>`).join('')}</tr>`;
    }).join('');
    return `<section><h2>${esc(sh.name)}</h2><table>${rows}</table></section>`;
  }).join('');
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Report ${esc(matchTitle(m))}</title>
<style>
body{font:13px/1.4 system-ui,sans-serif;margin:24px;color:#111;background:#fff}
h1{font-size:22px;margin:0 0 4px} h2{font-size:16px;margin:28px 0 8px;border-bottom:2px solid #1f6feb;padding-bottom:4px}
table{border-collapse:collapse;width:100%;margin-bottom:8px} td,th{border:1px solid #d0d7de;padding:4px 6px;text-align:left;vertical-align:top}
th{background:#dce6f5} tr.gap td{border:0;height:8px} tr.title td{font-size:16px;font-weight:700;border:0} tr.bold td{font-weight:700;background:#f3f6fa}
.print{position:fixed;top:12px;right:12px;padding:10px 16px;font-size:15px} @media print{.print{display:none} section{break-inside:avoid-page}}
</style></head><body>
<button class="print" onclick="print()">Stampa / Salva PDF</button>
<h1>${esc(matchTitle(m))}</h1><p>${new Date(m.created).toLocaleDateString('it-IT')}</p>
${body}
</body></html>`;
}
