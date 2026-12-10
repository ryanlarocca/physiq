// Progress maths. Pure functions, no DOM, no store: everything takes plain rows and local-day strings.
// Days are 'YYYY-MM-DD' local calendar days; every date calculation goes through dates.js.
import { addDays, daysBetween, weekStart } from './dates.js';
import { gymWeek } from './week.js';

/** He reset his history on purpose: nothing before this day is ever shown or used. */
export const SINCE_DAY = '2026-12-01';

const TREND_DAYS = 7;
const LONG_TREND_DAYS = 30;
const PACE_WINDOW_DAYS = 14;
const MIN_TREND_DAYS = 7; // fewer calendar days of data than this: no pace, no per-week rate
const MAX_PACE_DAYS = 730;
const MIN_PACE_PER_WEEK = 0.05; // lb/week; a flatter slope counts as "not moving"

/** Day number: whole days from SINCE_DAY (the chart's x axis). */
export const dayNum = (day) => daysBetween(SINCE_DAY, day);
export const dayOfNum = (n) => addDays(SINCE_DAY, n);

/** x range for a chart from day numbers a..b: at least a week wide, never starting before a (so never before the reset). */
export function xDomain(a, b) {
  if (b <= a) return [a, a + 6];
  return b - a < 6 ? [a, a + 6] : [a, b];
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * One point per calendar day that has a weigh-in, oldest first: { day, weight, trend, trend30 }.
 * trend = mean of the weigh-ins in the 7 calendar days ending that day (gaps are simply absent days,
 * so a skipped weigh-in never skews it). trend30 is the same over 30 days, null until the history
 * (first weigh-in to this day) covers 30 calendar days. Always computed over the full history.
 */
export function buildSeries(weights) {
  const byDay = new Map();
  for (const r of weights || []) {
    const w = Number(r.weight);
    if (r.date >= SINCE_DAY && Number.isFinite(w) && w > 0) byDay.set(r.date, w);
  }
  const days = [...byDay.keys()].sort();
  if (!days.length) return [];
  const first = days[0];
  const windowMean = (day, span) => {
    const vals = [];
    for (let i = 0; i < span; i++) {
      const v = byDay.get(addDays(day, -i));
      if (v != null) vals.push(v);
    }
    return mean(vals);
  };
  return days.map((day) => ({
    day,
    weight: byDay.get(day),
    trend: windowMean(day, TREND_DAYS),
    trend30: daysBetween(first, day) + 1 >= LONG_TREND_DAYS ? windowMean(day, LONG_TREND_DAYS) : null,
  }));
}

/** Points on or after startDay. Values keep what the full history gave them. */
export function cropSeries(series, startDay) {
  return startDay ? series.filter((p) => p.day >= startDay) : series.slice();
}

/** Calendar days spanned from the first to the last point, inclusive. */
export function spanDays(series) {
  return series.length ? daysBetween(series[0].day, series[series.length - 1].day) + 1 : 0;
}

const RANGE_DAYS = { '2W': 14, '1M': 30, '3M': 90, '6M': 180, '1Y': 365 };

/** Range tabs to offer: 2W, 1M, All always; 3M / 6M / 1Y once the data spans them. */
export function availableRanges(firstDay, today) {
  const span = firstDay ? daysBetween(firstDay, today) + 1 : 0;
  const keys = ['2W', '1M'];
  for (const k of ['3M', '6M', '1Y']) if (span >= RANGE_DAYS[k]) keys.push(k);
  keys.push('All');
  return keys;
}

/** First day shown for a range key (the range ends today). */
export function rangeStart(key, today, firstDay) {
  if (key === 'All' || !RANGE_DAYS[key]) return firstDay || today;
  const start = addDays(today, -(RANGE_DAYS[key] - 1));
  return start < SINCE_DAY ? SINCE_DAY : start;
}

/** Least-squares slope of trend against calendar days, in lb per day. null if it cannot be fitted. */
export function slopePerDay(points) {
  if (points.length < 2) return null;
  const x0 = points[0].day;
  const xs = points.map((p) => daysBetween(x0, p.day));
  const mx = mean(xs);
  const my = mean(points.map((p) => p.trend));
  let num = 0; let den = 0;
  points.forEach((p, i) => { num += (xs[i] - mx) * (p.trend - my); den += (xs[i] - mx) ** 2; });
  return den === 0 ? null : num / den;
}

/** Change in trend from the first day shown to the last. null with fewer than two days. */
export function rangeChange(points) {
  if (points.length < 2) return null;
  return points[points.length - 1].trend - points[0].trend;
}

/** Trend change per week over the points shown (needs 7 calendar days and 3 weigh-ins). null otherwise. */
export function perWeek(points) {
  if (points.length < 3 || spanDays(points) < MIN_TREND_DAYS) return null;
  const s = slopePerDay(points);
  return s == null ? null : s * 7;
}

/**
 * Where the trend reaches the target band, from a straight-line fit of the last 14 days of trend.
 * Returns { state: 'few' } (not enough data), { state: 'inside' }, { state: 'away' } (flat or heading
 * the wrong way), or { state: 'toward', day, days, perWeek } where day is when the trend reaches the
 * near edge of the band (the high edge from above, the low edge from below).
 */
export function pace(series, { low, high, today }) {
  const lo = Math.min(low, high);
  const hi = Math.max(low, high);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !series.length) return { state: 'few' };
  if (spanDays(series) < MIN_TREND_DAYS) return { state: 'few' };
  const window = series.filter((p) => p.day >= addDays(today, -(PACE_WINDOW_DAYS - 1)) && p.day <= today);
  if (window.length < 3) return { state: 'few' };
  const last = window[window.length - 1];
  if (last.trend >= lo && last.trend <= hi) return { state: 'inside' };
  const slope = slopePerDay(window);
  if (slope == null) return { state: 'away' };
  const needed = last.trend > hi ? hi - last.trend : lo - last.trend; // negative from above
  if (needed * slope <= 0 || Math.abs(slope) * 7 < MIN_PACE_PER_WEEK) return { state: 'away' };
  const days = Math.ceil(needed / slope);
  if (days > MAX_PACE_DAYS) return { state: 'away' };
  const day = addDays(last.day, days);
  return { state: 'toward', day: day < today ? today : day, days, perWeek: slope * 7 };
}

