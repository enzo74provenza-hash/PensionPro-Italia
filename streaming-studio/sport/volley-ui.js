// Pannello di scouting pallavolo (a schermo intero, pensato per il tocco).
import {
  SKILLS, SKILL_ORDER, EVALS, EVAL_LABELS, NOTE_CATEGORIES, ZONE_LAYOUT,
  newMatch, derive, other, describeEvent, playerName, fmtTime, pointFor, setCfg,
} from './volley-model.js';
import {
  boxScore, receptionAnalysis, attackAnalysis, serveAnalysis, rotationAnalysis,
  opponentTargets, keyMoments, suggestions, fmtPct,
} from './volley-stats.js';
import { buildXlsxReport, buildHtmlReport } from './report.js';
import { drawResultCard, drawLineupCard, renderPng, getLogo } from './graphics.js';
import { pickSiteImages } from '../overlays/builtin.js';
import { fileToDataURL, shrinkImage } from '../js/media.js';

const STORAGE_KEY = 'studioLive.volley.v1';
const uid = () => Math.random().toString(36).slice(2, 10);

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

// ---------------------------------------------------------------- archivio partita

export class VolleyStore {
  constructor() {
    this.listeners = new Set();
    try { this.match = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { this.match = null; }
    if (!this.match?.events) this.match = newMatch();
    this.match = { ...newMatch(), ...this.match };
    this.refresh();
  }
  refresh() { this.d = derive(this.match); }
  save() {
    this.refresh();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.match, (k, v) => (k.startsWith('_') ? undefined : v))); } catch { /* pieno */ }
    for (const fn of this.listeners) fn();
  }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
}

// ---------------------------------------------------------------- pannello

export class VolleyPanel {
  constructor(store, ctx) {
    this.store = store;
    this.ctx = ctx; // { toast, saveBlob, videoTime, highlight, replay, programCanvas }
    this.tab = 'scout';
    this.sel = { team: null, player: null, skill: 'S' };
    this.zoneTarget = null; // evento a cui assegnare la zona
    this.statsTeam = 'home';
    this.statsSet = 'all';
    this.root = el('div', { class: 'vp hidden', role: 'dialog', 'aria-label': 'Scouting pallavolo' });
    document.body.append(this.root);
    store.onChange(() => { if (this.open) this.render(); });
  }

  get m() { return this.store.match; }
  get d() { return this.store.d; }

  show() {
    this.open = true;
    this.root.classList.remove('hidden');
    if (!this.sel.team) this.sel.team = this.d.serving;
    this.render();
    const loop = () => {
      if (!this.open) return;
      const c = this.root.querySelector('.vp-preview');
      if (c && this.ctx.programCanvas.width) {
        const g = c.getContext('2d');
        g.drawImage(this.ctx.programCanvas, 0, 0, c.width, c.height);
      }
      requestAnimationFrame(loop);
    };
    loop();
  }

  hide() { this.open = false; this.root.classList.add('hidden'); }

  // ------------------------------------------------------------ azioni

  addEvent(ev) {
    const vt = this.ctx.videoTime();
    const full = { id: uid(), t: Date.now(), vt: vt.sec, vtSrc: vt.src, ...ev };
    this.m.events.push(full);
    this.store.save();
    const e = this.m.events.find(x => x.id === full.id);
    this.afterEvent(e);
    if (this.open) this.render(); // ridisegna con la nuova selezione e la zona da assegnare
    return e;
  }

  afterEvent(e) {
    const d = this.d;
    // Highlight automatico su punti diretti.
    if (this.m.autoHighlights && e._point && e.eval === '#' && ['S', 'A', 'B'].includes(e.skill) && !e._linked) {
      const label = `Set ${e._set + 1} · ${e._score.home}-${e._score.away} · ${SKILLS[e.skill] === 'Battuta' ? 'Ace' : SKILLS[e.skill] + ' punto'} ${playerName(this.m, e.team, e.player)} (${this.m[e.team].short})`;
      this.ctx.highlight?.(label, { auto: true, vt: e.vt });
    }
    if (e._point) {
      const setJustEnded = d.sets.length > 0 && e._set < d.current;
      // Il punteggio è già visibile nel pannello: si avvisa solo a fine set.
      if (setJustEnded) this.ctx.toast?.(`Set ${e._set + 1} a ${this.m[e._point].name} (${d.sets[e._set].home}-${d.sets[e._set].away})`, 'ok');
      this.sel = { team: d.serving, player: null, skill: 'S' };
      if (d.over) this.ctx.toast?.(`Partita finita: vince ${this.m[d.winner].name} ${d.won.home}-${d.won.away}`, 'ok');
    } else {
      // Avanzamento automatico al fondamentale successivo più probabile.
      const next = { S: [other(e.team), 'R'], R: [e.team, 'A'], E: [e.team, 'A'], A: [other(e.team), 'D'], D: [e.team, 'A'], B: [e.team, 'D'] }[e.skill];
      if (next) this.sel = { team: next[0], player: null, skill: next[1] };
    }
    this.zoneTarget = ['S', 'R', 'A', 'D'].includes(e.skill) ? { id: e.id, step: 0 } : null;
  }

