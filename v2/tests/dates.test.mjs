import test from 'node:test';
import assert from 'node:assert/strict';
import { today, toDay, addDays, parseDay, weekStart, daysBetween, fmtDay, toLocalInput, fromLocalInput } from '../js/lib/dates.js';

test('runs in a time zone with DST (use TZ=America/Los_Angeles)', () => {
  assert.ok(process.env.TZ, 'set TZ to test local-day behaviour');
});

test('parseDay is local noon, never UTC midnight', () => {
  const d = parseDay('2026-12-01');
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 11);
  assert.equal(d.getDate(), 1);
  assert.equal(d.getHours(), 12);
});

test('today() uses the local calendar day late in the evening', () => {
  // 2026-12-01 23:30 local: UTC is already Dec 2 in Los Angeles
  assert.equal(today(new Date(2026, 11, 1, 23, 30)), '2026-12-01');
  assert.equal(toDay(new Date(2026, 11, 1, 0, 5)), '2026-12-01');
});

test('addDays crosses month, year and DST boundaries', () => {
  assert.equal(addDays('2026-12-01', -1), '2026-11-30');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-07', 1), '2026-03-08'); // US spring forward on Mar 8 2026
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(addDays('2026-11-01', 1), '2026-11-02'); // fall back on Nov 1 2026
  assert.equal(addDays('2026-11-01', -1), '2026-10-31');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});

test('daysBetween is exact across DST and signed', () => {
  assert.equal(daysBetween('2026-03-01', '2026-03-31'), 30);
  assert.equal(daysBetween('2026-10-25', '2026-11-05'), 11);
  assert.equal(daysBetween('2026-12-05', '2026-12-01'), -4);
  assert.equal(daysBetween('2026-11-28', '2026-12-01'), 3);
  assert.equal(daysBetween('2026-12-01', '2026-12-01'), 0);
});

test('weekStart is Monday', () => {
  assert.equal(weekStart('2026-12-01'), '2026-11-30'); // Tuesday
  assert.equal(weekStart('2026-11-30'), '2026-11-30'); // Monday
  assert.equal(weekStart('2026-12-06'), '2026-11-30'); // Sunday belongs to the week before
  assert.equal(weekStart('2026-12-07'), '2026-12-07');
  assert.equal(weekStart('2027-01-01'), '2026-12-28');
});

test('fmtDay styles', () => {
  assert.equal(fmtDay('2026-12-01', 'long'), 'Tuesday, December 1');
  assert.equal(fmtDay('2026-11-30', 'short'), 'Mon, Nov 30');
  assert.equal(fmtDay('2026-11-28', 'md'), 'Nov 28');
  assert.equal(fmtDay('2026-11-28', 'wd'), 'Sat');
  assert.equal(fmtDay('2026-11-28', 'full'), 'Nov 28, 2026');
  assert.equal(fmtDay('2026-12-01', 'month'), 'December 2026');
});

test('bad input throws', () => {
  assert.throws(() => parseDay('2026-1-1'));
  assert.throws(() => fmtDay('2026-12-01', 'nope'));
});

test('datetime-local round trip is local', () => {
  const d = new Date(2026, 11, 1, 21, 5);
  assert.equal(toLocalInput(d), '2026-12-01T21:05');
  assert.equal(fromLocalInput('2026-12-01T21:05').getTime(), d.getTime());
  assert.equal(fromLocalInput('nope'), null);
});
