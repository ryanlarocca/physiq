import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkinOf, isWaistWeek, upcoming, checkinStatus, showCard, shouldPrompt, photoDays, waistLog, photoPath, FIRST_CHECKIN,
} from '../js/lib/checkin.js';

const started = { photos: [{ day: '2026-12-10', pose: 'front' }], measurements: [{ day: '2026-12-10', waist_in: 37 }] };

test('every day belongs to the Thursday on or before it', () => {
  assert.equal(checkinOf('2026-12-10'), '2026-12-10'); // Thu
  assert.equal(checkinOf('2026-12-11'), '2026-12-10'); // Fri
  assert.equal(checkinOf('2026-12-16'), '2026-12-10'); // Wed
  assert.equal(checkinOf('2026-12-17'), '2026-12-17'); // next Thu
  assert.equal(checkinOf('2027-01-01'), '2026-12-31'); // across the year
});

test('waist every other Thursday from Dec 10, 2026', () => {
  assert.equal(FIRST_CHECKIN, '2026-12-10');
  assert.equal(isWaistWeek('2026-12-10'), true);
  assert.equal(isWaistWeek('2026-12-17'), false);
  assert.equal(isWaistWeek('2026-12-24'), true);
  assert.equal(isWaistWeek('2027-01-07'), true);
  assert.equal(isWaistWeek('2027-01-14'), false);
  assert.equal(isWaistWeek('2026-11-26'), true); // before the start still alternates
  assert.equal(isWaistWeek('2026-12-03'), false);
});

test('upcoming: next Thursday and the next one with waist', () => {
  assert.deepEqual(upcoming('2026-12-10'), { next: '2026-12-17', nextWaist: '2026-12-24' });
  assert.deepEqual(upcoming('2026-12-19'), { next: '2026-12-24', nextWaist: '2026-12-24' });
});

test('status on the first check-in day after the baseline: side photo left', () => {
  const st = checkinStatus({ day: '2026-12-10', ...started });
  assert.equal(st.thursday, '2026-12-10');
  assert.equal(st.isThursday, true);
  assert.equal(st.waistDue, true);
  assert.deepEqual(st.items.map((i) => [i.key, i.done]), [['front', true], ['side', false], ['waist', true]]);
  assert.equal(st.items[2].value, 37);
  assert.deepEqual(st.left.map((i) => i.key), ['side']);
  assert.equal(st.done, false);
  assert.equal(st.started, true);
  assert.equal(showCard(st), true);
  assert.equal(shouldPrompt(st, false), true);
  assert.equal(shouldPrompt(st, true), false); // once per Thursday
});

test('a photo taken later in the week still counts for that check-in', () => {
  const photos = [...started.photos, { day: '2026-12-12', pose: 'side' }];
  const st = checkinStatus({ day: '2026-12-13', photos, measurements: started.measurements });
  assert.equal(st.done, true);
  assert.equal(st.isThursday, false);
  assert.equal(showCard(st), false); // done and not Thursday: no card
});

test('off week: no waist item; card stays Fri–Wed only while something is left', () => {
  const thu = checkinStatus({ day: '2026-12-17', ...started });
  assert.equal(thu.waistDue, false);
  assert.deepEqual(thu.items.map((i) => i.key), ['front', 'side']);
  assert.equal(showCard(thu), true);
  const fri = checkinStatus({ day: '2026-12-18', ...started });
  assert.equal(fri.done, false);
  assert.equal(showCard(fri), true);
  assert.equal(shouldPrompt(fri, false), false); // the pop-up is for Thursdays only
  const photos = [...started.photos, { day: '2026-12-17', pose: 'front' }, { day: '2026-12-17', pose: 'side' }];
  const doneThu = checkinStatus({ day: '2026-12-17', photos, measurements: started.measurements });
  assert.equal(doneThu.done, true);
  assert.equal(showCard(doneThu), true); // Thursday shows the ticks
  assert.equal(shouldPrompt(doneThu, false), false);
});

test('a week waist was logged on Saturday still counts', () => {
  const st = checkinStatus({ day: '2026-12-24', photos: started.photos, measurements: [{ day: '2026-12-26', waist_in: 36.5 }] });
  // the 26th is in the Dec 24 week, but "today" is the 24th, so it is a future row: still counts (same window)
  assert.equal(st.items.find((i) => i.key === 'waist').done, true);
});

test('someone with no check-in data gets no card and no pop-up', () => {
  const st = checkinStatus({ day: '2026-12-10' });
  assert.equal(st.started, false);
  assert.equal(showCard(st), false);
  assert.equal(shouldPrompt(st, false), false);
});

test('photoDays: newest day first, front before side', () => {
  const out = photoDays([
    { id: 'a', day: '2026-12-10', pose: 'side' }, { id: 'b', day: '2026-12-17', pose: 'front' }, { id: 'c', day: '2026-12-10', pose: 'front' },
  ]);
  assert.deepEqual(out.map((d) => [d.day, d.photos.map((p) => p.id)]), [['2026-12-17', ['b']], ['2026-12-10', ['c', 'a']]]);
});

test('waistLog: newest first with change from the one before', () => {
  const out = waistLog([{ day: '2026-12-10', waist_in: 37 }, { day: '2026-12-24', waist_in: '36.5' }, { day: '2026-12-17', waist_in: null }]);
  assert.deepEqual(out, [{ day: '2026-12-24', waist: 36.5, change: -0.5 }, { day: '2026-12-10', waist: 37, change: null }]);
});

test('photoPath starts with the user folder the bucket policy checks', () => {
  assert.equal(photoPath('u1', '2026-12-10', 'front', 'x'), 'u1/2026-12-10-front-x.jpg');
});