  setZone(z) {
    const e = this.m.events.find(x => x.id === this.zoneTarget?.id);
    if (!e) return;
    if (e.skill === 'A' && this.zoneTarget.step === 1) { e.zoneTo = z; this.zoneTarget = null; }
    else if (e.skill === 'A') { e.zone = z; this.zoneTarget.step = 1; }
    else { e.zone = z; this.zoneTarget = null; }
    this.store.save();
  }

  undo() {
    const e = this.m.events.pop();
    if (!e) return;
    this.zoneTarget = null;
    this.store.save();
    this.ctx.toast?.(`Annullato: ${describeEvent(this.m, e)}`);
  }

  manualPoint(team) { this.addEvent({ team, skill: 'P', eval: '', player: null }); }

  timeout(team) {
    this.addEvent({ team, skill: 'T', eval: '', player: null });
    this.ctx.toast?.(`Time-out ${this.m[team].name}`);
  }

  addNote(category, text = '', zone = null) {
    const vt = this.ctx.videoTime();
    const team = this.sel.team || 'home';
    this.m.notes.push({
      id: uid(), t: Date.now(), vt: vt.sec, vtSrc: vt.src, set: this.d.current,
      score: `${this.d.score.home}-${this.d.score.away}`, team, rot: this.d.rot[team], category, zone, text,
    });
    this.store.save();
    this.ctx.toast?.(`Nota salvata al minuto ${fmtTime(vt.sec)}`);
  }

  // ------------------------------------------------------------ rendering

  render() {
    const m = this.m, d = this.d;
    const tabs = [['scout', 'Scout'], ['box', 'Tabellino'], ['analysis', 'Analisi'], ['notes', 'Note'], ['teams', 'Squadre'], ['match', 'Partita e report']];
    this.root.replaceChildren(
      this.renderHead(),
      el('nav', { class: 'vp-tabs' }, tabs.map(([k, l]) => el('button', { class: 'tab' + (this.tab === k ? ' active' : ''), onclick: () => { this.tab = k; this.render(); } }, l))),
      el('div', { class: 'vp-body' }, {
        scout: () => this.renderScout(),
        box: () => this.renderBox(),
        analysis: () => this.renderAnalysis(),
        notes: () => this.renderNotes(),
        teams: () => this.renderTeams(),
        match: () => this.renderMatch(),
      }[this.tab]()),
    );
  }

  renderHead() {
    const m = this.m, d = this.d;
    const side = team => el('div', { class: 'vp-team', style: { borderColor: m[team].color } },
      el('div', { class: 'vp-tname' }, d.serving === team && !d.over ? '🏐 ' : '', m[team].name),
      el('div', { class: 'vp-tmeta' }, `Set vinti ${d.won[team]} · rotazione P${d.rot[team]} · time-out ${d.timeouts[team]}`),
      el('div', { class: 'row' },
        el('button', { class: 'small-btn', onclick: () => this.manualPoint(team) }, '+1'),
        el('button', { class: 'small-btn', onclick: () => this.timeout(team) }, 'T.O.')));
    return el('header', { class: 'vp-head' },
      side('home'),
      el('div', { class: 'vp-score' },
        el('div', { class: 'vp-points' }, `${d.score.home} – ${d.score.away}`),
        el('div', { class: 'vp-sets' }, d.over ? `Finale ${d.won.home}-${d.won.away}` : `Set ${d.current + 1}`, d.sets.length ? ` · ${d.sets.map(s => `${s.home}-${s.away}`).join(' ')}` : '')),
      side('away'),
      el('div', { class: 'vp-actions' },
        el('button', { class: 'small-btn', onclick: () => this.undo(), title: 'Annulla ultimo evento' }, '↶ Annulla'),
        el('button', { class: 'small-btn', onclick: () => this.openNoteDialog() }, '📝 Nota'),
        el('button', { class: 'small-btn', onclick: () => this.ctx.highlight?.(`Set ${d.current + 1} · ${d.score.home}-${d.score.away}`, { vt: this.ctx.videoTime().sec }) }, '★ Highlight'),
        el('button', { class: 'small-btn', onclick: () => this.ctx.replay?.() }, '⟲ Replay'),
        el('button', { class: 'small-btn', onclick: () => this.openGuideVideo(), title: 'Video guida allo scouting' }, '🎬 Guida'),
        el('button', { class: 'small-btn', onclick: () => this.hide() }, '✕ Regia')),
      el('canvas', { class: 'vp-preview', width: 192, height: 108, title: 'Uscita di programma' }));
  }