/** Mean weigh-in of the Monday–Sunday week containing `today` (to today) and of the week before. */
export function weekAverages(weights, today) {
  const start = weekStart(today);
  const pick = (a, b) => {
    const vals = (weights || []).filter((r) => r.date >= SINCE_DAY && r.date >= a && r.date <= b && Number(r.weight) > 0).map((r) => Number(r.weight));
    return vals.length ? { avg: mean(vals), n: vals.length } : null;
  };
  return { thisWeek: pick(start, today), lastWeek: pick(addDays(start, -7), addDays(start, -1)) };
}

/** Consecutive calendar days with a weigh-in, ending today or yesterday. { count, endsToday }. */
export function streak(days, today) {
  const set = new Set(days);
  let end = null;
  if (set.has(today)) end = today;
  else if (set.has(addDays(today, -1))) end = addDays(today, -1);
  if (!end) return { count: 0, endsToday: false };
  let count = 0;
  for (let d = end; set.has(d); d = addDays(d, -1)) count += 1;
  return { count, endsToday: end === today };
}

/** Mondays of the last `max` weeks ending with the week of `today`, never before the week of SINCE_DAY. */
export function weekStarts(today, max = 8) {
  const out = [];
  const first = weekStart(SINCE_DAY);
  for (let s = weekStart(today); s >= first && out.length < max; s = addDays(s, -7)) out.unshift(s);
  return out;
}

/** First day a week bucket counts from: its Monday, but never before the reset. */
export const bucketFrom = (start) => (start < SINCE_DAY ? SINCE_DAY : start);

