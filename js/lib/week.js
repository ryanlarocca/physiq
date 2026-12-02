// Gym days in the Monday–Sunday week containing `day`.
// A day counts once. source = 'sets' if any set was logged, else 'cardio', else 'manual' (hand-marked only).
import { weekStart, addDays } from './dates.js';

export function gymWeek({ sets = [], cardio = [], gymDays = [], day }) {
  const start = weekStart(day);
  const end = addDays(start, 6);
  const inWeek = (d) => d >= start && d <= end;
  const found = new Map();
  for (const s of gymDays) if (inWeek(s.day)) found.set(s.day, 'manual');
  for (const c of cardio) if (inWeek(c.date)) found.set(c.date, 'cardio');
  for (const s of sets) if (inWeek(s.date)) found.set(s.date, 'sets');
  const days = [...found.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, source]) => ({ day: d, source }));
  return { start, days, count: days.length };
}
