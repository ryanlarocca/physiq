// Progress: weight trend chart, weekly calories and gym bars, weight log, per-exercise progress.
// Everything since December 1 only. All numbers come from lib/trend.js; drawing from lib/chart.js.
import { store } from '../store.js';
import { today, fmtDay } from '../lib/dates.js';
import { esc, fmt, sheet, toast, busy, confirmSheet } from '../ui.js';
import * as settings from './settings.js';
import * as T from '../lib/trend.js';
import { lineChart, barChart, attachScrub, niceDomain, dayTicks } from '../lib/chart.js';
import { exerciseCard, openExercise, EXERCISE_TABLES } from './progress-exercises.js';
import * as checkin from './checkin.js';

const RELEVANT = ['weights', 'settings', 'target_history', 'food_log', 'gym_sets', 'gym_cardio', 'gym_days', ...EXERCISE_TABLES, ...checkin.CHECKIN_TABLES];
const GEAR = '<svg viewBox="0 0 24 24"><path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.4"/><circle cx="8" cy="16" r="2.4"/></svg>';
const MIN_TREND_DAYS = 3; // weigh-in days needed before any trend is shown
const WEEKS_SHOWN = 8;
const LOG_COLLAPSED = 14;
const CHART_H = 200;
const BARS_H = 150;

let root = null;
let range = 'All';
let selectedDay = null; // the day last read on the weight chart
let logAll = false;
let exAll = false;
let ciAll = false;
let dirty = false;
let renderedDay = null;
let renderedWidth = 0;
let resizeTimer = null;

const num = (n) => String(+Number(n).toFixed(1));
const signed = (n) => (Math.abs(n) < 0.05 ? '0.0' : `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(1)}`);
const kcalShort = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Inner width of a full-width card: the page (max 520) minus view and card padding. */
function cardWidth() {
  return Math.max(240, Math.min(520, document.documentElement.clientWidth || 393) - 36 - 34);
}

export function mount(el) {
  root = el;
  root.addEventListener('click', onClick);
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (root && !root.hidden && cardWidth() !== renderedWidth) render(); }, 150);
  });
  render();
}

export function show() {
  if (dirty || renderedDay !== today() || renderedWidth !== cardWidth()) render();
}

export function refresh(changed) {
  if (!RELEVANT.some((t) => changed.has(t))) return;
  if (root.hidden) { dirty = true; return; }
  render();
}

// ---------- weight card ----------

