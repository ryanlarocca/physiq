// Thursday check-in schedule (Ryan 12-10): front + side photo every Thursday, waist every other Thursday.
// The first check-in was Thu Dec 10, 2026 (baseline photo + 37 in waist); waist weeks count from it.
// A check-in covers its Thursday through the next Wednesday: a photo taken Friday still counts for that week.
// Pure functions on day strings; no DOM, so Node tests drive it directly.
import { addDays, daysBetween, parseDay } from './dates.js';

export const FIRST_CHECKIN = '2026-12-10';
export const THURSDAY = 4; // Date.getDay()
export const POSES = [{ key: 'front', label: 'Front' }, { key: 'side', label: 'Side' }];
export const poseLabel = (key) => (POSES.find((p) => p.key === key) || { label: key }).label;

/** The Thursday on or before `day` (the check-in that day belongs to). */
export function checkinOf(day) {
  const dow = parseDay(day).getDay();
  return addDays(day, -((dow - THURSDAY + 7) % 7));
}

/** Waist weeks: every other Thursday, counted from the first check-in (both directions). */
export function isWaistWeek(thursday) {
  const n = daysBetween(FIRST_CHECKIN, thursday);
  return ((n % 14) + 14) % 14 === 0;
}

/** The next check-in Thursday after `day`'s week, and the next one that includes waist. */
export function upcoming(day) {
  const thu = checkinOf(day);
  const next = addDays(thu, 7);
  const nextWaist = isWaistWeek(next) ? next : addDays(next, 7);
  return { next, nextWaist };
}

/**
 * Where this week's check-in stands.
 * photos: rows { day, pose }, measurements: rows { day, waist_in }.
 */
export function checkinStatus({ day, photos = [], measurements = [] }) {
  const thu = checkinOf(day);
  const end = addDays(thu, 6);
  const inWeek = (d) => d >= thu && d <= end;
  const has = (pose) => photos.some((p) => p.pose === pose && inWeek(p.day));
  const waistDue = isWaistWeek(thu);
  const waistRow = measurements.find((m) => inWeek(m.day) && m.waist_in != null) || null;
  const items = [
    { key: 'front', label: 'Front photo', done: has('front') },
    { key: 'side', label: 'Side photo', done: has('side') },
  ];
  if (waistDue) items.push({ key: 'waist', label: 'Waist', done: !!waistRow, value: waistRow ? Number(waistRow.waist_in) : null });
  const left = items.filter((i) => !i.done);
  return {
    thursday: thu,
    isThursday: day === thu,
    waistDue,
    items,
    left,
    done: left.length === 0,
    // Only someone who has logged a check-in photo or waist gets the Today card and the pop-up; anyone else starts
    // from the Progress page (keeps the app quiet for other users, and for the throwaway test users).
    started: photos.length > 0 || measurements.some((m) => m.waist_in != null),
  };
}

/** Today page: always on a Thursday; Friday to Wednesday only while something is still to do. */
export function showCard(status) {
  if (!status.started) return false;
  return status.isThursday || !status.done;
}

/** In-app pop-up: once on a check-in Thursday, only while something is still to do. */
export function shouldPrompt(status, alreadyShown) {
  return status.started && status.isThursday && !status.done && !alreadyShown;
}

/** Photos grouped by day, newest day first: [{ day, photos: [front, side, ...] }]. */
export function photoDays(photos) {
  const by = new Map();
  for (const p of photos) {
    if (!by.has(p.day)) by.set(p.day, []);
    by.get(p.day).push(p);
  }
  const order = (pose) => { const i = POSES.findIndex((x) => x.key === pose); return i < 0 ? 99 : i; };
  return [...by.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, list]) => ({ day, photos: list.sort((a, b) => order(a.pose) - order(b.pose) || (String(a.created_at || '') < String(b.created_at || '') ? -1 : 1)) }));
}

/** Waist rows newest first, each with the change from the one before it. */
export function waistLog(measurements) {
  const rows = measurements.filter((m) => m.waist_in != null).sort((a, b) => (a.day < b.day ? 1 : -1));
  return rows.map((r, i) => ({ day: r.day, waist: Number(r.waist_in), change: rows[i + 1] ? Number(r.waist_in) - Number(rows[i + 1].waist_in) : null }));
}

/** Storage path for a new photo: <user>/<day>-<pose>-<id>.jpg (the first folder is what the bucket policy checks). */
export function photoPath(userId, day, pose, id) {
  return `${userId}/${day}-${pose}-${id}.jpg`;
}
