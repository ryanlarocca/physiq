import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RESET_DAY, fmtSet, fmtNum, isBodyweight, e1rm, bestOf, bestSinceReset, lastTime, lastSet, sessionsByDay,
  sessionExercises, orderExercises, findDuplicate, validateSet, validateCardio, fmtCardio, sinceReset, daySummarySet,
  GRIPS, hasGrips, gripLabel, fmtSetGrip, bestByGrip, variantsFor, splitFromName, splitOf, pickSplit,
} from '../js/lib/gym.js';

const set = (exercise_id, date, w, reps, created_at) => ({ id: `${exercise_id}${date}${w}${reps}`, exercise_id, date, weight_lbs: w, reps, created_at });

test('reset day is 2026-12-01', () => assert.equal(RESET_DAY, '2026-12-01'));

test('formatting: weighted, bodyweight, decimals', () => {
  assert.equal(fmtSet(set('a', '2026-12-01', 120, 10)), '120 × 10');
  assert.equal(fmtSet(set('a', '2026-12-01', 0, 12)), 'BW × 12');
  assert.equal(fmtSet(set('a', '2026-12-01', '52.50', '8')), '52.5 × 8');
  assert.equal(fmtNum(7.0), '7');
  assert.equal(isBodyweight({ weight_lbs: '0' }), true);
  assert.equal(isBodyweight({ weight_lbs: 0.5 }), false);
});

test('best weighted set = highest estimated one-rep max', () => {
  const sets = [set('a', '2026-12-02', 100, 10), set('a', '2026-12-02', 120, 5), set('a', '2026-12-03', 110, 8)];
  // 100x10 = 133.3, 120x5 = 140, 110x8 = 139.3
  assert.equal(e1rm(sets[0]).toFixed(1), '133.3');
  assert.deepEqual(bestSinceReset(sets, 'a').weighted, sets[1]);
  assert.equal(bestSinceReset(sets, 'a').bodyweight, null);
});

test('best bodyweight set = most reps', () => {
  const sets = [set('d', '2026-12-02', 0, 12), set('d', '2026-12-03', 0, 15), set('d', '2026-12-04', 0, 9)];
  const b = bestSinceReset(sets, 'd');
  assert.equal(b.bodyweight.reps, 15);
  assert.equal(b.weighted, null);
});

test('an exercise with both kinds reports them separately', () => {
  const sets = [set('p', '2026-12-02', 0, 20), set('p', '2026-12-03', 25, 6), set('p', '2026-12-04', 0, 8)];
  const b = bestSinceReset(sets, 'p');
  assert.equal(b.bodyweight.reps, 20);
  assert.equal(b.weighted.weight_lbs, 25);
  assert.deepEqual(daySummarySet([sets[0], sets[1]]), sets[1]);
});

test('nothing before 2026-12-01 counts', () => {
  const sets = [set('a', '2026-11-30', 300, 10), set('a', '2026-12-01', 100, 5)];
  assert.equal(sinceReset(sets).length, 1);
  assert.equal(bestSinceReset(sets, 'a').weighted.weight_lbs, 100);
  assert.equal(lastTime(sets, 'a', '2026-12-05').day, '2026-12-01');
  assert.equal(lastTime([sets[0]], 'a', '2026-12-05'), null);
  assert.equal(lastSet([sets[0]], 'a'), null);
  assert.deepEqual(bestSinceReset([sets[0]], 'a'), { weighted: null, bodyweight: null });
  assert.equal(orderExercises([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], [sets[0]])[0].id, 'a');
});

test('last time: most recent earlier day, never today', () => {
  const sets = [
    set('a', '2026-12-02', 100, 10), set('a', '2026-12-04', 110, 8), set('a', '2026-12-04', 105, 10), set('a', '2026-12-09', 120, 6),
  ];
  const lt = lastTime(sets, 'a', '2026-12-09');
  assert.equal(lt.day, '2026-12-04');
  assert.equal(lt.sets.length, 2);
  assert.equal(fmtSet(lt.best), '105 × 10'); // 140 vs 139.3
  assert.equal(lastTime(sets, 'a', '2026-12-02'), null);
  assert.equal(lastTime(sets, 'zzz', '2026-12-09'), null);
});

test('last time for a bodyweight day is the most reps', () => {
  const sets = [set('d', '2026-12-02', 0, 12), set('d', '2026-12-02', 0, 10)];
  assert.equal(fmtSet(lastTime(sets, 'd', '2026-12-05').best), 'BW × 12');
});

test('sessions by day: newest day first, sets in logged order', () => {
  const sets = [
    set('a', '2026-12-03', 100, 8, '2026-12-03T10:05:00Z'), set('a', '2026-12-03', 90, 10, '2026-12-03T10:00:00Z'),
    set('a', '2026-12-05', 100, 9, '2026-12-05T10:00:00Z'), set('b', '2026-12-05', 5, 5),
  ];
  const d = sessionsByDay(sets, 'a');
  assert.deepEqual(d.map((x) => x.day), ['2026-12-05', '2026-12-03']);
  assert.deepEqual(d[1].sets.map(fmtSet), ['90 × 10', '100 × 8']);
  assert.equal(fmtSet(lastSet(sets, 'a')), '100 × 9');
});