function weightCard(s, day, width) {
  const weights = store.all('weights');
  const series = T.buildSeries(weights);
  if (!series.length) {
    return { html: `<div class="card"><div class="lbl">Weight</div>
      <p class="pg-empty">No weigh-ins yet. Log your weight on the Today page and your trend starts here.</p></div>`, wire() {} };
  }
  const first = series[0].day;
  const last = series[series.length - 1];
  const ranges = T.availableRanges(first, day);
  if (!ranges.includes(range)) range = 'All';
  const startDay = T.rangeStart(range, day, first);
  const pts = T.cropSeries(series, startDay);
  const hasTrend = series.length >= MIN_TREND_DAYS;
  const low = s.weight_target_low != null ? Number(s.weight_target_low) : null;
  const high = s.weight_target_high != null ? Number(s.weight_target_high) : null;
  const band = low != null && high != null ? { lo: Math.min(low, high), hi: Math.max(low, high) } : null;
  const bandText = band ? `${num(band.lo)}–${num(band.hi)}` : '';

  // chart
  let chartHtml = '<p class="pg-empty">No weigh-ins in this range.</p>';
  let chart = null;
  let scrubPts = [];
  if (pts.length) {
    const [x0, x1] = T.xDomain(T.dayNum(startDay), T.dayNum(day));
    const vals = [];
    for (const p of pts) { vals.push(p.weight); if (hasTrend) vals.push(p.trend); if (p.trend30 != null) vals.push(p.trend30); }
    // the target band stays OUT of the y-range (v1 0d34c6b): the chart zooms to his weigh-ins; an off-range band is clipped
    const lo = Math.min(...vals); const hi = Math.max(...vals);
    const pad = Math.max((hi - lo) * 0.06, 0.3);
    const dom = niceDomain(lo - pad, hi + pad, 4);
    const lines = [];
    if (hasTrend) lines.push({ cls: 'ch-trend', pts: pts.map((p) => [T.dayNum(p.day), p.trend]) });
    const long = pts.filter((p) => p.trend30 != null);
    if (long.length) lines.unshift({ cls: 'ch-trend30', pts: long.map((p) => [T.dayNum(p.day), p.trend30]) });
    const markers = T.targetChanges(store.all('target_history'))
      .filter((m) => T.dayNum(m.day) >= x0 && T.dayNum(m.day) <= x1)
      .map((m) => ({ x: T.dayNum(m.day), label: `target → ${fmt.cal(m.calories)} cal` }));
    const lastPt = pts[pts.length - 1];
    chart = lineChart({
      width, height: CHART_H, x: [x0, x1], y: [dom.lo, dom.hi], yTicks: dom.ticks, yFmt: (v) => num(v),
      xTicks: dayTicks(x0, x1, 4).map((n) => ({ x: n, label: esc(fmtDay(T.dayOfNum(n), 'md')) })),
      band, markers, lines, dots: pts.map((p) => [T.dayNum(p.day), p.weight]),
      endDot: hasTrend && lastPt === last ? [T.dayNum(lastPt.day), lastPt.trend] : null,
    });
    chartHtml = chart.svg;
    scrubPts = pts.map((p) => ({ x: T.dayNum(p.day), y: p.weight, y2: hasTrend ? p.trend : null }));
  }

  const legend = `<div class="pg-legend">
    ${hasTrend ? '<span><i class="sw line"></i>Trend (7-day)</span>' : ''}
    ${pts.some((p) => p.trend30 != null) ? '<span><i class="sw line thin"></i>30-day</span>' : ''}
    <span><i class="sw dotsw"></i>Daily weigh-in</span>
    ${band ? `<span><i class="sw bandsw"></i>Target ${esc(bandText)}</span>` : ''}</div>`;

  // tiles
  const change = hasTrend ? T.rangeChange(pts) : null;
  const rate = hasTrend ? T.perWeek(pts) : null;
  const tiles = `<div class="pg-tiles">
    <div><div class="lbl">${last.day === day ? 'Today' : 'Latest'}</div><div class="v">${fmt.lb(last.weight)}</div></div>
    <div><div class="lbl">Trend</div><div class="v">${hasTrend ? fmt.lb(last.trend) : '—'}</div></div>
    <div><div class="lbl">${range === 'All' ? 'Since Dec 1' : `Since ${esc(fmtDay(pts.length ? pts[0].day : startDay, 'md'))}`}</div><div class="v">${change == null ? '—' : signed(change)}</div></div>
    <div><div class="lbl">Per week</div><div class="v">${rate == null ? '—' : signed(rate)}</div></div></div>`;

  // pace line
  let paceHtml;
  if (!hasTrend) paceHtml = '<p class="pg-note">More days needed. Log a few more weigh-ins to see your trend.</p>';
  else if (!band) paceHtml = '<p class="pg-note">Set a weight target in Settings to see your pace.</p>';
  else {
    const p = T.pace(series, { low: band.lo, high: band.hi, today: day });
    if (p.state === 'toward') paceHtml = `<p class="pg-pace">On this pace you reach <b>${esc(bandText)}</b> around <b>${esc(fmtDay(p.day, 'full'))}</b>.</p>`;
    else if (p.state === 'inside') paceHtml = `<p class="pg-pace">Your trend is inside the <b>${esc(bandText)}</b> target.</p>`;
    else if (p.state === 'few') paceHtml = '<p class="pg-note">Your pace shows once you have a week of weigh-ins.</p>';
    else paceHtml = '';
  }

  // this week vs last week, streak
  const wk = T.weekAverages(weights, day);
  const compare = wk.thisWeek && wk.lastWeek
    ? `<div class="pg-line"><span>This week <b>${fmt.lb(wk.thisWeek.avg)}</b></span><span>Last week <b>${fmt.lb(wk.lastWeek.avg)}</b></span><span class="pg-delta">${signed(wk.thisWeek.avg - wk.lastWeek.avg)}</span></div>` : '';
  const st = T.streak(series.map((p) => p.day), day);
  const streakText = st.count
    ? `<b>${plural(st.count, 'day')}</b>${st.endsToday ? '' : ' · weigh in today to keep it going'}`
    : 'Weigh in today to start a streak';
  const streak = `<div class="pg-line"><span>Weigh-in streak</span><span class="pg-streak">${streakText}</span></div>`;

  const html = `<div class="card pg-weight"><div class="lbl">Weight</div>
    <div class="seg pg-tabs">${ranges.map((k) => `<button data-range="${k}" class="${k === range ? 'on' : ''}">${k}</button>`).join('')}</div>
    <div class="pg-readout" id="pgRead">${scrubPts.length > 1 ? '<span>Tap or drag the chart to read a day</span>' : ''}</div>
    <div class="pg-chart" id="pgChart">${chartHtml}</div>${legend}${tiles}${paceHtml}${compare}${streak}</div>`;

  const wire = () => {
    if (!chart || !scrubPts.length) return;
    const read = root.querySelector('#pgRead');
    const scrub = attachScrub(root.querySelector('#pgChart'), chart, scrubPts, (i) => {
      const p = pts[i];
      selectedDay = p.day;
      read.innerHTML = `<span>${esc(fmtDay(p.day, 'short'))} · <b>${fmt.lb(p.weight)} lb</b>${hasTrend ? ` · trend <b>${fmt.lb(p.trend)}</b>` : ''}</span>`;
    });
    const keep = selectedDay ? pts.findIndex((p) => p.day === selectedDay) : -1;
    if (keep >= 0 && scrubPts.length > 1) scrub.select(keep);
  };
  return { html, wire };
}

