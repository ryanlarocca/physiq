// Progress page: per-exercise progress (best set of each day since the reset) and its sheet.
// Exercises with grips / styles (pull-ups, curls) chart each one separately; pull-ups and dips chart
// body weight + added weight as an estimated 1RM (Ryan 2026-12-10).
import { store } from '../store.js';
import { fmtDay } from '../lib/dates.js';
import { esc, fmt, sheet } from '../ui.js';
import { sortSets, gripOf, gripLabel, variantsFor, isBodyweightLift } from '../lib/gym.js';
import { SINCE_DAY, bestByDay, bodyWeightOn, dayNum, dayOfNum, xDomain } from '../lib/trend.js';
import { lineChart, niceDomain, dayTicks, attachScrub } from '../lib/chart.js';

export const EXERCISE_TABLES = ['gym_exercises', 'gym_sets', 'weights'];
const COLLAPSED = 8;
const num = (n) => String(+Number(n).toFixed(1));

const valueText = (mode, v) => (mode === 'bodyweight' ? `${num(v)} reps` : `${fmt.cal(v)} lb`);
const valueSub = (mode) => (mode === 'weighted' ? 'est. 1RM' : mode === 'load' ? 'est. 1RM, body + added' : 'best set');
const setText = (s) => `${Number(s.weight_lbs) > 0 ? num(s.weight_lbs) : 'BW'} × ${num(s.reps)}${gripOf(s.grip) ? ` · ${gripOf(s.grip).short}` : ''}`;

/** One exercise's sets split by grip / style (sets with none = key null), each with its best per day. */
function groupsOf(exercise, sets, bodyLoad) {
  const kind = variantsFor(exercise);
  const keyOf = (s) => (kind && kind.options.some((o) => o.key === s.grip) ? s.grip : null);
  const map = new Map();
  for (const s of sets) {
    const k = keyOf(s);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(s);
  }
  const order = kind ? [...kind.options.map((o) => o.key), null] : [null];
  return order.filter((k) => map.has(k)).map((k) => {
    const best = bestByDay(map.get(k), bodyLoad ? { bodyLoad } : {});
    return { key: k, label: k ? gripLabel(k) : (kind && map.size > 1 ? kind.none : ''), sets: map.get(k), mode: best.mode, days: best.days };
  }).filter((g) => g.days.length);
}

