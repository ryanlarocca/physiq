import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SINCE_DAY, buildSeries, cropSeries, availableRanges, rangeStart, rangeChange, perWeek, pace, weekAverages, streak,
  weekStarts, bucketFrom, calorieWeeks, gymWeeks, targetChanges, bestByDay, bodyWeightOn, xDomain, dayNum,
} from '../js/lib/trend.js';
import { addDays } from '../js/lib/dates.js';
import { niceDomain, dayTicks } from '../js/lib/chart.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);
const W = (date, weight) => ({ date, weight });
// daily weigh-ins from Dec 1: weight(i) for i = 0..n-1
const run = (n, f, start = SINCE_DAY) => Array.from({ length: n }, (_, i) => W(addDays(start, i), f(i)));

test('trend averages the weigh-ins in the 7 calendar days ending that day, gaps included', () => {
  // Dec 1, Dec 2, Dec 5 (skipped 3 and 4), Dec 9
  const s = buildSeries([W('2026-12-01', 200), W('2026-12-02', 198), W('2026-12-05', 196), W('2026-12-09', 194)]);
  near(s[0].trend, 200);
  near(s[1].trend, 199);
  near(s[2].trend, (200 + 198 + 196) / 3); // a skipped day does not count as a zero or a repeat
  near(s[3].trend, (196 + 194) / 2); // window is Dec 3..Dec 9: Dec 1 and Dec 2 have dropped out
  assert.deepEqual(s.map((p) => p.weight), [200, 198, 196, 194]);
});

test('trend ignores anything before the reset and bad rows', () => {
  const s = buildSeries([W('2026-11-30', 250), W('2026-12-01', 200), W('2026-12-02', 'x'), W('2026-12-03', 0)]);
  assert.equal(s.length, 1);
  near(s[0].trend, 200);
});

test('cropping to a range does not change trend values on shared days', () => {
  const rows = run(40, (i) => 200 - i * 0.2 + (i % 3));
  const full = buildSeries(rows);
  const today = addDays(SINCE_DAY, 39);
  for (const key of ['2W', '1M', 'All']) {
    const crop = cropSeries(full, rangeStart(key, today, full[0].day));
    for (const p of crop) assert.deepEqual(p, full.find((q) => q.day === p.day));
  }
  assert.equal(cropSeries(full, rangeStart('2W', today, SINCE_DAY)).length, 14);
  assert.equal(cropSeries(full, rangeStart('1M', today, SINCE_DAY)).length, 30);
  assert.equal(cropSeries(full, rangeStart('All', today, SINCE_DAY)).length, 40);
});

test('the 7-day trend at a day is the same whatever range is chosen (not recomputed from visible points)', () => {
  const rows = run(30, (i) => 190 + (i % 7));
  const full = buildSeries(rows);
  const last = full[full.length - 1];
  const manual = rows.slice(-7).reduce((a, r) => a + r.weight, 0) / 7;
  near(last.trend, manual);
  near(cropSeries(full, addDays(last.day, -2)).at(-1).trend, manual); // a 3-day crop still reports the 7-day value
});

test('30-day line appears only after 30 calendar days of history', () => {
  const s = buildSeries(run(35, () => 190));
  assert.equal(s[28].trend30, null);
  assert.equal(s[29].trend30, 190);
  assert.equal(s[34].trend30, 190);
  assert.equal(buildSeries(run(10, () => 190)).every((p) => p.trend30 == null), true);
});

test('range tabs: 3M / 6M / 1Y only once the data spans them', () => {
  assert.deepEqual(availableRanges('2026-12-01', '2026-12-01'), ['2W', '1M', 'All']);
  assert.deepEqual(availableRanges('2026-12-01', '2027-02-27'), ['2W', '1M', 'All']); // 89 days
  assert.deepEqual(availableRanges('2026-12-01', '2027-02-28'), ['2W', '1M', '3M', 'All']); // 90 days
  assert.deepEqual(availableRanges('2026-12-01', '2027-06-01'), ['2W', '1M', '3M', '6M', 'All']);
  assert.deepEqual(availableRanges('2026-12-01', '2027-12-01'), ['2W', '1M', '3M', '6M', '1Y', 'All']);
  assert.equal(rangeStart('2W', '2026-12-20', '2026-12-01'), '2026-12-07');
  assert.equal(rangeStart('2W', '2026-12-05', '2026-12-01'), '2026-12-01'); // never before the reset
});