  renderScout() {
    const m = this.m, d = this.d, sel = this.sel;
    const team = sel.team || 'home';
    const players = [...m[team].players].sort((a, b) => Number(a.number) - Number(b.number));
    const teamSwitch = el('div', { class: 'seg' }, ['home', 'away'].map(t => el('button', {
      class: 'small-btn' + (team === t ? ' on' : ''), style: { borderColor: m[t].color },
      onclick: () => { this.sel = { ...sel, team: t, player: null }; this.render(); },
    }, m[t].name)));
    const grid = el('div', { class: 'vp-players' },
      players.map(p => el('button', {
        class: 'vp-player' + (String(sel.player) === String(p.number) ? ' on' : ''),
        onclick: () => { this.sel = { ...sel, team, player: String(sel.player) === String(p.number) ? null : p.number }; this.render(); },
      }, el('b', {}, p.number), el('small', {}, p.name || p.role || ''))),
      el('button', { class: 'vp-player' + (sel.player === null ? ' on' : ''), title: 'Numero non leggibile', onclick: () => { this.sel = { ...sel, team, player: null }; this.render(); } }, el('b', {}, '?'), el('small', {}, 'n. non leggibile')));
    if (!players.length) grid.prepend(el('p', { class: 'muted small' }, 'Aggiungi i giocatori nella scheda «Squadre» (anche solo i numeri).'));

    const skills = el('div', { class: 'vp-skills' }, SKILL_ORDER.map(s => el('button', {
      class: 'vp-skill' + (sel.skill === s ? ' on' : ''), onclick: () => { this.sel = { ...sel, team, skill: s }; this.render(); },
    }, SKILLS[s])));

    const evals = el('div', { class: 'vp-evals' }, EVALS.map(v => {
      const pt = pointFor({ team, skill: sel.skill, eval: v });
      return el('button', {
        class: `vp-eval ev-${v === '#' ? 'hash' : v === '+' ? 'plus' : v === '!' ? 'excl' : v === '-' ? 'minus' : v === '/' ? 'slash' : 'eq'}`,
        onclick: () => this.addEvent({ team, player: sel.player, skill: sel.skill, eval: v }),
      }, el('b', {}, v), el('span', {}, EVAL_LABELS[sel.skill][v]), pt ? el('small', {}, `punto ${m[pt].short}`) : null);
    }));

    const target = this.m.events.find(x => x.id === this.zoneTarget?.id);
    const zoneTitle = target
      ? (target.skill === 'A' ? (this.zoneTarget.step === 0 ? 'Zona di partenza dell\'attacco' : 'Direzione dell\'attacco (zona colpita)') : target.skill === 'S' ? 'Zona bersaglio della battuta' : 'Zona')
      : 'Zona (facoltativa): tocca dopo battuta, ricezione, attacco o difesa';
    const court = el('div', { class: 'vp-zonebox' }, el('div', { class: 'muted small' }, zoneTitle),
      el('div', { class: 'court' + (target ? '' : ' disabled') }, ZONE_LAYOUT.flat().map(z => el('button', { disabled: !target, onclick: () => this.setZone(z) }, String(z)))),
      target ? el('button', { class: 'small-btn', onclick: () => { this.zoneTarget = null; this.render(); } }, 'Salta zona') : null);

    const log = el('div', { class: 'vp-log' },
      el('div', { class: 'muted small' }, 'Ultimi eventi'),
      ...this.m.events.slice(-14).reverse().map(e => el('div', { class: 'vp-logrow' + (e._point ? ' pt' : '') },
        el('span', { class: 'mono' }, fmtTime(e.vt)),
        el('span', {}, `${e._score.home}-${e._score.away}`),
        el('span', { class: 'grow' }, describeEvent(m, e), e._linked ? ' (stesso punto)' : ''),
        el('button', { class: 'icon-x', title: 'Elimina', onclick: () => { this.m.events = this.m.events.filter(x => x.id !== e.id); this.store.save(); } }, '✕'))));

    const rot = el('div', { class: 'vp-rot' }, ['home', 'away'].map(t => el('label', {}, `Rotazione ${m[t].short}`,
      el('select', { onchange: ev => this.addEvent({ team: t, skill: 'X', eval: ev.target.value, player: null }) },
        [1, 6, 5, 4, 3, 2].map(r => el('option', { value: r, selected: d.rot[t] === r }, `P${r}`))))));

    return el('div', { class: 'vp-scout' },
      el('section', { class: 'card' }, teamSwitch, grid),
      el('section', { class: 'card' }, el('div', { class: 'muted small' }, `Fondamentale · ${m[team].name}`), skills),
      el('section', { class: 'card' }, el('div', { class: 'muted small' }, `Valutazione · ${SKILLS[sel.skill]}${sel.player != null ? ' · ' + playerName(m, team, sel.player) : ''}`), evals),
      el('section', { class: 'card' }, court, rot),
      el('section', { class: 'card span2' }, log));
  }

