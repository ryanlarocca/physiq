// Gym maths and formatting (pure; no DOM, no store). Everything that looks at history goes through
// sinceReset(): Ryan reset his history on 2026-12-01, so nothing dated earlier exists as far as the app is concerned.

export const RESET_DAY = '2026-12-01';

/** Up to 2 decimals, no trailing zeros: 120 -> "120", 52.5 -> "52.5". */
export const fmtNum = (n) => String(+Number(n).toFixed(2));

export const isBodyweight = (set) => Number(set.weight_lbs) === 0;

/** "120 × 10", or "BW × 12" when the weight is 0. */
export function fmtSet(set) {
  return `${isBodyweight(set) ? 'BW' : fmtNum(set.weight_lbs)} × ${fmtNum(set.reps)}`;
}

// Set variations (Ryan 2026-12-10), stored per set in gym_sets.grip (null = not set). The column is
// named for the first kind (pull-up grips); curls store their style in it too.
export const GRIPS = [
  { key: 'biceps', label: 'Biceps grip', short: 'Biceps' },
  { key: 'open', label: 'Open grip', short: 'Open' },
  { key: 'open_biceps', label: 'Open biceps grip', short: 'Open biceps' },
];
export const CURL_STYLES = [
  { key: 'freestyle', label: 'Freestyle', short: 'Freestyle' },
  { key: 'isolated', label: 'Isolated', short: 'Isolated' },
];
const KINDS = [
  { name: 'Grip', none: 'Grip not set', options: GRIPS, test: (n) => /\b(?:pull|chin)[\s-]?ups?\b/i.test(n) },
  { name: 'Style', none: 'Style not set', options: CURL_STYLES, test: (n) => /\bcurls?\b/i.test(n) && !/\b(?:leg|hamstring)\b/i.test(n) },
];
const ALL_OPTIONS = KINDS.flatMap((k) => k.options);
/** The variation buttons an exercise gets ({ name, none, options }), or null. */
export const variantsFor = (exercise) => (exercise ? KINDS.find((k) => k.test(String(exercise.name || ''))) || null : null);
// Push / Pull / Legs (Ryan 2026-12-10): the Gym exercise list is split by day type. The group comes
// from the exercise's name; gym_exercises.split (push | pull | legs) is set only when he picks a
// different one by hand. Checked in this order: legs, push, pull ("Leg Press" is legs, "Triceps Rope
// Pulldown" is push).
export const SPLITS = [{ key: 'push', label: 'Push' }, { key: 'pull', label: 'Pull' }, { key: 'legs', label: 'Legs' }];
const LEGS_RE = /\b(?:squats?|legs?|lunges?|deadlifts?|rdls?|calf|calves|hip thrusts?|glutes?|hamstrings?|quads?|step[\s-]?ups?)\b/i;
const PUSH_RE = /\b(?:triceps?|bench|press(?:es)?|fly|flys|flyes|flies|dips?|push[\s-]?ups?|chest|shoulders?|lateral raises?|overhead|skull[\s-]?crushers?)\b/i;
const PULL_RE = /\b(?:pull[\s-]?ups?|pull[\s-]?downs?|rows?|curls?|chin[\s-]?ups?|lats?|shrugs?|face pulls?|rear delts?|back)\b/i;

/** Push / pull / legs from a name, or null when the name doesn't say. */
export function splitFromName(name) {
  const n = String(name || '');
  if (LEGS_RE.test(n)) return 'legs';
  if (PUSH_RE.test(n)) return 'push';
  if (PULL_RE.test(n)) return 'pull';
  return null;
}

/** An exercise's group: the one he picked, else from its name, else null. */
export function splitOf(exercise) {
  if (!exercise) return null;
  if (SPLITS.some((g) => g.key === exercise.split)) return exercise.split;
  return splitFromName(exercise.name);
}

/**
 * Which tab the Gym list opens on: the group of the first exercise he logged today; before any set
 * today, the group trained longest ago (never trained counts as longest), which is the next day of a
 * push / pull / legs rotation.
 */