test('change and per-week rate over the range', () => {
  const s = buildSeries(run(29, (i) => 200 - i * 0.25)); // exactly -1.75 lb/week on the raw line
  const pts = cropSeries(s, '2026-12-01');
  near(perWeek(pts), -1.75, 1e-9 + 0.4); // trend lags the raw line by a few days but is parallel after day 7
  const late = cropSeries(s, addDays(SINCE_DAY, 8));
  near(perWeek(late), -1.75, 1e-9);
  assert.ok(rangeChange(pts) < 0);
  near(rangeChange(late), late.at(-1).trend - late[0].trend);
  assert.equal(perWeek(cropSeries(s, addDays(SINCE_DAY, 25))), null); // under a week of days
  assert.equal(perWeek([]), null);
  assert.equal(rangeChange(s.slice(0, 1)), null);
});

const band = { low: 190, high: 191 };

test('pace heading toward the band gives a date', () => {
  // 0.1 lb/day down (0.7/week), steady for 3 weeks
  const s = buildSeries(run(21, (i) => 200 - i * 0.1));
  const today = addDays(SINCE_DAY, 20);
  const p = pace(s, { ...band, today });
  assert.equal(p.state, 'toward');
  near(p.perWeek, -0.7, 1e-6);
  const trendNow = s.at(-1).trend; // 198.7 (a 7-day mean lags 0.3 behind)
  assert.equal(p.days, Math.ceil((191 - trendNow) / -0.1 - 1e-9));
  assert.equal(p.day, addDays(today, p.days));
});

test('pace uses only the last 14 days, so it does not go stale', () => {
  // 3 weeks flat at 200, then dropping 0.2/day for 14 days
  const rows = [...run(21, () => 200), ...run(14, (i) => 200 - (i + 1) * 0.2, addDays(SINCE_DAY, 21))];
  const s = buildSeries(rows);
  const today = addDays(SINCE_DAY, 34);
  const p = pace(s, { ...band, today });
  assert.equal(p.state, 'toward');
  assert.ok(p.perWeek < -1.0, `steep recent rate expected, got ${p.perWeek}`);
});

test('pace heading away or flat is hidden', () => {
  const up = buildSeries(run(14, (i) => 195 + i * 0.1));
  assert.equal(pace(up, { ...band, today: addDays(SINCE_DAY, 13) }).state, 'away');
  const flat = buildSeries(run(14, () => 195));
  assert.equal(pace(flat, { ...band, today: addDays(SINCE_DAY, 13) }).state, 'away');
});

test('pace from below the band heads up to its low edge', () => {
  const s = buildSeries(run(14, (i) => 180 + i * 0.2));
  const p = pace(s, { low: 190, high: 191, today: addDays(SINCE_DAY, 13) });
  assert.equal(p.state, 'toward');
  assert.ok(p.perWeek > 0);
});

test('pace inside the band says so; too little data says few', () => {
  const inside = buildSeries(run(10, (i) => 190.5 - i * 0.01));
  assert.equal(pace(inside, { ...band, today: addDays(SINCE_DAY, 9) }).state, 'inside');
  const six = buildSeries(run(6, (i) => 200 - i));
  assert.equal(pace(six, { ...band, today: addDays(SINCE_DAY, 5) }).state, 'few');
  assert.equal(pace([], { ...band, today: SINCE_DAY }).state, 'few');
  const stale = buildSeries(run(10, (i) => 200 - i * 0.3));
  assert.equal(pace(stale, { ...band, today: addDays(SINCE_DAY, 40) }).state, 'few'); // nothing in the last 14 days
});

test('pace date is never in the past and absurdly far dates are hidden', () => {
  const crawl = buildSeries(run(14, (i) => 200 - i * 0.01));
  assert.equal(pace(crawl, { ...band, today: addDays(SINCE_DAY, 13) }).state, 'away');
});