  setPicker(onchange) {
    const d = this.d;
    const n = Math.max(d.sets.length, d.current + 1);
    return el('select', { onchange: e => { this.statsSet = e.target.value; onchange(); } },
      el('option', { value: 'all', selected: this.statsSet === 'all' }, 'Tutta la partita'),
      Array.from({ length: n }, (_, i) => el('option', { value: i, selected: String(this.statsSet) === String(i) }, `Set ${i + 1}`)));
  }

  table(headers, rows) {
    return el('div', { class: 'tbl-wrap' }, el('table', { class: 'tbl' },
      el('thead', {}, el('tr', {}, headers.map(h => el('th', {}, h)))),
      el('tbody', {}, rows.map(r => el('tr', { class: r._bold ? 'b' : '' }, r.map(c => el('td', {}, c ?? '')))))));
  }

  renderBox() {
    const m = this.m, d = this.d;
    const boxFor = team => {
      const bs = boxScore(m, d, team, this.statsSet);
      const line = r => [r.label, r.punti, r.ace, r.errB, r.attP, r.errA, r.murati, r.muri, fmtPct(r.killPct)];
      const total = line(bs.total); total._bold = true;
      return el('section', { class: 'card' }, el('h3', {}, m[team].name),
        this.table(['Giocatore', 'Punti', 'Ace', 'Err. batt.', 'Att. punto', 'Err. att.', 'Murati', 'Muri punto', '% punto'], [...bs.rows.map(line), total]));
    };
    return el('div', { class: 'vp-stack' },
      el('div', { class: 'row' }, el('label', { class: 'inline' }, 'Periodo ', this.setPicker(() => this.render()))),
      boxFor('home'), boxFor('away'));
  }

  courtHeat(title, zones, metricLabel, metricKey) {
    const max = Math.max(1, ...[1, 2, 3, 4, 5, 6].map(z => zones[z].n));
    return el('div', { class: 'heat' }, el('div', { class: 'muted small' }, title),
      el('div', { class: 'court heatgrid' }, ZONE_LAYOUT.flat().map(z => {
        const v = zones[z];
        return el('div', { class: 'hz', style: { background: `rgba(76,141,255,${0.12 + 0.75 * (v.n / max)})` } },
          el('b', {}, `Z${z}`), el('span', {}, `${v.n} (${fmtPct(v.share)})`), metricKey ? el('small', {}, `${metricLabel} ${fmtPct(v[metricKey])}`) : null);
      })));
  }