// ---------- weekly bars ----------

function caloriesCard(s, day, width) {
  const weeks = T.calorieWeeks(store.all('food_log'), T.weekStarts(day, WEEKS_SHOWN));
  const target = Number(s.calories) || 0;
  if (weeks.every((w) => w.avg == null)) {
    return `<div class="card"><div class="lbl">Calories per day, by week</div><p class="pg-empty">Log food and your weekly averages show up here.</p></div>`;
  }
  const max = Math.max(target, ...weeks.map((w) => w.avg || 0)) * 1.1;
  const svg = barChart({
    width, height: BARS_H, max, line: { value: target },
    bars: weeks.map((w) => ({ label: esc(fmtDay(T.bucketFrom(w.start), 'md')), value: w.avg, text: kcalShort(w.avg || 0) })),
  });
  return `<div class="card"><div class="lbl">Calories per day, by week</div>
    <div class="sub">Average of days with food logged · dashed line is your target, ${fmt.cal(target)}</div>
    <div class="pg-bars">${svg}</div></div>`;
}

function gymCard(s, day, width) {
  const weeks = T.gymWeeks({ sets: store.all('gym_sets'), cardio: store.all('gym_cardio'), gymDays: store.all('gym_days') }, T.weekStarts(day, WEEKS_SHOWN));
  const goal = Number(s.gym_goal) || 3;
  if (weeks.every((w) => w.count === 0)) {
    return `<div class="card"><div class="lbl">Gym sessions per week</div><p class="pg-empty">Log a set, or tap a circle on Today, and your weeks show up here.</p></div>`;
  }
  const svg = barChart({
    width, height: BARS_H, max: Math.max(goal, ...weeks.map((w) => w.count)) * 1.2, line: { value: goal },
    bars: weeks.map((w) => ({ label: esc(fmtDay(T.bucketFrom(w.start), 'md')), value: w.count, text: String(w.count) })),
  });
  return `<div class="card"><div class="lbl">Gym sessions per week</div>
    <div class="sub">Dashed line is your goal, ${goal} a week</div><div class="pg-bars">${svg}</div></div>`;
}

// ---------- weight log ----------