test('this week vs last week averages (Monday to Sunday)', () => {
  // 2026-12-09 is a Wednesday. This week = Dec 7.., last week = Nov 30..Dec 6.
  const rows = [W('2026-12-01', 200), W('2026-12-04', 198), W('2026-12-07', 196), W('2026-12-09', 194)];
  const w = weekAverages(rows, '2026-12-09');
  near(w.thisWeek.avg, 195);
  near(w.lastWeek.avg, 199);
  assert.equal(weekAverages([W('2026-12-09', 194)], '2026-12-09').lastWeek, null);
  assert.equal(weekAverages([], '2026-12-09').thisWeek, null);
});

test('week buckets across a year boundary', () => {
  assert.deepEqual(weekStarts('2027-01-06', 8), ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']);
  assert.deepEqual(weekStarts('2027-01-06', 3), ['2026-12-21', '2026-12-28', '2027-01-04']);
  assert.deepEqual(weekStarts('2026-12-01', 8), ['2026-11-30']);
  assert.equal(bucketFrom('2026-11-30'), SINCE_DAY);
  assert.equal(bucketFrom('2026-12-07'), '2026-12-07');
  const starts = weekStarts('2027-01-06', 8);
  const log = [
    { day: '2026-12-30', kcal: 3000 }, { day: '2026-12-30', kcal: 200 }, // one day, 3200
    { day: '2027-01-01', kcal: 2400 },
    { day: '2027-01-05', kcal: 2800 },
    { day: '2026-11-30', kcal: 9999 }, // before the reset: ignored
  ];
  const cw = calorieWeeks(log, starts);
  assert.equal(cw[0].avg, null); // Nov 30 week had only pre-reset food
  const crossing = cw.find((w) => w.start === '2026-12-28');
  assert.equal(crossing.days, 2);
  near(crossing.avg, (3200 + 2400) / 2); // Dec 30 + Jan 1, same week across the new year
  near(cw.find((w) => w.start === '2027-01-04').avg, 2800);
  assert.equal(cw.find((w) => w.start === '2026-12-07').avg, null); // days without food are not zeros
});

test('gym sessions per week across a year boundary', () => {
  const starts = weekStarts('2027-01-06', 3);
  const g = gymWeeks({
    sets: [{ date: '2026-12-29' }, { date: '2026-12-29' }, { date: '2027-01-02' }],
    cardio: [{ date: '2026-12-31' }],
    gymDays: [{ day: '2027-01-05' }, { day: '2027-01-02' }],
  }, starts);
  assert.deepEqual(g, [{ start: '2026-12-21', count: 0 }, { start: '2026-12-28', count: 3 }, { start: '2027-01-04', count: 1 }]);
});

test('streak ends today, ends yesterday, or is broken', () => {
  const today = '2026-12-10';
  assert.deepEqual(streak(['2026-12-08', '2026-12-09', '2026-12-10'], today), { count: 3, endsToday: true });
  assert.deepEqual(streak(['2026-12-07', '2026-12-08', '2026-12-09'], today), { count: 3, endsToday: false });
  assert.deepEqual(streak(['2026-12-06', '2026-12-07', '2026-12-08'], today), { count: 0, endsToday: false });
  assert.deepEqual(streak(['2026-12-05', '2026-12-07', '2026-12-09', '2026-12-10'], today), { count: 2, endsToday: true });
  assert.deepEqual(streak([], today), { count: 0, endsToday: false });
  // across the year boundary, by calendar days (no UTC skip)
  assert.deepEqual(streak(['2026-12-30', '2026-12-31', '2027-01-01'], '2027-01-01'), { count: 3, endsToday: true });
});

test('target changes: first row is the start, equal calories are not changes', () => {
  assert.deepEqual(targetChanges([]), []);
  assert.deepEqual(targetChanges([{ effective_day: '2026-12-01', calories: 3250 }]), []);
  const h = [
    { effective_day: '2026-12-20', calories: 3000 }, { effective_day: '2026-12-01', calories: 3250 },
    { effective_day: '2026-12-25', calories: 3000 }, { effective_day: '2027-01-03', calories: 2900 },
  ];
  assert.deepEqual(targetChanges(h), [{ day: '2026-12-20', calories: 3000 }, { day: '2027-01-03', calories: 2900 }]);
});

test('exercise bests: weighted uses estimated 1RM, bodyweight uses reps, nothing before the reset', () => {
  const sets = [
    { date: '2026-12-02', weight_lbs: 100, reps: 10 }, { date: '2026-12-02', weight_lbs: 120, reps: 5 },
    { date: '2026-12-09', weight_lbs: 110, reps: 10 }, { date: '2026-11-20', weight_lbs: 300, reps: 10 },
    { date: '2026-12-09', weight_lbs: 0, reps: 20 },
  ];
  const b = bestByDay(sets);
  assert.equal(b.mode, 'weighted');
  assert.deepEqual(b.days.map((d) => d.day), ['2026-12-02', '2026-12-09']);
  near(b.days[0].value, 120 * (1 + 5 / 30)); // 140 beats 100 x 10 = 133.3
  assert.equal(b.days[0].set.weight_lbs, 120);
  near(b.days[1].value, 110 * (1 + 10 / 30));
  const bw = bestByDay([{ date: '2026-12-02', weight_lbs: 0, reps: 12 }, { date: '2026-12-02', weight_lbs: 0, reps: 15 }]);
  assert.equal(bw.mode, 'bodyweight');
  assert.equal(bw.days[0].value, 15);
  assert.deepEqual(bestByDay([{ date: '2026-11-01', weight_lbs: 50, reps: 5 }]).days, []);
});

test('x domain and chart helpers', () => {
  assert.deepEqual(xDomain(10, 10), [10, 16]);
  assert.deepEqual(xDomain(0, 3), [0, 6]);
  assert.deepEqual(xDomain(0, 40), [0, 40]);
  assert.equal(dayNum('2026-12-08'), 7);
  const d = niceDomain(190.3, 197.2, 4);
  assert.ok(d.lo <= 190.3 && d.hi >= 197.2);
  assert.ok(d.ticks.length >= 3 && d.ticks.length <= 7);
  const flat = niceDomain(195, 195, 4);
  assert.ok(flat.lo < 195 && flat.hi > 195);
  assert.deepEqual(dayTicks(0, 44, 4), [0, 15, 29, 44]);
  assert.deepEqual(dayTicks(7, 7, 4), [7]);
  assert.deepEqual(dayTicks(0, 6, 4), [0, 2, 4, 6]);
});

test('body weight on a day: latest weigh-in on or before, else the first after', () => {
  const w = [{ date: '2026-12-01', weight: 196.4 }, { date: '2026-12-04', weight: 199.4 }, { date: '2026-12-10', weight: 200.6 }];
  assert.equal(bodyWeightOn(w, '2026-12-07'), 199.4);
  assert.equal(bodyWeightOn(w, '2026-12-10'), 200.6);
  assert.equal(bodyWeightOn([{ date: '2026-12-05', weight: 198 }], '2026-12-02'), 198);
  assert.equal(bodyWeightOn([], '2026-12-02'), null);
});

test('bodyweight lifts with a body weight: est. 1RM of body + added weight (load mode)', () => {
  const bodyLoad = (day) => (day === '2026-12-10' ? 200 : 190);
  const b = bestByDay([
    { date: '2026-12-10', weight_lbs: 0, reps: 7 },
    { date: '2026-12-10', weight_lbs: 0, reps: 6 },
    { date: '2026-12-17', weight_lbs: 0, reps: 8 },
    { date: '2026-12-17', weight_lbs: 25, reps: 3 },
  ], { bodyLoad });
  assert.equal(b.mode, 'load');
  assert.equal(b.days[0].value.toFixed(2), (200 * (1 + 7 / 30)).toFixed(2));
  assert.equal(b.days[0].load, 200);
  // 190 x 8 = 240.67 vs (190 + 25) x 3 = 236.5 -> the 8-rep set wins
  assert.equal(b.days[1].set.reps, 8);
  // no body weight known -> plain reps, as before
  assert.equal(bestByDay([{ date: '2026-12-10', weight_lbs: 0, reps: 7 }], { bodyLoad: () => null }).mode, 'bodyweight');
});
