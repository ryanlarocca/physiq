// Local calendar-day helpers. A "day" is always the string 'YYYY-MM-DD' in the phone's own time zone.
// Nothing in the app may parse a day string with `new Date('YYYY-MM-DD')` (that is UTC); use this file.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n) => String(n).padStart(2, '0');

/** Local day of an instant (Date or ms). */
export function toDay(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function today(now = new Date()) {
  return toDay(now);
}

function parts(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error(`Bad day: ${day}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Local Date at noon (noon keeps DST shifts from changing the calendar day). */
export function parseDay(day) {
  const [y, m, d] = parts(day);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function addDays(day, n) {
  const [y, m, d] = parts(day);
  return toDay(new Date(y, m - 1, d + n, 12, 0, 0, 0));
}

/** Whole days from a to b (b - a). */
export function daysBetween(a, b) {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/** Monday of the week containing `day`. */
export function weekStart(day) {
  const dow = parseDay(day).getDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

/**
 * Styles: 'long' Tuesday, December 1 · 'short' Mon, Nov 30 · 'md' Nov 28 · 'wd' Mon ·
 * 'full' Nov 28, 2026 · 'month' December 2026
 */
export function fmtDay(day, style = 'long') {
  const d = parseDay(day);
  const mon = MONTHS[d.getMonth()];
  const wd = WEEKDAYS[d.getDay()];
  switch (style) {
    case 'long': return `${wd}, ${mon} ${d.getDate()}`;
    case 'short': return `${wd.slice(0, 3)}, ${mon.slice(0, 3)} ${d.getDate()}`;
    case 'md': return `${mon.slice(0, 3)} ${d.getDate()}`;
    case 'wd': return wd.slice(0, 3);
    case 'full': return `${mon.slice(0, 3)} ${d.getDate()}, ${d.getFullYear()}`;
    case 'month': return `${mon} ${d.getFullYear()}`;
    default: throw new Error(`Bad style: ${style}`);
  }
}

/** Value for <input type="datetime-local"> from an instant (local time, minutes). */
export function toLocalInput(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${toDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Instant (Date) from a datetime-local value, read as local time. */
export function fromLocalInput(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(str);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
}
