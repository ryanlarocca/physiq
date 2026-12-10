// Progress page: per-exercise progress (best set of each day since the reset) and its sheet.
import { store } from '../store.js';
import { fmtDay } from '../lib/dates.js';
import { esc, fmt, sheet } from '../ui.js';
import { sortSets, gripOf } from '../lib/gym.js';
import { SINCE_DAY, bestByDay, dayNum, dayOfNum, xDomain } from '../lib/trend.js';
import { lineChart, niceDomain, dayTicks, attachScrub } from '../lib/chart.js';

export const EXERCISE_TABLES = ['gym_exercises', 'gym_sets'];
const COLLAPSED = 8;
const num = (n) => String(+Number(n).toFixed(1));

const valueText = (mode, v) => (mode === 'weighted' ? `${fmt.cal(v)} lb` : `${num(v)} reps`);
const setText = (s) => `${Number(s.weight_lbs) > 0 ? num(s.weight_lbs) : 'BW'} × ${num(s.reps)}${gripOf(s.grip) ? ` · ${gripOf(s.grip).short}` : ''}`;

/** Exercises with sets on or after SINCE_DAY, most recently trained first. */
function summaries() {
  const names = new Map(store.all('gym_exercises').map((e) => [e.id, e.name]));
  const byEx = new Map();
  for (const s of store.all('gym_sets')) {
    if (s.date < SINCE_DAY || !names.has(s.exercise_id)) continue;
    if (!byEx.has(s.exercise_id)) byEx.set(s.exercise_id, []);
    byEx.get(s.exercise_id).push(s);
  }
  const out = [];
  for (const [id, sets] of byEx) {
    const best = bestByDay(sets);
    if (best.days.length) out.push({ id, name: names.get(id), sets, mode: best.mode, days: best.days, last: best.days[best.days.length - 1] });
  }
  return out.sort((a, b) => (a.last.day < b.last.day ? 1 : a.last.day > b.last.day ? -1 : a.name.localeCompare(b.name)));
}

/** The "Exercises" card. `all` = show every exercise instead of the most recent few. */
export function exerciseCard(all) {
  const list = summaries();
  let body;
  if (!list.length) {
    body = '<p class="pg-empty">Log a set on the Gym page and its progress shows up here.</p>';
  } else {
    const shown = all ? list : list.slice(0, COLLAPSED);
    body = `<div class="pg-list">${shown.map((x) => `<button class="pg-row" data-ex="${esc(x.id)}">
        <span><b>${esc(x.name)}</b><small>${x.days.length} ${x.days.length === 1 ? 'day' : 'days'} · last ${esc(fmtDay(x.last.day, 'md'))}</small></span>
        <span class="pg-val">${esc(valueText(x.mode, x.last.value))}<small>${x.mode === 'weighted' ? 'est. 1RM' : 'best set'}</small></span>
      </button>`).join('')}</div>
      ${list.length > COLLAPSED ? `<button class="linkbtn" data-act="${all ? 'fewer-ex' : 'more-ex'}">${all ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}`;
  }
  return `<div class="card"><div class="lbl">Exercise progress</div><div class="sub">Best set of each day since December 1</div>${body}</div>`;
}

/** Sheet for one exercise: chart of the best set per day, then the sets by day. */
export function openExercise(id, width) {
  const x = summaries().find((e) => e.id === id);
  if (!x) return;
  sheet({
    title: x.name,
    render(body) {
      const byDay = new Map();
      for (const s of sortSets(x.sets)) {
        if (!byDay.has(s.date)) byDay.set(s.date, []);
        byDay.get(s.date).push(s);
      }
      const days = [...byDay.keys()].sort().reverse();
      const top = x.days.reduce((a, b) => (b.value > a.value ? b : a));
      const lines = days.map((d) => `<div class="set-line"><span>${esc(fmtDay(d, 'short'))}</span><span class="pg-sets">${byDay.get(d).map((s) => `<i>${esc(setText(s))}</i>`).join('')}</span></div>`).join('');
      body.innerHTML = `<div class="pg-readout" id="exRead"><span>Best set of each day · ${x.mode === 'weighted' ? 'estimated 1RM' : 'reps'}</span></div>
        <div class="pg-chart" id="exChart"></div>
        <p class="hint" id="exNote"></p>
        <div class="set-section"><h3>Best since December 1</h3>
          <div class="set-line"><span>${esc(valueText(x.mode, top.value))}${x.mode === 'weighted' ? ' est. 1RM' : ''}</span><span class="muted">${esc(setText(top.set))} · ${esc(fmtDay(top.day, 'md'))}</span></div></div>
        <div class="set-section"><h3>Sets by day</h3>${lines}</div>`;
      const pts = x.days.map((d) => ({ x: dayNum(d.day), y: d.value, d }));
      const [x0, x1] = xDomain(pts[0].x, pts[pts.length - 1].x);
      const ys = pts.map((p) => p.y);
      const span = Math.max(...ys) - Math.min(...ys);
      const pad = Math.max(span * 0.12, x.mode === 'weighted' ? 2 : 0.5);
      const dom = niceDomain(Math.min(...ys) - pad, Math.max(...ys) + pad, 3);
      const chart = lineChart({
        width: width, height: 170, x: [x0, x1], y: [dom.lo, dom.hi], yTicks: dom.ticks, yFmt: (v) => num(v),
        xTicks: dayTicks(x0, x1, 4).map((n) => ({ x: n, label: esc(fmtDay(dayOfNum(n), 'md')) })),
        lines: [{ cls: 'ch-trend', pts: pts.map((p) => [p.x, p.y]) }], dots: pts.map((p) => [p.x, p.y]),
        endDot: pts.length > 1 ? [pts[pts.length - 1].x, pts[pts.length - 1].y] : null,
      });
      const host = body.querySelector('#exChart');
      host.innerHTML = chart.svg;
      const read = body.querySelector('#exRead');
      attachScrub(host, chart, pts.map((p) => ({ x: p.x, y: p.y, y2: null })), (i) => {
        const d = pts[i].d;
        read.innerHTML = `<span>${esc(fmtDay(d.day, 'short'))} · <b>${esc(valueText(x.mode, d.value))}</b> · ${esc(setText(d.set))}</span>`;
      });
      if (pts.length === 1) body.querySelector('#exNote').textContent = 'One day so far. Log another session to see progress.';
    },
  });
}