function logCard() {
  const rows = store.all('weights').filter((r) => r.date >= T.SINCE_DAY).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!rows.length) return '';
  const shown = logAll ? rows : rows.slice(0, LOG_COLLAPSED);
  const list = shown.map((r) => {
    const prev = rows[rows.indexOf(r) + 1];
    return `<button class="pg-row" data-day="${esc(r.date)}"><span><b>${esc(fmtDay(r.date, 'full'))}</b></span>
      <span class="pg-val">${fmt.lb(r.weight)}<small>${prev ? signed(r.weight - prev.weight) : ''}</small></span></button>`;
  }).join('');
  return `<div class="card"><div class="lbl">Weight log</div><div class="sub">Tap a day to change or delete it</div>
    <div class="pg-list">${list}</div>
    ${rows.length > LOG_COLLAPSED ? `<button class="linkbtn" data-act="${logAll ? 'fewer-log' : 'more-log'}">${logAll ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}</div>`;
}

function openWeighIn(date) {
  const row = store.all('weights').find((r) => r.date === date);
  if (!row) return;
  sheet({
    title: fmtDay(date, 'full'),
    render(body, close) {
      body.innerHTML = `<div class="field-row"><label for="peW">Weight (lb)</label>
          <input id="peW" class="field" type="text" inputmode="decimal" autocomplete="off" value="${esc(num(row.weight))}"></div>
        <p class="hint" id="peHint"></p>
        <button class="btn wide" id="peSave">Save</button>
        <button class="btn danger wide" id="peDel">Delete this weigh-in</button>`;
      const input = body.querySelector('#peW');
      const hint = body.querySelector('#peHint');
      const save = body.querySelector('#peSave');
      save.onclick = () => busy(save, Promise.resolve().then(() => {
        const v = parseFloat(input.value.replace(',', '.'));
        if (!(v >= 50 && v <= 700)) { hint.textContent = 'Enter your weight, like 196.4'; return; }
        const weight = Math.round(v * 10) / 10;
        store.put('weights', { date, weight });
        close();
        toast(`Weight updated · ${fmt.lb(weight)} lb`);
      }));
      const del = body.querySelector('#peDel');
      del.onclick = async () => {
        if (!(await confirmSheet(`Delete the ${fmtDay(date, 'full')} weigh-in (${fmt.lb(row.weight)} lb)?`, 'Delete'))) return;
        store.remove('weights', date);
        close();
        toast('Weigh-in deleted', { undo: () => store.put('weights', { date, weight: row.weight }) });
      };
    },
  });
}

// ---------- page ----------

function render() {
  if (!root) return;
  const s = store.one('settings');
  const day = today();
  const width = cardWidth();
  const keepHeight = root.offsetHeight;
  if (keepHeight) root.style.minHeight = `${keepHeight}px`; // a shorter page for one frame would jump the scroll
  renderedDay = day;
  renderedWidth = width;
  dirty = false;
  const w = weightCard(s, day, width);
  root.innerHTML = `<div class="view-head">
      <div><div class="eyebrow">Since December 1</div><h1>Progress</h1></div>
      <button class="gear" data-act="settings" aria-label="Settings">${GEAR}</button>
    </div>${w.html}${checkin.progressCard(ciAll)}${caloriesCard(s, day, width)}${gymCard(s, day, width)}${logCard()}${exerciseCard(exAll)}`;
  w.wire();
  requestAnimationFrame(() => { if (root) root.style.minHeight = ''; });
}

function onClick(e) {
  const tab = e.target.closest('[data-range]');
  if (tab) { range = tab.dataset.range; selectedDay = null; return render(); }
  const row = e.target.closest('[data-day]');
  if (row) return openWeighIn(row.dataset.day);
  const ex = e.target.closest('[data-ex]');
  if (ex) return openExercise(ex.dataset.ex, Math.min(520, document.documentElement.clientWidth || 393) - 40);
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  if (act === 'ci-more' || act === 'ci-fewer') { ciAll = act === 'ci-more'; return render(); }
  if (act.startsWith('ci-') && checkin.handle(b)) return;
  if (act === 'settings') return settings.open();
  if (act === 'more-log' || act === 'fewer-log') { logAll = act === 'more-log'; return render(); }
  if (act === 'more-ex' || act === 'fewer-ex') { exAll = act === 'more-ex'; return render(); }
}
