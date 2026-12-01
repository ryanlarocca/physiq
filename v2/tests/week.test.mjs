import test from 'node:test';
import assert from 'node:assert/strict';
import { gymWeek } from '../js/lib/week.js';

const day = '2026-12-02'; // Wednesday; week = Nov 30 .. Dec 6

test('empty week', () => {
  const w = gymWeek({ day });
  assert.deepEqual(w, { start: '2026-11-30', days: [], count: 0 });
});

test('counts each day once with the right source', () => {
  const w = gymWeek({
    day,
    sets: [{ date: '2026-11-30' }, { date: '2026-11-30' }, { date: '2026-12-02' }],
    cardio: [{ date: '2026-12-01' }, { date: '2026-12-02' }],
    gymDays: [{ day: '2026-11-30' }, { day: '2026-12-03' }, { day: '2026-12-01' }],
  });
  assert.equal(w.count, 4);
  assert.deepEqual(w.days, [
    { day: '2026-11-30', source: 'sets' },
    { day: '2026-12-01', source: 'cardio' },
    { day: '2026-12-02', source: 'sets' },
    { day: '2026-12-03', source: 'manual' },
  ]);
});

test('Sunday belongs to the week that started Monday before; next Monday starts a new week', () => {
  const sun = gymWeek({ day: '2026-12-06', sets: [{ date: '2026-11-30' }, { date: '2026-12-07' }] });
  assert.equal(sun.start, '2026-11-30');
  assert.equal(sun.count, 1);
  const mon = gymWeek({ day: '2026-12-07', sets: [{ date: '2026-12-06' }, { date: '2026-12-07' }] });
  assert.equal(mon.start, '2026-12-07');
  assert.equal(mon.count, 1);
});

test('past the goal still counts every day', () => {
  const sets = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'].map((date) => ({ date }));
  assert.equal(gymWeek({ day, sets }).count, 4);
});