/** Average calories per day for each week; only days with food logged count. { start, avg|null, days }. */
export function calorieWeeks(foodLog, starts) {
  const perDay = new Map();
  for (const r of foodLog || []) {
    if (r.day < SINCE_DAY) continue;
    perDay.set(r.day, (perDay.get(r.day) || 0) + (Number(r.kcal) || 0));
  }
  return starts.map((start) => {
    const vals = [];
    for (let i = 0; i < 7; i++) {
      const v = perDay.get(addDays(start, i));
      if (v > 0) vals.push(v);
    }
    return { start, avg: vals.length ? mean(vals) : null, days: vals.length };
  });
}

/** Gym days per week via gymWeek. { start, count }. Only data from SINCE_DAY on is considered. */
export function gymWeeks({ sets, cardio, gymDays }, starts) {
  const s = (sets || []).filter((r) => r.date >= SINCE_DAY);
  const c = (cardio || []).filter((r) => r.date >= SINCE_DAY);
  const g = (gymDays || []).filter((r) => r.day >= SINCE_DAY);
  return starts.map((start) => ({ start, count: gymWeek({ sets: s, cardio: c, gymDays: g, day: start }).count }));
}

/** Days where the calorie target changed, oldest first. The very first row is the starting target, not a change. */
export function targetChanges(history) {
  const rows = [...(history || [])].sort((a, b) => (a.effective_day < b.effective_day ? -1 : a.effective_day > b.effective_day ? 1 : 0));
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    if (Number(rows[i].calories) !== Number(rows[i - 1].calories)) out.push({ day: rows[i].effective_day, calories: Number(rows[i].calories) });
  }
  return out;
}

/** Estimated one-rep max (Epley). */
export const oneRepMax = (weight, reps) => Number(weight) * (1 + Number(reps) / 30);

/** Body weight on a day: the latest weigh-in on or before it, else the first one after; null if none. */
export function bodyWeightOn(weights, day) {
  let before = null;
  let after = null;
  for (const w of weights || []) {
    const v = Number(w.weight);
    if (!(v > 0)) continue;
    if (w.date <= day) { if (!before || w.date > before.date) before = w; }
    else if (!after || w.date < after.date) after = w;
  }
  const hit = before || after;
  return hit ? Number(hit.weight) : null;
}

/**
 * Best set of each day for one exercise, oldest first, from sets on or after SINCE_DAY only.
 * Weighted exercises (any set with weight > 0): estimated 1RM over the weighted sets, with the set
 * that produced it. Bodyweight exercises (every set weight 0): most reps.
 * Bodyweight lifts (pull-ups, dips — opts.bodyLoad given, Ryan 2026-12-10): the load is his body
 * weight that day plus any added weight, so every set counts as weighted ('load').
 * -> { mode: 'weighted' | 'bodyweight' | 'load', days: [{ day, value, set, load? }] }
 */
export function bestByDay(sets, opts = {}) {
  const rows = (sets || []).filter((s) => s.date >= SINCE_DAY && Number(s.reps) > 0);
  const bodyLoad = typeof opts.bodyLoad === 'function' ? opts.bodyLoad : null;
  const loaded = !!bodyLoad && rows.length > 0 && rows.every((s) => bodyLoad(s.date) > 0);
  const weighted = !loaded && rows.some((s) => Number(s.weight_lbs) > 0);
  const best = new Map();
  for (const s of rows) {
    const w = Number(s.weight_lbs) || 0;
    if (weighted && !(w > 0)) continue;
    const load = loaded ? bodyLoad(s.date) + w : null;
    const value = loaded ? oneRepMax(load, s.reps) : weighted ? oneRepMax(w, s.reps) : Number(s.reps);
    const cur = best.get(s.date);
    if (!cur || value > cur.value) best.set(s.date, { day: s.date, value, set: s, ...(loaded ? { load } : {}) });
  }
  return { mode: loaded ? 'load' : weighted ? 'weighted' : 'bodyweight', days: [...best.values()].sort((a, b) => (a.day < b.day ? -1 : 1)) };
}