  renderAnalysis() {
    const m = this.m, d = this.d, team = this.statsTeam, set = this.statsSet;
    const rec = receptionAnalysis(m, d, team, set);
    const atk = attackAnalysis(m, d, team, set);
    const srv = serveAnalysis(m, d, team, set);
    const rot = rotationAnalysis(m, d, team, set);
    const tgt = opponentTargets(m, d, team, set);
    const recLine = p => [p.label, p.tot, p['#'], p['+'], p['!'], p['-'], p['/'], p['='], fmtPct(p.posPct), fmtPct(p.prfPct), fmtPct(p.errPct)];
    const atkLine = p => [p.label, p.tot, p['#'], p['='], p['/'], fmtPct(p.killPct), fmtPct(p.eff)];
    const bold = r => { r._bold = true; return r; };
    return el('div', { class: 'vp-stack' },
      el('div', { class: 'row' },
        el('div', { class: 'seg' }, ['home', 'away'].map(t => el('button', { class: 'small-btn' + (team === t ? ' on' : ''), onclick: () => { this.statsTeam = t; this.render(); } }, m[t].name))),
        el('label', { class: 'inline' }, 'Periodo ', this.setPicker(() => this.render()))),
      el('section', { class: 'card' }, el('h3', {}, 'Indicazioni'),
        el('ul', { class: 'tips' }, suggestions(m, d, team).map(s => el('li', {}, el('b', {}, s.area + ': '), s.text)))),
      el('section', { class: 'card' }, el('h3', {}, 'Ricezione'),
        this.table(['Giocatore', 'Tot', '#', '+', '!', '-', '/', '=', 'Positiva', 'Perfetta', 'Errori'], [...rec.players.map(recLine), bold(recLine(rec.total))]),
        el('div', { class: 'heats' }, this.courtHeat('Zone di ricezione', rec.zones, 'pos.', 'posPct'), this.courtHeat(`Battute avversarie sul campo ${m[team].short}`, tgt.serve, 'ace', 'acePct'))),
      el('section', { class: 'card' }, el('h3', {}, 'Attacco'),
        this.table(['Giocatore', 'Tot', 'Punto', 'Errore', 'Murato', '% punto', 'Efficienza'], [...atk.players.map(atkLine), bold(atkLine(atk.total))]),
        this.table(['Situazione', 'Attacchi', '% punto', 'Efficienza'], atk.afterReception.map(r => [r.label, r.tot, fmtPct(r.killPct), fmtPct(r.eff)])),
        el('div', { class: 'heats' }, this.courtHeat('Zone di partenza (più usate)', atk.fromZones, 'eff.', 'eff'), this.courtHeat('Direzioni (zone più cercate)', atk.toZones, 'punto', 'killPct'), this.courtHeat(`Attacchi avversari sul campo ${m[team].short}`, tgt.attack, 'punto avv.', 'killPct'))),
      el('section', { class: 'card' }, el('h3', {}, 'Cambio palla e break per rotazione'),
        this.table(['Rotazione', 'In ricezione', 'Cambio palla', 'In battuta', 'Break', 'Saldo'], [
          ...rot.rows.map(r => [r.rot, r.ricezione, `${r.cambiPalla} (${fmtPct(r.soPct)})`, r.battuta, `${r.break} (${fmtPct(r.bpPct)})`, r.saldo]),
          bold(['Totale', rot.total.ricezione, `${rot.total.cambiPalla} (${fmtPct(rot.total.soPct)})`, rot.total.battuta, `${rot.total.break} (${fmtPct(rot.total.bpPct)})`, '']),
        ]),
        this.table(['Qualità ricezione', 'Azioni', 'Cambio palla'], rot.byQuality.map(q => [q.label, q.azioni, `${q.vinte} (${fmtPct(q.soPct)})`])),
        rot.byServer.length ? this.table([`Battitore ${m[other(team)].short}`, 'Azioni', 'Cambio palla'], rot.byServer.map(q => [q.label, q.azioni, `${q.vinte} (${fmtPct(q.soPct)})`])) : null),
      el('section', { class: 'card' }, el('h3', {}, 'Battuta'),
        this.table(['Giocatore', 'Tot', 'Ace', 'Errori', 'Ace %', 'Errori %'], [...srv.players, srv.total].map((p, i, a) => { const r = [p.label, p.tot, p['#'], p['='], fmtPct(p.acePct), fmtPct(p.errPct)]; if (i === a.length - 1) r._bold = true; return r; })),
        el('div', { class: 'heats' }, this.courtHeat('Zone bersaglio', srv.zones, 'ace', 'acePct'))));
  }

  openNoteDialog() {
    const dlg = el('dialog', { class: 'vp-note' });
    let category = NOTE_CATEGORIES[0];
    let zone = null;
    const text = el('textarea', { placeholder: 'Descrizione (facoltativa): es. «muro sempre in ritardo sulla pipe»' });
    const cats = el('div', { class: 'chips' });
    const zones = el('div', { class: 'court small' });
    const draw = () => {
      cats.replaceChildren(...NOTE_CATEGORIES.map(c => el('button', { type: 'button', class: 'small-btn' + (c === category ? ' on' : ''), onclick: () => { category = c; draw(); } }, c)));
      zones.replaceChildren(...ZONE_LAYOUT.flat().map(z => el('button', { type: 'button', class: zone === z ? 'on' : '', onclick: () => { zone = zone === z ? null : z; draw(); } }, String(z))));
    };
    draw();
    const vt = this.ctx.videoTime();
    dlg.append(el('form', { method: 'dialog', class: 'dlg' },
      el('h2', {}, `Annotazione tattica · minuto ${fmtTime(vt.sec)}`),
      el('div', { class: 'muted small' }, `Set ${this.d.current + 1} · ${this.d.score.home}-${this.d.score.away} · ${this.m[this.sel.team || 'home'].name} in P${this.d.rot[this.sel.team || 'home']}`),
      cats, el('div', { class: 'muted small' }, 'Zona del campo (facoltativa)'), zones, text,
      el('div', { class: 'dlg-actions' },
        el('button', { value: 'cancel', class: 'small-btn' }, 'Annulla'),
        el('button', { value: 'ok', class: 'small-btn primary' }, 'Salva nota'))));
    dlg.addEventListener('close', () => {
      if (dlg.returnValue === 'ok') this.addNote(category, text.value.trim(), zone);
      dlg.remove();
    });
    this.root.append(dlg);
    dlg.showModal();
  }