/** Exercises with sets on or after SINCE_DAY, most recently trained first. */
function summaries() {
  const exs = new Map(store.all('gym_exercises').map((e) => [e.id, e]));
  const weights = store.all('weights');
  const byEx = new Map();
  for (const s of store.all('gym_sets')) {
    if (s.date < SINCE_DAY || !exs.has(s.exercise_id)) continue;
    if (!byEx.has(s.exercise_id)) byEx.set(s.exercise_id, []);
    byEx.get(s.exercise_id).push(s);
  }
  const out = [];
  for (const [id, sets] of byEx) {
    const ex = exs.get(id);
    const bodyLoad = isBodyweightLift(ex) ? (day) => bodyWeightOn(weights, day) : null;
    const groups = groupsOf(ex, sets, bodyLoad);
    if (!groups.length) continue;
    const latest = sortSets(sets.filter((s) => s.date >= SINCE_DAY)).pop();
    const main = groups.find((g) => g.sets.includes(latest)) || groups[0];
    const allDays = new Set(groups.flatMap((g) => g.days.map((d) => d.day)));
    const lastDay = [...allDays].sort().pop();
    out.push({ id, name: ex.name, groups, main, dayCount: allDays.size, lastDay, last: main.days[main.days.length - 1] });
  }
  return out.sort((a, b) => (a.lastDay < b.lastDay ? 1 : a.lastDay > b.lastDay ? -1 : a.name.localeCompare(b.name)));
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
        <span><b>${esc(x.name)}</b><small>${x.dayCount} ${x.dayCount === 1 ? 'day' : 'days'} · last ${esc(fmtDay(x.lastDay, 'md'))}${x.main.label ? ` · ${esc(x.main.label)}` : ''}</small></span>
        <span class="pg-val">${esc(valueText(x.main.mode, x.last.value))}<small>${valueSub(x.main.mode)}</small></span>
      </button>`).join('')}</div>
      ${list.length > COLLAPSED ? `<button class="linkbtn" data-act="${all ? 'fewer-ex' : 'more-ex'}">${all ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}`;
  }
  return `<div class="card"><div class="lbl">Exercise progress</div><div class="sub">Best set of each day since December 1</div>${body}</div>`;
}

/** Sheet for one exercise: chart of the best set per day (one grip / style at a time), then the sets by day. */
export function openExercise(id, width) {
  const x = summaries().find((e) => e.id === id);
  if (!x) return;
  sheet({
    title: x.name,
    render(body) {
      const picker = x.groups.length > 1
        ? `<div class="seg grip-seg pg-variant" id="exVar" role="group" aria-label="Grip or style">${x.groups.map((g, i) => `<button type="button" data-g="${i}">${esc(g.label)}</button>`).join('')}</div>`
        : '';
      body.innerHTML = `${picker}<div id="exBody"></div>`;
      const host0 = body.querySelector('#exBody');
      const draw = (g) => {
        body.querySelectorAll('#exVar [data-g]').forEach((b) => {
          const on = x.groups[Number(b.dataset.g)] === g;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', String(on));
        });
        const byDay = new Map();
        for (const s of sortSets(g.sets)) {
          if (!byDay.has(s.date)) byDay.set(s.date, []);
          byDay.get(s.date).push(s);
        }
        const days = [...byDay.keys()].sort().reverse();
        const top = g.days.reduce((a, b) => (b.value > a.value ? b : a));
        const loadNote = (d) => (g.mode === 'load' ? ` · ${fmt.cal(d.load)} lb moved` : '');
        const lines = days.map((d) => `<div class="set-line"><span>${esc(fmtDay(d, 'short'))}</span><span class="pg-sets">${byDay.get(d).map((s) => `<i>${esc(setText(s))}</i>`).join('')}</span></div>`).join('');
        const what = g.mode === 'weighted' ? 'estimated 1RM' : g.mode === 'load' ? 'estimated 1RM (your body weight that day + added weight)' : 'reps';
        host0.innerHTML = `<div class="pg-readout" id="exRead"><span>Best set of each day${g.label ? ` · ${esc(g.label)}` : ''} · ${what}</span></div>
          <div class="pg-chart" id="exChart"></div>
          <p class="hint" id="exNote"></p>
          <div class="set-section"><h3>Best since December 1${g.label ? ` · ${esc(g.label)}` : ''}</h3>
            <div class="set-line"><span>${esc(valueText(g.mode, top.value))}${g.mode !== 'bodyweight' ? ' est. 1RM' : ''}</span><span class="muted">${esc(setText(top.set))}${esc(loadNote(top))} · ${esc(fmtDay(top.day, 'md'))}</span></div></div>
          <div class="set-section"><h3>Sets by day</h3>${lines}</div>`;
        const pts = g.days.map((d) => ({ x: dayNum(d.day), y: d.value, d }));
        const [x0, x1] = xDomain(pts[0].x, pts[pts.length - 1].x);
        const ys = pts.map((p) => p.y);
        const span = Math.max(...ys) - Math.min(...ys);
        const pad = Math.max(span * 0.12, g.mode === 'bodyweight' ? 0.5 : 2);
        const dom = niceDomain(Math.min(...ys) - pad, Math.max(...ys) + pad, 3);
        const chart = lineChart({
          width: width, height: 170, x: [x0, x1], y: [dom.lo, dom.hi], yTicks: dom.ticks, yFmt: (v) => num(v),
          xTicks: dayTicks(x0, x1, 4).map((n) => ({ x: n, label: esc(fmtDay(dayOfNum(n), 'md')) })),
          lines: [{ cls: 'ch-trend', pts: pts.map((p) => [p.x, p.y]) }], dots: pts.map((p) => [p.x, p.y]),
          endDot: pts.length > 1 ? [pts[pts.length - 1].x, pts[pts.length - 1].y] : null,
        });
        const host = host0.querySelector('#exChart');
        host.innerHTML = chart.svg;
        const read = host0.querySelector('#exRead');
        attachScrub(host, chart, pts.map((p) => ({ x: p.x, y: p.y, y2: null })), (i) => {
          const d = pts[i].d;
          read.innerHTML = `<span>${esc(fmtDay(d.day, 'short'))} · <b>${esc(valueText(g.mode, d.value))}</b> · ${esc(setText(d.set))}${esc(loadNote(d))}</span>`;
        });
        if (pts.length === 1) host0.querySelector('#exNote').textContent = 'One day so far. Log another session to see progress.';
      };
      body.querySelectorAll('#exVar [data-g]').forEach((b) => { b.onclick = () => draw(x.groups[Number(b.dataset.g)]); });
      draw(x.main);
    },
  });
}