export function pickSplit({ exercises, sets, day }) {
  for (const { exercise } of sessionExercises(sets, exercises, day)) {
    const k = splitOf(exercise);
    if (k) return k;
  }
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const last = new Map();
  for (const s of sinceReset(sets)) {
    if (s.date >= day) continue;
    const k = splitOf(byId.get(s.exercise_id));
    if (k && (!last.has(k) || s.date > last.get(k))) last.set(k, s.date);
  }
  let best = null;
  for (const { key } of SPLITS) {
    const d = last.get(key) || '';
    if (!best || d < best.d) best = { key, d };
  }
  return best.key;
}

/** Lifts where he moves his own body (pull-ups, chin-ups, dips, push-ups): a set's weight is ADDED weight. */
export const isBodyweightLift = (exercise) => !!exercise && /\b(?:pull|chin|push)[\s-]?ups?\b|\bdips?\b/i.test(String(exercise.name || ''));
export const hasGrips = (exercise) => !!variantsFor(exercise) && variantsFor(exercise).options === GRIPS;
export const gripOf = (key) => ALL_OPTIONS.find((g) => g.key === key) || null;
export const gripLabel = (key) => (gripOf(key) ? gripOf(key).label : '');

/** fmtSet plus the grip, short: "BW × 7 · Biceps". Sets with no grip read like fmtSet. */
export function fmtSetGrip(set) {
  const g = gripOf(set.grip);
  return g ? `${fmtSet(set)} · ${g.short}` : fmtSet(set);
}

/** Estimated one-rep max (Epley). Only meaningful for weighted sets. */
export const e1rm = (set) => Number(set.weight_lbs) * (1 + Number(set.reps) / 30);

/** Rows dated on or after the reset day. `key` is the date column ('date' for sets and cardio). */
export const sinceReset = (rows, key = 'date') => rows.filter((r) => r[key] >= RESET_DAY);

const stamp = (r) => `${r.date}|${r.created_at || ''}`;

/** Oldest first by day, then by when it was logged; rows with no timestamp keep their given order. */
export function sortSets(sets) {
  return sets
    .map((s, i) => [s, i])
    .sort((a, b) => (stamp(a[0]) < stamp(b[0]) ? -1 : stamp(a[0]) > stamp(b[0]) ? 1 : a[1] - b[1]))
    .map((p) => p[0]);
}

export const setsOf = (sets, exerciseId) => sortSets(sinceReset(sets).filter((s) => s.exercise_id === exerciseId));

/**
 * Best sets of a list: weighted = highest estimated one-rep max (ties: heavier, then more reps),
 * bodyweight = most reps. An exercise with both kinds reports both.
 */
export function bestOf(sets) {
  let weighted = null;
  let bodyweight = null;
  for (const s of sets) {
    if (!(Number(s.reps) > 0)) continue;
    if (isBodyweight(s)) {
      if (!bodyweight || Number(s.reps) > Number(bodyweight.reps)) bodyweight = s;
    } else if (!weighted
      || e1rm(s) > e1rm(weighted)
      || (e1rm(s) === e1rm(weighted) && Number(s.weight_lbs) > Number(weighted.weight_lbs))) {
      weighted = s;
    }
  }
  return { weighted, bodyweight };
}

/** Best since the reset for one exercise. */
export const bestSinceReset = (sets, exerciseId) => bestOf(setsOf(sets, exerciseId));

/**
 * Best since the reset, one entry per variation used (grip / style), in option order; sets with none come last
 * (grip null). [{ grip, best: { weighted, bodyweight } }]
 */
export function bestByGrip(sets, exerciseId) {
  const groups = new Map();
  for (const s of setsOf(sets, exerciseId)) {
    const k = gripOf(s.grip) ? s.grip : null;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  return [...ALL_OPTIONS.map((g) => g.key), null]
    .filter((k) => groups.has(k))
    .map((k) => ({ grip: k, best: bestOf(groups.get(k)) }));
}

/** The one set that stands for a day: the best weighted set, else the most-reps bodyweight set. */
export function daySummarySet(sets) {
  const b = bestOf(sets);
  return b.weighted || b.bodyweight;
}

/** Days with sets for one exercise, newest day first; sets inside a day in the order logged. */
export function sessionsByDay(sets, exerciseId) {
  const byDay = new Map();
  for (const s of setsOf(sets, exerciseId)) {
    if (!byDay.has(s.date)) byDay.set(s.date, []);
    byDay.get(s.date).push(s);
  }
  return [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, list]) => ({ day, sets: list }));
}