  openGuideVideo() {
    const src = new URL('../video/guida-scouting.mp4', import.meta.url).href;
    const video = el('video', { src, controls: true, playsinline: true, preload: 'metadata', class: 'vp-guide-video' });
    const dlg = el('dialog', { class: 'vp-guide' },
      el('form', { method: 'dialog', class: 'dlg' },
        el('h2', {}, '🎬 Guida allo scouting'),
        video,
        el('div', { class: 'muted small' }, 'Circa 4 minuti, con voce: prepara le squadre, scrivi le azioni, leggi statistiche e report, metti il tabellone in diretta. Serve la connessione internet.'),
        el('div', { class: 'dlg-actions' }, el('button', { value: 'close', class: 'small-btn primary' }, 'Chiudi'))));
    video.addEventListener('error', () => video.replaceWith(el('p', { class: 'muted' }, 'Video non disponibile: controlla la connessione internet e riprova.')));
    dlg.addEventListener('close', () => { video.pause(); dlg.remove(); });
    this.root.append(dlg);
    dlg.showModal();
    video.play().catch(() => {});
  }

  renderNotes() {
    const m = this.m, d = this.d;
    const notes = [...m.notes].sort((a, b) => (a.vt ?? 0) - (b.vt ?? 0));
    return el('div', { class: 'vp-stack' },
      el('div', { class: 'row' }, el('button', { class: 'small-btn primary', onclick: () => this.openNoteDialog() }, '📝 Nuova annotazione'),
        el('span', { class: 'muted small' }, 'Il minuto si riferisce alla registrazione in corso, altrimenti alla diretta, altrimenti all\'inizio della partita.')),
      el('section', { class: 'card' }, el('h3', {}, 'Annotazioni tattiche'),
        notes.length ? this.table(['Minuto', 'Set', 'Punteggio', 'Categoria', 'Rotazione', 'Zona', 'Nota', ''], notes.map(n => [
          fmtTime(n.vt), n.set + 1, n.score, n.category, n.rot ? `${m[n.team || 'home'].short} P${n.rot}` : '', n.zone ? `Z${n.zone}` : '', n.text,
          el('button', { class: 'icon-x', onclick: () => { m.notes = m.notes.filter(x => x.id !== n.id); this.store.save(); } }, '✕'),
        ])) : el('p', { class: 'muted' }, 'Nessuna annotazione.')),
      el('section', { class: 'card' }, el('h3', {}, 'Azioni chiave (punti diretti ed errori)'),
        this.table(['Minuto', 'Set', 'Punteggio', 'Azione', 'Punto a'], keyMoments(m, d).map(k => [fmtTime(k.vt), k.set, k.score, k.text, m[k.point].short]))));
  }