test('today\'s session lists exercises in the order started', () => {
  const ex = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const sets = [
    set('b', '2026-12-05', 5, 5, '2026-12-05T09:00:00Z'), set('a', '2026-12-05', 1, 1, '2026-12-05T09:10:00Z'),
    set('b', '2026-12-05', 5, 6, '2026-12-05T09:20:00Z'), set('a', '2026-12-04', 1, 1),
  ];
  const s = sessionExercises(sets, ex, '2026-12-05');
  assert.deepEqual(s.map((x) => x.exercise.id), ['b', 'a']);
  assert.equal(s[0].sets.length, 2);
  assert.deepEqual(sessionExercises(sets, ex, '2026-12-06'), []);
});

test('exercise list: most recently used first; a new exercise counts from when it was added', () => {
  const ex = [
    { id: 'a', name: 'A', created_at: '2026-12-01T08:00:00Z' },
    { id: 'b', name: 'B', created_at: '2026-12-01T08:01:00Z' },
    { id: 'c', name: 'C', created_at: '2026-12-01T08:02:00Z' },
    { id: 'd', name: 'D', created_at: '2026-12-06T08:00:00Z' },
  ];
  const sets = [set('a', '2026-12-03', 1, 1, '2026-12-03T10:00:00Z'), set('b', '2026-12-05', 1, 1, '2026-12-05T10:00:00Z'), set('a', '2026-12-05', 1, 1, '2026-12-05T11:00:00Z')];
  assert.deepEqual(orderExercises(ex, sets).map((e) => e.id), ['d', 'a', 'b', 'c']);
  assert.deepEqual(orderExercises([ex[0], ex[2]], []).map((e) => e.id), ['c', 'a']);
});

test('duplicate names are matched case-insensitively and ignoring extra spaces', () => {
  const ex = [{ id: 'a', name: 'Lat Pulldown' }];
  assert.equal(findDuplicate(ex, '  lat   PULLDOWN ').id, 'a');
  assert.equal(findDuplicate(ex, 'lat pulldown', 'a'), null);
  assert.equal(findDuplicate(ex, 'Dips'), null);
});

test('set validation: zero weight valid, reps > 0, decimals allowed', () => {
  assert.deepEqual(validateSet({ weight: '0', reps: '12' }), { weight: 0, reps: 12 });
  assert.deepEqual(validateSet({ weight: '', reps: '12', bodyweight: true }), { weight: 0, reps: 12 });
  assert.deepEqual(validateSet({ weight: '52,5', reps: '8.5' }), { weight: 52.5, reps: 8.5 });
  assert.ok(validateSet({ weight: '100', reps: '0' }).error);
  assert.ok(validateSet({ weight: '100', reps: '' }).error);
  assert.ok(validateSet({ weight: '', reps: '8' }).error);
  assert.ok(validateSet({ weight: 'abc', reps: '8' }).error);
  assert.ok(validateSet({ weight: '-5', reps: '8' }).error);
});

test('cardio validation and formatting', () => {
  assert.deepEqual(validateCardio({ name: ' Treadmill ', minutes: '20', speed: '3.5', incline: '' }), { name: 'Treadmill', minutes: 20, speed: 3.5, incline: null });
  assert.ok(validateCardio({ name: '', minutes: '20' }).error);
  assert.ok(validateCardio({ name: 'Bike', minutes: '0' }).error);
  assert.ok(validateCardio({ name: 'Bike', minutes: '10', speed: 'x' }).error);
  assert.equal(fmtCardio({ exercise_name: 'Treadmill', duration_minutes: '20.0', speed_mph: '3.5', incline_pct: 5 }), 'Treadmill · 20 min · 3.5 mph · 5% incline');
  assert.equal(fmtCardio({ exercise_name: 'Bike', duration_minutes: 30, speed_mph: null, incline_pct: null }), 'Bike · 30 min');
});

test('grips: only pull-up / chin-up exercises get them', () => {
  for (const name of ['Pull-ups', 'Pull ups', 'pullups', 'Weighted Pull-up', 'Chin-ups']) assert.equal(hasGrips({ name }), true, name);
  for (const name of ['Lat Pulldown', 'Dips', 'Push-ups', 'Bench Press']) assert.equal(hasGrips({ name }), false, name);
  assert.equal(hasGrips(null), false);
});

test('grips: set text adds the short grip; unknown or missing grip reads like before', () => {
  assert.equal(fmtSetGrip({ weight_lbs: 0, reps: 7, grip: 'biceps' }), 'BW × 7 · Biceps');
  assert.equal(fmtSetGrip({ weight_lbs: 0, reps: 6, grip: 'open_biceps' }), 'BW × 6 · Open biceps');
  assert.equal(fmtSetGrip({ weight_lbs: 25, reps: 5, grip: null }), '25 × 5');
  assert.equal(fmtSetGrip({ weight_lbs: 0, reps: 5, grip: 'nonsense' }), 'BW × 5');
  assert.equal(gripLabel('open'), 'Open grip');
  assert.deepEqual(GRIPS.map((g) => g.key), ['biceps', 'open', 'open_biceps']);
});