/** The most recent earlier day (before `day`) with sets: { day, sets, best } or null. */
export function lastTime(sets, exerciseId, day) {
  const prev = sessionsByDay(sets, exerciseId).find((d) => d.day < day);
  return prev ? { day: prev.day, sets: prev.sets, best: daySummarySet(prev.sets) } : null;
}

/** The last set logged for an exercise (any day), used to prefill the log sheet. */
export function lastSet(sets, exerciseId) {
  const all = setsOf(sets, exerciseId);
  return all.length ? all[all.length - 1] : null;
}

/** Exercises that have sets on `day`, in the order he started them: [{ exercise, sets }]. */
export function sessionExercises(sets, exercises, day) {
  const rows = sortSets(sinceReset(sets).filter((s) => s.date === day));
  const order = [];
  const map = new Map();
  for (const s of rows) {
    if (!map.has(s.exercise_id)) { map.set(s.exercise_id, []); order.push(s.exercise_id); }
    map.get(s.exercise_id).push(s);
  }
  const byId = new Map(exercises.map((e) => [e.id, e]));
  return order.filter((id) => byId.has(id)).map((id) => ({ exercise: byId.get(id), sets: map.get(id) }));
}

/** Most recently used first. A new exercise with no sets counts from the moment it was added. */
export function orderExercises(exercises, sets) {
  const used = new Map();
  for (const s of sinceReset(sets)) {
    const k = stamp(s);
    if (!used.has(s.exercise_id) || k > used.get(s.exercise_id)) used.set(s.exercise_id, k);
  }
  const key = (e) => used.get(e.id) || (e.created_at ? `${e.created_at.slice(0, 10)}|${e.created_at}` : '');
  return exercises
    .map((e, i) => [e, i])
    .sort((a, b) => (key(a[0]) < key(b[0]) ? 1 : key(a[0]) > key(b[0]) ? -1 : a[1] - b[1]))
    .map((p) => p[0]);
}

export const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** An existing exercise with the same name (case-insensitive), ignoring `exceptId`. */
export function findDuplicate(exercises, name, exceptId = null) {
  const n = cleanName(name).toLowerCase();
  return exercises.find((e) => e.id !== exceptId && cleanName(e.name).toLowerCase() === n) || null;
}

const parseNum = (v) => {
  const t = String(v ?? '').trim().replace(',', '.');
  return t === '' || !/^\d*\.?\d+$|^\d+\.$/.test(t) ? NaN : Number(t);
};
export { parseNum };

/** Weight (0 is valid, and is what bodyweight stores) and reps (> 0). */
export function validateSet({ weight, reps, bodyweight }) {
  const r = parseNum(reps);
  if (!(r > 0)) return { error: 'Enter the reps, like 10' };
  if (bodyweight) return { weight: 0, reps: r };
  const w = parseNum(weight);
  if (Number.isNaN(w)) return { error: 'Enter the weight, like 120 (or switch on Bodyweight)' };
  return { weight: w, reps: r };
}

/** Minutes (> 0); speed and incline are optional (blank = none). */
export function validateCardio({ name, minutes, speed, incline }) {
  const n = cleanName(name);
  if (!n) return { error: 'Give the cardio a name, like Treadmill' };
  const m = parseNum(minutes);
  if (!(m > 0)) return { error: 'Enter the minutes, like 20' };
  const opt = (v) => (String(v ?? '').trim() === '' ? null : parseNum(v));
  const sp = opt(speed);
  const inc = opt(incline);
  if (Number.isNaN(sp) || Number.isNaN(inc)) return { error: 'Speed and incline are numbers, or leave them blank' };
  return { name: n, minutes: m, speed: sp, incline: inc };
}

/** "Treadmill · 20 min · 3.5 mph · 5% incline" */
export function fmtCardio(c) {
  const parts = [c.exercise_name, `${fmtNum(c.duration_minutes)} min`];
  if (c.speed_mph != null && c.speed_mph !== '') parts.push(`${fmtNum(c.speed_mph)} mph`);
  if (c.incline_pct != null && c.incline_pct !== '') parts.push(`${fmtNum(c.incline_pct)}% incline`);
  return parts.join(' · ');
}