  renderTeams() {
    const m = this.m;
    const teamCard = team => {
      const t = m[team];
      const roster = el('textarea', { rows: 12, placeholder: 'Un giocatore per riga: numero nome ruolo\n7 Rossi S\n10 Bianchi P\n…' },
        t.players.map(p => [p.number, p.name, p.role].filter(Boolean).join(' ')).join('\n'));
      roster.addEventListener('change', () => {
        t.players = roster.value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
          const [num, ...rest] = l.split(/\s+/);
          const roles = ['P', 'S', 'O', 'C', 'L', 'Pal', 'Opp', 'Lib', 'Cen', 'Sch'];
          let role = '';
          if (rest.length > 1 && roles.includes(rest[rest.length - 1])) role = rest.pop();
          return { number: num.replace(/\D/g, '') || num, name: rest.join(' '), role };
        }).filter(p => p.number);
        this.store.save();
      });
      // Logo
      const setLogo = url => { t.logo = url; getLogo(url); this.store.save(); };
      const logoBox = el('div', { class: 'logo-row' },
        t.logo ? el('img', { src: t.logo, class: 'team-logo', alt: '' }) : el('div', { class: 'team-logo empty' }, 'nessun logo'),
        el('div', { class: 'row' },
          el('button', { class: 'small-btn', onclick: async () => {
            const input = el('input', { type: 'file', accept: 'image/*' });
            input.onchange = async () => { const f = input.files[0]; if (f) setLogo(await shrinkImage(await fileToDataURL(f), 400)); };
            input.click();
          } }, '📁 Dal dispositivo'),
          el('button', { class: 'small-btn', onclick: async () => { const [u] = await pickSiteImages(); if (u) setLogo(u); } }, '🗂 Dal sito'),
          t.logo ? el('button', { class: 'small-btn danger', onclick: () => setLogo('') }, '✕') : null));
      // Formazione iniziale
      if (!m.lineup) m.lineup = { home: { pos: ['', '', '', '', '', ''], libero: '' }, away: { pos: ['', '', '', '', '', ''], libero: '' } };
      const lu = m.lineup[team] || (m.lineup[team] = { pos: ['', '', '', '', '', ''], libero: '' });
      const opts = sel => [el('option', { value: '' }, '—'), ...[...t.players].sort((a, b) => Number(a.number) - Number(b.number)).map(p => el('option', { value: p.number, selected: String(sel) === String(p.number) }, `#${p.number} ${p.name || ''}`))];
      const posSel = i => el('label', {}, `Pos. ${i + 1}${i === 0 ? ' (batte)' : ''}`, el('select', { onchange: e => { lu.pos[i] = e.target.value; this.store.save(); } }, opts(lu.pos[i])));
      const lineupBox = el('div', { class: 'lineup' },
        el('div', { class: 'muted small' }, 'Formazione iniziale: rete in alto, come la vede la squadra in campo'),
        el('div', { class: 'lineup-grid' }, [3, 2, 1, 4, 5, 0].map(posSel)),
        el('label', {}, 'Libero', el('select', { onchange: e => { lu.libero = e.target.value; this.store.save(); } }, opts(lu.libero))));
      return el('section', { class: 'card' },
        el('h3', {}, team === 'home' ? 'Squadra di casa' : 'Squadra ospite'),
        logoBox,
        el('label', {}, 'Nome', el('input', { type: 'text', value: t.name, onchange: e => { t.name = e.target.value || t.name; this.store.save(); } })),
        el('div', { class: 'grid2' },
          el('label', {}, 'Sigla (3 lettere)', el('input', { type: 'text', maxlength: 4, value: t.short, onchange: e => { t.short = e.target.value.toUpperCase() || t.short; this.store.save(); } })),
          el('label', {}, 'Colore', el('input', { type: 'color', value: t.color, onchange: e => { t.color = e.target.value; this.store.save(); } }))),
        el('label', {}, 'Giocatori (ruoli facoltativi: P S O C L)', roster),
        el('label', {}, 'Allenatore', el('input', { type: 'text', value: t.coach || '', onchange: e => { t.coach = e.target.value; this.store.save(); } })),
        t.players.length ? lineupBox : el('p', { class: 'muted small' }, 'Dopo aver inserito i giocatori potrai scegliere la formazione.'),
        el('button', { class: 'small-btn', onclick: () => this.downloadLineupImage(team) }, '🖼 Scarica immagine della formazione'));
    };
    return el('div', { class: 'vp-grid2' }, teamCard('home'), teamCard('away'));
  }

  renderMatch() {
    const m = this.m, d = this.d;
    const cur = d.over ? d.sets.length - 1 : d.current;
    const cfg = setCfg(m, cur);
    const setConf = (patch) => {
      for (let i = m.setConfig.length; i <= cur; i++) m.setConfig[i] = { ...setCfg(m, i), rot: { ...setCfg(m, i).rot } };
      m.setConfig[cur] = { ...m.setConfig[cur], ...patch, rot: { ...m.setConfig[cur].rot, ...(patch.rot || {}) } };
      this.store.save();
    };
    const fileName = ext => `scouting-${(m.home.short + '-' + m.away.short).toLowerCase()}-${new Date(m.created).toISOString().slice(0, 10)}.${ext}`;
    return el('div', { class: 'vp-grid2' },
      el('section', { class: 'card' }, el('h3', {}, 'Partita'),
        el('label', {}, 'Titolo (facoltativo)', el('input', { type: 'text', value: m.title, placeholder: `${m.home.name} – ${m.away.name}`, onchange: e => { m.title = e.target.value; this.store.save(); } })),
        el('div', { class: 'grid2' },
          el('label', {}, 'Formula', el('select', { onchange: e => { m.rules.bestOf = Number(e.target.value); this.store.save(); } },
            el('option', { value: 5, selected: m.rules.bestOf === 5 }, 'Al meglio dei 5 set'), el('option', { value: 3, selected: m.rules.bestOf === 3 }, 'Al meglio dei 3 set'))),
          el('label', {}, 'Punti per set', el('input', { type: 'number', min: 5, max: 40, value: m.rules.setPoints, onchange: e => { m.rules.setPoints = Number(e.target.value) || 25; this.store.save(); } }))),
        el('label', {}, 'Punti tie-break', el('input', { type: 'number', min: 5, max: 30, value: m.rules.tiePoints, onchange: e => { m.rules.tiePoints = Number(e.target.value) || 15; this.store.save(); } })),
        el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: m.autoHighlights, onchange: e => { m.autoHighlights = e.target.checked; this.store.save(); } }), 'Highlight automatici su ace, attacchi punto e muri punto')),
      el('section', { class: 'card' }, el('h3', {}, `Inizio set ${cur + 1}`),
        el('label', {}, 'Batte per primo', el('select', { onchange: e => setConf({ firstServe: e.target.value }) },
          ['home', 'away'].map(t => el('option', { value: t, selected: cfg.firstServe === t }, m[t].name)))),
        el('div', { class: 'grid2' }, ['home', 'away'].map(t => el('label', {}, `Rotazione iniziale ${m[t].short}`,
          el('select', { onchange: e => setConf({ rot: { [t]: Number(e.target.value) } }) }, [1, 6, 5, 4, 3, 2].map(r => el('option', { value: r, selected: cfg.rot[t] === r }, `P${r}`)))))),
        el('p', { class: 'muted small' }, 'Rotazione = zona in cui si trova il palleggiatore (P1 = palleggiatore in zona 1). Durante il set la rotazione avanza da sola a ogni cambio palla.')),
      el('section', { class: 'card' }, el('h3', {}, 'Report finale'),
        el('p', { class: 'muted small' }, 'Excel con riepilogo, tabellino per set e per giocatore, ricezione, attacco, battuta, rotazioni, annotazioni con minutaggio, elenco eventi e indicazioni per l\'allenamento.'),
        el('label', {}, 'Squadra analizzata per le indicazioni', el('select', { onchange: e => { this.statsTeam = e.target.value; } }, ['home', 'away'].map(t => el('option', { value: t, selected: this.statsTeam === t }, m[t].name)))),
        el('div', { class: 'row' },
          el('button', { class: 'small-btn primary', onclick: () => this.ctx.saveBlob(buildXlsxReport(m, this.statsTeam), fileName('xlsx'), true) }, '📊 Report Excel'),
          el('button', { class: 'small-btn', onclick: () => this.openPrintable() }, '🖨 Report da stampare / PDF')),
        el('div', { class: 'row' },
          el('button', { class: 'small-btn', onclick: () => this.downloadResultImage('wide') }, '🖼 Immagine risultato 16:9'),
          el('button', { class: 'small-btn', onclick: () => this.downloadResultImage('square') }, '🖼 Immagine risultato quadrata (social)'))),
      el('section', { class: 'card' }, el('h3', {}, 'Archivio'),
        el('div', { class: 'row' },
          el('button', { class: 'small-btn', onclick: () => this.ctx.saveBlob(new Blob([JSON.stringify(m, (k, v) => (k.startsWith('_') ? undefined : v), 2)], { type: 'application/json' }), fileName('json')) }, '💾 Salva partita (backup)'),
          el('button', { class: 'small-btn', onclick: () => this.importJson() }, '📂 Apri partita'),
          el('button', { class: 'small-btn danger', onclick: () => this.resetMatch() }, '🗑 Nuova partita')),
        el('p', { class: 'muted small' }, `${m.events.length} eventi, ${m.notes.length} annotazioni. I dati restano salvati su questo dispositivo.`)));
  }

  fileBase() {
    const m = this.m;
    return `${(m.home.short + '-' + m.away.short).toLowerCase()}-${new Date(m.created).toISOString().slice(0, 10)}`;
  }

  async downloadResultImage(format = 'wide') {
    const m = this.m, d = this.d;
    const [w, h] = format === 'square' ? [1080, 1080] : [1920, 1080];
    const blob = await renderPng((g, W, H) => drawResultCard(g, 0, 0, W, H, m, d, {}), w, h, [m.home.logo, m.away.logo]);
    this.ctx.saveBlob(blob, `risultato-${this.fileBase()}${format === 'square' ? '-quadrato' : ''}.png`, true);
  }

  async downloadLineupImage(team) {
    const m = this.m;
    const blob = await renderPng((g, W, H) => drawLineupCard(g, 0, 0, W, H, m, team, {}), 1920, 1080, [m[team].logo]);
    this.ctx.saveBlob(blob, `formazione-${m[team].short.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.png`, true);
  }

  openPrintable() {
    const html = buildHtmlReport(this.m, this.statsTeam);
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const w = window.open(url, '_blank');
    if (!w) this.ctx.saveBlob(new Blob([html], { type: 'text/html' }), 'report-partita.html');
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  }

  importJson() {
    const input = el('input', { type: 'file', accept: 'application/json,.json' });
    input.onchange = async () => {
      try {
        const data = JSON.parse(await input.files[0].text());
        if (!Array.isArray(data.events)) throw new Error('file non valido');
        if (!confirm('Sostituire la partita attuale con quella del file?')) return;
        this.store.match = { ...newMatch(), ...data };
        this.store.save();
        this.ctx.toast?.('Partita caricata', 'ok');
      } catch (e) { this.ctx.toast?.('Impossibile aprire il file: ' + e.message, 'error'); }
    };
    input.click();
  }

  resetMatch() {
    if (!confirm('Iniziare una nuova partita? Lo scouting attuale verrà cancellato (salva prima un backup se ti serve). Squadre e giocatori restano.')) return;
    const keep = { home: this.m.home, away: this.m.away, rules: this.m.rules, autoHighlights: this.m.autoHighlights };
    this.store.match = { ...newMatch(), ...keep };
    this.sel = { team: 'home', player: null, skill: 'S' };
    this.store.save();
  }
}