test('grips: best since the reset is kept per grip, no-grip sets last', () => {
  const s = [
    { id: '1', exercise_id: 'p', date: '2026-12-10', weight_lbs: 0, reps: 7, grip: 'biceps' },
    { id: '2', exercise_id: 'p', date: '2026-12-10', weight_lbs: 0, reps: 6, grip: null },
    { id: '3', exercise_id: 'p', date: '2026-12-10', weight_lbs: 0, reps: 9, grip: 'open' },
    { id: '4', exercise_id: 'p', date: '2026-12-11', weight_lbs: 0, reps: 8, grip: 'biceps' },
    { id: '5', exercise_id: 'p', date: '2026-11-20', weight_lbs: 0, reps: 20, grip: 'open' },
  ];
  const b = bestByGrip(s, 'p');
  assert.deepEqual(b.map((g) => g.grip), ['biceps', 'open', null]);
  assert.equal(b[0].best.bodyweight.id, '4');
  assert.equal(b[1].best.bodyweight.id, '3');
  assert.equal(b[2].best.bodyweight.id, '2');
});

test('curl style: curls (not leg curls) get Freestyle / Isolated; pull-ups keep grips', () => {
  assert.deepEqual(variantsFor({ name: 'Barbell Curl' }).options.map((o) => o.key), ['freestyle', 'isolated']);
  assert.equal(variantsFor({ name: 'Barbell Curl' }).name, 'Style');
  assert.equal(variantsFor({ name: 'Hammer Curls' }).name, 'Style');
  assert.equal(variantsFor({ name: 'Leg Curl' }), null);
  assert.equal(variantsFor({ name: 'Pull-ups' }).name, 'Grip');
  assert.equal(variantsFor({ name: 'Bench Press' }), null);
  assert.equal(hasGrips({ name: 'Barbell Curl' }), false);
  assert.equal(fmtSetGrip({ weight_lbs: 50, reps: 10, grip: 'isolated' }), '50 × 10 · Isolated');
  const s = [
    { id: 'a', exercise_id: 'c', date: '2026-12-10', weight_lbs: 50, reps: 10, grip: 'isolated' },
    { id: 'b', exercise_id: 'c', date: '2026-12-04', weight_lbs: 50, reps: 8, grip: 'freestyle' },
  ];
  assert.deepEqual(bestByGrip(s, 'c').map((g) => [g.grip, g.best.weighted.id]), [['freestyle', 'b'], ['isolated', 'a']]);
});

test('push / pull / legs: his 17 exercises all land in the right group from their names', () => {
  const want = {
    push: ['Bench Press', 'Incline DB Press', 'Incline machine press', 'Machine flys', 'Dips', 'Shoulder Barbell Press', 'Triceps Rope Pulldown'],
    pull: ['Pull-ups', 'Lat Pulldown', 'Machine Rows', 'DB Rows', 'Corner Barbell Rows', 'Wire Rows', 'Barbell Curl'],
    legs: ['Barbell Squat', 'Machine Leg Press', 'Deadlift'],
  };
  for (const [k, names] of Object.entries(want)) for (const n of names) assert.equal(splitFromName(n), k, n);
  assert.equal(splitFromName('Leg Curl'), 'legs');
  assert.equal(splitFromName('Farmer Walk'), null);
  assert.equal(splitOf({ name: 'Farmer Walk', split: 'pull' }), 'pull');
  assert.equal(splitOf({ name: 'Deadlift', split: 'pull' }), 'pull');
  assert.equal(splitOf({ name: 'Deadlift', split: 'nonsense' }), 'legs');
});

test('push / pull / legs: opens on today\'s group, else the one trained longest ago', () => {
  const ex = [{ id: 'b', name: 'Bench Press' }, { id: 'p', name: 'Pull-ups' }, { id: 's', name: 'Barbell Squat' }];
  const s = [
    { exercise_id: 'b', date: '2026-12-07', weight_lbs: 135, reps: 8 },
    { exercise_id: 's', date: '2026-12-09', weight_lbs: 185, reps: 5 },
    { exercise_id: 'p', date: '2026-12-10', weight_lbs: 0, reps: 7 },
  ];
  assert.equal(pickSplit({ exercises: ex, sets: s, day: '2026-12-10' }), 'pull'); // logged pull today
  assert.equal(pickSplit({ exercises: ex, sets: s, day: '2026-12-11' }), 'push'); // push was longest ago
  assert.equal(pickSplit({ exercises: ex, sets: [], day: '2026-12-11' }), 'push'); // nothing yet → first
  assert.equal(pickSplit({ exercises: ex, sets: s.slice(0, 1), day: '2026-12-11' }), 'pull'); // never-trained first
});
