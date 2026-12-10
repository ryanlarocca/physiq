import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../js/store.js';

function fakeStorage() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, del: async (k) => { m.delete(k); } };
}

// A tiny PostgREST: tables of rows, upsert / delete / select with limit+offset, plus failure switches.
function fakeServer() {
  const s = { tables: {}, log: [], offline: false, jwt: 'old', fresh: 'fresh', status: null };
  s.rows = (t) => (s.tables[t] ||= []);
  s.fetch = async (url, init = {}) => {
    if (s.offline) throw new TypeError('Failed to fetch');
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    const auth = init.headers.Authorization.replace('Bearer ', '');
    const method = init.method || 'GET';
    s.log.push({ method, table, search: u.search, auth, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    const res = (status, body) => ({ status, ok: status < 300, json: async () => body });
    if (auth !== s.fresh && s.jwt === 'expired') return res(401, { message: 'JWT expired' });
    if (s.status && method !== 'GET') return res(s.status, {});
    if (method === 'POST') {
      const conflict = (u.searchParams.get('on_conflict') || 'id').split(',');
      const body = JSON.parse(init.body);
      const rows = s.rows(table);
      const i = rows.findIndex((r) => conflict.every((c) => r[c] === body[c]));
      if (i >= 0) rows[i] = { ...rows[i], ...body }; else rows.push({ ...body });
      return res(201, null);
    }
    if (method === 'DELETE') {
      const conds = [...u.searchParams.entries()].filter(([k]) => !['select', 'order', 'limit', 'offset'].includes(k));
      s.tables[table] = s.rows(table).filter((r) => !conds.every(([k, v]) => String(r[k]) === v.replace('eq.', '')));
      return res(204, null);
    }
    const limit = Number(u.searchParams.get('limit'));
    const offset = Number(u.searchParams.get('offset'));
    return res(200, s.rows(table).slice(offset, offset + limit));
  };
  return s;
}

const T0 = Date.UTC(2026, 11, 1, 20, 0, 0); // Dec 1 2026 12:00 in Los Angeles

function setup(overrides = {}) {
  const server = overrides.server || fakeServer();
  const storage = overrides.storage || fakeStorage();
  const clock = { t: overrides.t ?? T0 };
  let n = 0;
  let refreshed = 0;
  const store = createStore({
    fetch: server.fetch,
    storage,
    getToken: async () => server.jwt === 'expired' && refreshed ? server.fresh : 'old',
    refreshToken: async () => { refreshed += 1; return server.fresh; },
    url: 'https://x.test',
    anonKey: 'anon',
    now: () => clock.t,
    uuid: () => `id-${++n}-${overrides.seed || 'a'}`,
  });
  return { store, server, storage, clock, refreshed: () => refreshed };
}
const user = { id: 'u1' };
const writes = (server) => server.log.filter((l) => l.method !== 'GET');
const reads = (server) => server.log.filter((l) => l.method === 'GET');

test('put paints at once, then upserts with merge-duplicates and a stable id', async () => {
  const { store, server } = setup();
  await store.init(user);
  const changes = [];
  store.on('change', (c) => changes.push([...c].join()));
  const row = store.put('foods', { name: 'Egg', kcal: 143, protein: 12.6, carbs: 0.7, fat: 9.5, basis: '100g', state: 'na', source: 'usda' });
  assert.ok(row.id && row.user_id === 'u1' && row.updated_at);
  assert.equal(store.all('foods').length, 1);
  assert.deepEqual(changes, ['foods']);
  assert.equal(store.pending(), 1);
  await store.syncNow();
  assert.equal(store.pending(), 0);
  const w = writes(server);
  assert.equal(w.length, 1);
  assert.equal(w[0].table, 'foods');
  assert.match(w[0].search, /on_conflict=id/);
  assert.match(w[0].headers.Prefer, /merge-duplicates/);
  assert.equal(w[0].body.id, row.id);
  store.stop();
});

test('weights upsert on (user_id,date): same date replaces', async () => {
  const { store, server } = setup();
  await store.init(user);
  store.put('weights', { date: '2026-12-01', weight: 196.4 });
  store.put('weights', { date: '2026-12-01', weight: 195.9 });
  await store.syncNow();
  assert.equal(store.all('weights').length, 1);
  assert.equal(store.all('weights')[0].weight, 195.9);
  assert.match(writes(server)[0].search, /on_conflict=user_id%2Cdate|on_conflict=user_id,date/);
  assert.equal(server.rows('weight_entries').length, 1);
  assert.equal(server.rows('weight_entries')[0].weight, 195.9);
  store.stop();
});

test('queued edits to the same row collapse into one request', async () => {
  const { store, server } = setup();
  server.offline = true;
  await store.init(user);
  store.put('weights', { date: '2026-12-01', weight: 197 });
  await store.syncNow(); // fails offline; nothing is in flight now
  store.put('weights', { date: '2026-12-01', weight: 196.4 });
  store.put('weights', { date: '2026-11-30', weight: 198 });
  assert.equal(store.pending(), 2);
  store.stop();
});

test('offline: save stays on the phone, shows pending, goes out in order when back online', async () => {
  const { store, server } = setup();
  await store.init(user);
  server.log.length = 0;
  server.offline = true;
  const syncs = [];
  store.on('sync', (s) => syncs.push(s));
  store.put('weights', { date: '2026-12-01', weight: 196.4 });
  store.put('gym_days', { day: '2026-12-01' });
  await store.syncNow();
  assert.equal(store.pending(), 2);
  assert.equal(store.all('weights')[0].weight, 196.4);
  const last = syncs.at(-1);
  assert.equal(last.pending, 2);
  assert.equal(last.online, false);
  assert.ok(last.lastError);
  server.offline = false;
  store.wake();
  await store.syncNow();
  assert.equal(store.pending(), 0);
  assert.deepEqual(writes(server).map((l) => l.table), ['weight_entries', 'gym_days']);
  assert.equal(server.rows('weight_entries').length, 1);
  assert.equal(syncs.at(-1).online, true);
  assert.equal(syncs.at(-1).pending, 0);
  store.stop();
});

test('401 (expired JWT): refresh the session once and retry the same request', async () => {
  const { store, server, refreshed } = setup();
  await store.init(user);
  server.jwt = 'expired';
  server.log.length = 0;
  store.put('weights', { date: '2026-12-01', weight: 196.4 });
  await store.syncNow();
  assert.equal(store.pending(), 0);
  assert.equal(refreshed(), 1);
  const w = writes(server);
  assert.equal(w.length, 2);
  assert.equal(w[0].auth, 'old');
  assert.equal(w[1].auth, 'fresh');
  assert.equal(server.rows('weight_entries').length, 1);
  store.stop();
});

test('a change the server rejects for good does not block the queue', async () => {
  const { store, server } = setup();
  await store.init(user);
  server.status = 400;
  store.put('weights', { date: '2026-12-01', weight: 1 });
  await store.syncNow();
  server.status = null;
  store.put('weights', { date: '2026-12-02', weight: 196 });
  await store.syncNow();
  assert.equal(store.pending(), 0);
  assert.equal(store.dropped(), 1);
  assert.equal(server.rows('weight_entries').length, 1);
  store.stop();
});

test('remove sends a DELETE scoped to the user and key', async () => {
  const { store, server } = setup();
  await store.init(user);
  store.put('gym_days', { day: '2026-12-01' });
  await store.syncNow();
  assert.equal(server.rows('gym_days').length, 1);
  store.remove('gym_days', '2026-12-01');
  assert.equal(store.all('gym_days').length, 0);
  await store.syncNow();
  assert.equal(server.rows('gym_days').length, 0);
  const del = writes(server).at(-1);
  assert.equal(del.method, 'DELETE');
  assert.match(del.search, /day=eq\.2026-12-01/);
  assert.match(del.search, /user_id=eq\.u1/);
  store.stop();
});

test('reconcile: bounded window, newest first, pages past 1000 rows, no change event when equal', async () => {
  const server = fakeServer();
  for (let i = 0; i < 1500; i++) {
    server.rows('food_log').push({ id: `f${i}`, user_id: 'u1', day: '2026-11-15', kcal: 1, protein: 0, carbs: 0, fat: 0 });
  }
  const { store } = setup({ server });
  const changes = [];
  store.on('change', (c) => changes.push(c));
  await store.init(user);
  await store.reconcile();
  assert.equal(store.all('food_log').length, 1500);
  const logReads = reads(server).filter((l) => l.table === 'food_log');
  assert.equal(logReads.length, 2);
  assert.match(logReads[0].search, /day=gte\.2025-10-27/); // 400 days before Dec 1 2026
  assert.match(logReads[0].search, /order=day\.desc/);
  assert.match(logReads[0].search, /limit=1000/);
  assert.match(logReads[1].search, /offset=1000/);
  const before = changes.length;
  await store.reconcile();
  assert.equal(changes.length, before, 'second identical reconcile must not emit change');
  store.stop();
});

test('wake: zero requests when nothing is pending and the last reconcile was under 5 minutes ago', async () => {
  const { store, server, clock } = setup();
  await store.init(user);
  await store.reconcile();
  server.log.length = 0;
  clock.t += 4 * 60 * 1000;
  store.wake();
  await store.syncNow();
  assert.equal(server.log.length, 0);
  clock.t += 2 * 60 * 1000;
  store.wake();
  await store.reconcile();
  assert.ok(reads(server).length > 0);
  store.stop();
});

test('reconcile never overwrites a table with pending changes', async () => {
  const { store, server } = setup();
  await store.init(user);
  server.offline = true;
  store.put('weights', { date: '2026-12-01', weight: 196.4 });
  await store.syncNow();
  server.offline = false;
  server.rows('weight_entries').push({ date: '2026-11-30', weight: 199 });
  await store.reconcile();
  assert.deepEqual(store.all('weights').map((w) => w.date), ['2026-12-01']);
  assert.equal(store.pending(), 1);
  await store.syncNow();
  await store.reconcile();
  assert.equal(store.all('weights').length, 2);
  store.stop();
});

test('a failed reconcile (offline) keeps the phone copy and retries on the next wake', async () => {
  const { store, server, clock } = setup();
  await store.init(user);
  store.put('weights', { date: '2026-12-01', weight: 196.4 });
  await store.syncNow();
  server.offline = true;
  assert.equal(await store.reconcile(), false);
  assert.equal(store.all('weights').length, 1);
  server.offline = false;
  clock.t += 1000; // not 5 minutes later, but the failed attempt must not count as a reconcile
  store.wake();
  await store.reconcile();
  assert.ok(reads(server).some((l) => l.table === 'user_goals'));
  store.stop();
});

test('phone copy survives a restart and the outbox is still sent', async () => {
  const a = setup();
  a.server.offline = true;
  await a.store.init(user);
  a.store.put('weights', { date: '2026-12-01', weight: 196.4 });
  await a.store.settled();
  a.store.stop();
  const b = setup({ server: a.server, storage: a.storage, seed: 'b' });
  a.server.offline = false;
  await b.store.init(user);
  assert.equal(b.store.all('weights')[0].weight, 196.4, 'painted from the phone copy');
  assert.equal(b.store.pending(), 1);
  await b.store.syncNow();
  assert.equal(b.store.pending(), 0);
  assert.equal(a.server.rows('weight_entries')[0].weight, 196.4);
  b.store.stop();
});

test('a different user never sees the previous user copy', async () => {
  const a = setup();
  await a.store.init(user);
  a.store.put('weights', { date: '2026-12-01', weight: 196.4 });
  await a.store.syncNow();
  await a.store.settled();
  a.store.stop();
  const b = setup({ server: fakeServer(), storage: a.storage });
  await b.store.init({ id: 'u2' });
  assert.equal(b.store.all('weights').length, 0);
  b.store.stop();
});

test('settings: defaults filled; changing a macro target records target_history (one row per day)', async () => {
  const { store, server, clock } = setup();
  await store.init(user);
  assert.equal(store.one('settings').gym_goal, 3);
  store.put('settings', { gym_goal: 4 });
  assert.equal(store.all('target_history').length, 0, 'no macro change, no history');
  store.put('settings', { calories: 3250 });
  assert.equal(store.all('target_history').length, 1);
  const first = store.all('target_history')[0];
  assert.equal(first.effective_day, '2026-12-01');
  assert.equal(first.calories, 3250);
  store.put('settings', { calories: 3300 });
  assert.equal(store.all('target_history').length, 1);
  assert.equal(store.all('target_history')[0].id, first.id);
  assert.equal(store.all('target_history')[0].calories, 3300);
  clock.t += 24 * 3600 * 1000;
  store.put('settings', { protein: 200 });
  assert.equal(store.all('target_history').length, 2);
  assert.equal(store.one('settings').gym_goal, 4);
  await store.syncNow();
  assert.equal(server.rows('user_goals')[0].calories, 3300);
  assert.equal(server.rows('target_history').length, 2);
  store.stop();
});

test('reset wipes the phone copy', async () => {
  const { store, storage } = setup();
  await store.init(user);
  store.put('weights', { date: '2026-12-01', weight: 196.4 });
  await store.syncNow();
  await store.reset();
  assert.equal(store.all('weights').length, 0);
  assert.equal([...storage.m.keys()].filter((k) => k.includes('cache') || k.includes('outbox')).length, 0);
});

test('a request that hangs is given up after 10 s, so later syncs still go out (12-4, v1 fix lost in v2)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer();
  const real = server.fetch;
  let hang = true;
  server.fetch = (url, init) => (hang
    ? new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    : real(url, init));
  const { store } = setup({ server });
  await store.init(user);
  store.put('weights', { date: '2026-12-04', weight: 199.4 });
  const first = store.syncNow();
  await Promise.resolve();
  t.mock.timers.tick(10_000);
  assert.equal(await first, false);
  assert.equal(store.pending(), 1);
  hang = false;
  assert.equal(await store.syncNow(), true);
  assert.equal(store.pending(), 0);
  assert.equal(server.rows('weight_entries')[0].weight, 199.4);
  store.stop();
});

test('phone storage that never answers: the app opens from the server and leaves the saved copy alone', async (t) => {
  // Earlier tests' stores may still be saving in the background. If one finishes after the clock is faked, Node's fake
  // clearTimeout gets a real timer and drops the first fake one (this test's own 3 s limit). Let them finish first.
  await new Promise((r) => setTimeout(r, 100));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer();
  server.rows('weight_entries').push({ id: 'w1', user_id: 'u1', date: '2026-12-03', weight: 198.8, updated_at: '2026-12-03T15:00:00Z' });
  const sets = [];
  const storage = { get: () => new Promise(() => {}), set: async (k) => { sets.push(k); }, del: async () => {} };
  const { store } = setup({ server, storage });
  const opening = store.init(user);
  await Promise.resolve();
  t.mock.timers.tick(3_000);
  await opening;
  await store.reconcile();
  assert.equal(store.all('weights').length, 1);
  store.put('weights', { date: '2026-12-04', weight: 199.4 });
  await store.syncNow();
  assert.equal(server.rows('weight_entries').length, 2);
  assert.deepEqual(sets, []);
  store.stop();
});

test('a table new in this version is fetched at open, even right after a reconcile; then saved so the next open is quiet (12-10)', async () => {
  const a = setup();
  await a.store.init(user);
  await a.store.reconcile();
  await a.store.settled();
  a.store.stop();
  // simulate the previous version: it never saved the check-in tables on this phone
  a.storage.m.delete('physiq:v2:cache:progress_photos');
  a.storage.m.delete('physiq:v2:cache:measurements');
  a.server.rows('progress_photos').push({ id: 'p1', user_id: 'u1', day: '2026-12-01', pose: 'front', path: 'u1/x.jpg' });
  a.server.log.length = 0;
  const b = setup({ server: a.server, storage: a.storage, seed: 'b', t: T0 + 60 * 1000 }); // 1 minute later
  await b.store.init(user);
  await new Promise((r) => setTimeout(r, 30)); // only init's own reconcile may run
  await b.store.settled();
  assert.equal(b.store.all('progress_photos').length, 1, 'fetched at once, not 5 minutes later');
  assert.ok(a.storage.m.has('physiq:v2:cache:measurements'), 'an empty new table is saved too');
  b.store.stop();
  a.server.log.length = 0;
  const c = setup({ server: a.server, storage: a.storage, seed: 'c', t: T0 + 2 * 60 * 1000 });
  await c.store.init(user);
  await c.store.settled();
  assert.equal(reads(a.server).length, 0, 'next open inside 5 minutes makes no requests');
  assert.equal(c.store.all('progress_photos').length, 1);
  c.store.stop();
});
