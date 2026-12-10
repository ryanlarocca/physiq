// Phone-first data layer. The only code that talks to Supabase data.
// Writes land in the local copy first and go out through an ordered outbox; reads come from the local
// copy and are reconciled with the server in the background (bounded, at most once per 5 minutes).
// createStore() takes every outside thing as a dependency so Node tests can drive it with fakes.
import { toDay, addDays } from './lib/dates.js';
import { getToken, refresh } from './auth.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const RECONCILE_EVERY_MS = 5 * 60 * 1000;
// A request that hangs (phone locked mid-request, one bar of signal) used to block every later sync until the app was
// closed (v1 fixed this with an 8 s limit; v2 lost it, found 12-4). Give up after 10 s and let the 30 s retry take over.
const REQUEST_TIMEOUT_MS = 10 * 1000;
// iPhone storage can wedge and never answer. Opening the app must not wait on it forever (v1 painted instantly).
const STORAGE_TIMEOUT_MS = 3 * 1000;
const STUCK = Symbol('storage-stuck');
const within = (p, ms, fallback) => {
  let t;
  return Promise.race([p, new Promise((resolve) => { t = setTimeout(() => resolve(fallback), ms); })]).finally(() => clearTimeout(t));
};
const RETRY_EVERY_MS = 30 * 1000;
const WINDOW_DAYS = 400;
const PAGE = 1000;
const MAX_PAGES = 30;

// key = the field that identifies a row on the phone; conflict = PostgREST on_conflict columns;
// win = the date column bounding reconcile (null = fetch everything); order = stable paging order.
const TABLES = {
  weights: { remote: 'weight_entries', key: 'date', conflict: 'user_id,date', win: 'date', order: 'date', select: 'date,weight' },
  settings: { remote: 'user_goals', key: 'user_id', conflict: 'user_id', updated: true, order: 'user_id' },
  target_history: { remote: 'target_history', key: 'effective_day', conflict: 'user_id,effective_day', id: true, order: 'effective_day' },
  foods: { remote: 'foods', key: 'id', conflict: 'id', id: true, updated: true, order: 'id' },
  food_log: { remote: 'food_log', key: 'id', conflict: 'id', id: true, updated: true, win: 'day', order: 'day' },
  gym_exercises: { remote: 'gym_exercises', key: 'id', conflict: 'id', id: true, order: 'id' },
  gym_sets: { remote: 'gym_sets', key: 'id', conflict: 'id', id: true, win: 'date', order: 'date' },
  gym_cardio: { remote: 'gym_cardio', key: 'id', conflict: 'id', id: true, win: 'date', order: 'date' },
  gym_days: { remote: 'gym_days', key: 'day', conflict: 'user_id,day', win: 'day', order: 'day' },
  fasts: { remote: 'fasts', key: 'id', conflict: 'id', id: true, order: 'started_at' },
  // Thursday check-in (12-10): few rows, so all of them are fetched (no window).
  measurements: { remote: 'body_measurements', key: 'day', conflict: 'user_id,day', order: 'day' },
  progress_photos: { remote: 'progress_photos', key: 'id', conflict: 'id', id: true, order: 'day' },
};

export const SETTINGS_DEFAULTS = {
  calories: 2500, protein: 180, carbs: 250, fat: 70,
  weight_target_low: null, weight_target_high: null, gym_goal: 3, smoke_free_start: null,
};

const PREFIX = 'physiq:v2:';

export function createStore(deps) {
  const {
    fetch: doFetch, storage, getToken, refreshToken,
    url = SUPABASE_URL, anonKey = SUPABASE_ANON_KEY,
    now = () => Date.now(), uuid = () => crypto.randomUUID(),
    isOnline = () => true,
  } = deps;

  let userId = null;
  let noPersist = false; // the phone copy could not be read at start: work from the server and leave the copy untouched
  let data = {};
  let outbox = [];
  let dead = 0;
  let lastReconcile = 0;
  let lastError = null;
  let netDown = false;
  let flushing = null;
  let reconciling = null;
  let retryTimer = null;
  const version = {};
  const listeners = { change: new Set(), sync: new Set() };
  const dirty = new Set();
  const neverSaved = new Set();
  let persistChain = Promise.resolve();
  let persistQueued = false;
  let lastSyncKey = '';

  const emptyData = () => Object.fromEntries(Object.keys(TABLES).map((t) => [t, []]));

  // ---------- events ----------
  function on(name, fn) {
    listeners[name].add(fn);
    return () => listeners[name].delete(fn);
  }
  function emitChange(tables) {
    for (const fn of [...listeners.change]) fn(new Set(tables));
  }
  function syncState() {
    return { pending: outbox.length, lastError, online: isOnline() && !netDown };
  }
  function emitSync() {
    const s = syncState();
    const k = JSON.stringify(s);
    if (k === lastSyncKey) return;
    lastSyncKey = k;
    for (const fn of [...listeners.sync]) fn(s);
  }

  // ---------- phone copy ----------
  function write(key, value) {
    if (noPersist) return persistChain;
    persistChain = persistChain.then(() => within(storage.set(PREFIX + key, JSON.stringify(value)), STORAGE_TIMEOUT_MS)).catch(() => {});
    return persistChain;
  }
  function persistOutbox() {
    return write('outbox', outbox);
  }
  function persistMeta() {
    return write('meta', { userId, lastReconcile });
  }
  function persistCache(tables) {
    for (const t of tables) dirty.add(t);
    if (persistQueued) return;
    persistQueued = true;
    Promise.resolve().then(() => {
      persistQueued = false;
      for (const t of [...dirty]) write(`cache:${t}`, data[t]);
      dirty.clear();
    });
  }
  const read = async (key) => {
    try {
      const raw = await within(storage.get(PREFIX + key), STORAGE_TIMEOUT_MS, STUCK);
      if (raw === STUCK) return STUCK;
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  // ---------- local rows ----------
  const keyOf = (table, row) => row[TABLES[table].key];
  /** One row per key (the last one wins): a saved copy that holds a row twice must never paint it twice. */
  function uniqueByKey(table, rows) {
    const k = TABLES[table].key;
    const seen = new Map();
    for (const r of rows) if (r && r[k] != null) seen.set(r[k], r);
    return seen.size === rows.length ? rows : [...seen.values()];
  }
  function applyPut(table, row) {
    const k = TABLES[table].key;
    const list = data[table];
    const i = list.findIndex((r) => r[k] === row[k]);
    if (i >= 0) list[i] = row; else list.push(row);
  }
  function applyRemove(table, key) {
    const k = TABLES[table].key;
    data[table] = data[table].filter((r) => r[k] !== key);
  }
  function bump(table) {
    version[table] = (version[table] || 0) + 1;
  }

  function enqueue(op) {
    // A queued (not in flight) earlier op on the same row is superseded by this one.
    const same = (o, i) => o.table === op.table && o.key === op.key && !(i === 0 && flushing);
    const at = outbox.findIndex(same);
    if (at >= 0 && op.kind === 'put' && outbox[at].kind === 'put') {
      // A newer write of the same row takes the OLDER one's place in line. Moving it to the back let a meal go out
      // before the new food it points at (food logged, then tapped again with no signal): the server refused the
      // meal for good and it was dropped (found 12-6).
      const first = outbox[at];
      outbox = outbox.filter((o, i) => o === first || !same(o, i)).map((o) => (o === first ? op : o));
    } else {
      outbox = outbox.filter((o, i) => !same(o, i));
      outbox.push(op);
    }
    persistOutbox();
  }

  function put(table, row) {
    const cfg = TABLES[table];
    if (!cfg) throw new Error(`Unknown table: ${table}`);
    let r = { ...row };
    if (table === 'settings') {
      r = { ...SETTINGS_DEFAULTS, ...(data.settings[0] || {}), ...r };
    }
    if (cfg.id && !r.id) r.id = uuid();
    if (!r.user_id) r.user_id = userId;
    if (cfg.updated) r.updated_at = new Date(now()).toISOString();
    const before = table === 'settings' ? { ...SETTINGS_DEFAULTS, ...(data.settings[0] || {}) } : null;
    applyPut(table, r);
    bump(table);
    enqueue({ opId: uuid(), table, kind: 'put', key: keyOf(table, r), row: r });
    const changed = [table];
    if (table === 'settings') {
      const macros = ['calories', 'protein', 'carbs', 'fat'];
      if (macros.some((m) => Number(before[m]) !== Number(r[m]))) {
        const day = toDay(new Date(now()));
        const existing = data.target_history.find((h) => h.effective_day === day);
        const h = { effective_day: day, calories: r.calories, protein: r.protein, carbs: r.carbs, fat: r.fat };
        if (existing) h.id = existing.id;
        put('target_history', h);
        changed.push('target_history');
      }
    }
    persistCache(changed);
    emitChange(changed);
    emitSync();
    kickFlush();
    return r;
  }

  function remove(table, key) {
    if (!TABLES[table]) throw new Error(`Unknown table: ${table}`);
    applyRemove(table, key);
    bump(table);
    enqueue({ opId: uuid(), table, kind: 'del', key });
    persistCache([table]);
    emitChange([table]);
    emitSync();
    kickFlush();
  }

  // ---------- network ----------
  async function request(path, init = {}) {
    const send = async (token) => {
      const ac = typeof AbortController === 'function' ? new AbortController() : null;
      const t = ac && setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
      try {
        return await doFetch(`${url}/rest/v1/${path}`, {
          ...init,
          ...(ac ? { signal: ac.signal } : {}),
          headers: { apikey: anonKey, Authorization: `Bearer ${token || anonKey}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
        });
      } finally {
        if (t) clearTimeout(t);
      }
    };
    let res = await send(await getToken());
    if (res.status === 401) {
      const fresh = await refreshToken();
      if (fresh) res = await send(fresh);
    }
    return res;
  }

  function opRequest(op) {
    const cfg = TABLES[op.table];
    if (op.kind === 'put') {
      return request(`${cfg.remote}?on_conflict=${cfg.conflict}`, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(op.row),
      });
    }
    return request(`${cfg.remote}?${cfg.key}=eq.${encodeURIComponent(op.key)}&user_id=eq.${userId}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  }

  async function runFlush() {
    while (outbox.length) {
      const op = outbox[0];
      let res;
      try {
        res = await opRequest(op);
      } catch (e) {
        netDown = true;
        lastError = 'Offline';
        emitSync();
        return false;
      }
      netDown = false;
      if (res.ok) {
        outbox = outbox.filter((o) => o.opId !== op.opId);
        persistOutbox();
        lastError = null;
        emitSync();
        continue;
      }
      if (res.status === 401) {
        lastError = 'Signed out';
        emitSync();
        return false;
      }
      if (res.status >= 500 || res.status === 408 || res.status === 429) {
        lastError = `Server busy (${res.status})`;
        emitSync();
        return false;
      }
      // The server refuses this change for good (bad data). Drop it so it cannot block the rest.
      outbox = outbox.filter((o) => o.opId !== op.opId);
      dead += 1;
      persistOutbox();
      lastError = `A change was rejected (${res.status})`;
      emitSync();
    }
    return true;
  }

  function scheduleRetry() {
    if (retryTimer || !outbox.length) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (outbox.length) syncNow();
    }, RETRY_EVERY_MS);
    retryTimer.unref?.();
  }

  function kickFlush() {
    if (!userId || flushing) return;
    syncNow();
  }

  function syncNow() {
    if (!userId) return Promise.resolve(false);
    if (flushing) return flushing;
    flushing = runFlush().then((ok) => ok, () => false).then((ok) => {
      flushing = null;
      if (!ok) scheduleRetry();
      else if (outbox.length) return syncNow();
      return ok;
    });
    return flushing;
  }

  // ---------- reconcile ----------
  async function fetchAll(table) {
    const cfg = TABLES[table];
    const rows = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = [`select=${cfg.select || '*'}`];
      if (cfg.win) q.push(`${cfg.win}=gte.${addDays(toDay(new Date(now())), -WINDOW_DAYS)}`);
      q.push(`order=${cfg.order}.desc${cfg.id ? ',id.asc' : ''}`, `limit=${PAGE}`, `offset=${page * PAGE}`);
      const res = await request(`${cfg.remote}?${q.join('&')}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const part = await res.json();
      rows.push(...part);
      if (part.length < PAGE) break;
    }
    return rows;
  }

  const stable = (rows, table) => {
    const k = TABLES[table].key;
    return JSON.stringify([...rows].sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : 1)).map((r) => Object.fromEntries(Object.entries(r).sort(([x], [y]) => (x < y ? -1 : 1)))));
  };

  async function reconcile() {
    if (!userId) return false;
    if (reconciling) return reconciling;
    reconciling = (async () => {
      const changed = new Set();
      let failed = false;
      for (const table of Object.keys(TABLES)) {
        if (outbox.some((o) => o.table === table)) continue;
        const v = version[table] || 0;
        let remote;
        try {
          remote = await fetchAll(table);
        } catch (e) {
          failed = true;
          netDown = netDown || e instanceof TypeError;
          lastError = netDown ? 'Offline' : e.message;
          continue;
        }
        netDown = false;
        if ((version[table] || 0) !== v || outbox.some((o) => o.table === table)) continue; // phone changed it meanwhile
        const cfg = TABLES[table];
        let next = remote;
        if (cfg.win) {
          const from = addDays(toDay(new Date(now())), -WINDOW_DAYS);
          // Rows older than the window are not fetched: keep the phone's copy of those. Compare the DATE column.
          // (Until 12-6 this compared the row key, and for food and gym rows the key is the id: every row whose id
          // sorts before the date, about one in eight, was kept next to its fresh copy, so it showed and counted
          // twice after a refresh, and deleting the "extra" one deleted the real row.)
          next = remote.concat(data[table].filter((r) => r[cfg.win] < from));
        }
        if (stable(next, table) !== stable(data[table], table)) {
          data[table] = next;
          changed.add(table);
        }
      }
      if (!failed) {
        // Save the tables this phone had never saved, even when empty, so the next open does not fetch again.
        for (const t of neverSaved) if (!changed.has(t)) persistCache([t]);
        neverSaved.clear();
        lastReconcile = now();
        lastError = outbox.length ? lastError : null;
        persistMeta();
      }
      if (changed.size) {
        persistCache([...changed]);
        emitChange(changed);
      }
      emitSync();
      return !failed;
    })().finally(() => { reconciling = null; });
    return reconciling;
  }

  // ---------- public ----------
  async function init(user) {
    userId = user.id;
    noPersist = false;
    const meta = await read('meta');
    data = emptyData();
    outbox = [];
    lastReconcile = 0;
    let stuck = meta === STUCK;
    neverSaved.clear();
    if (!stuck && meta && meta.userId === userId) {
      for (const t of Object.keys(TABLES)) {
        const rows = await read(`cache:${t}`);
        if (rows === STUCK) { stuck = true; break; }
        if (Array.isArray(rows)) data[t] = uniqueByKey(t, rows);
        else neverSaved.add(t);
      }
      const box = stuck ? null : await read('outbox');
      if (box === STUCK) stuck = true;
      outbox = Array.isArray(box) ? box : [];
    }
    if (stuck) {
      // Paint now from the server. The phone copy (and anything still waiting in it) is left as is for the next open.
      noPersist = true;
      data = emptyData();
      outbox = [];
      emitChange(Object.keys(TABLES));
      emitSync();
      reconcile();
      return;
    }
    if (meta && meta.userId === userId) {
      for (const op of outbox) { // replay: harmless if the cache already holds them
        if (op.kind === 'put') applyPut(op.table, op.row); else applyRemove(op.table, op.key);
      }
      lastReconcile = meta.lastReconcile || 0;
    } else {
      await reset();
      userId = user.id;
      for (const t of Object.keys(TABLES)) neverSaved.add(t); // the first sync saves every table, empty ones too
      await persistMeta();
    }
    emitChange(Object.keys(TABLES));
    emitSync();
    if (outbox.length) syncNow();
    // A table this phone has never saved (new in this version) is fetched now, not up to 5 minutes later.
    if (!lastReconcile || now() - lastReconcile >= RECONCILE_EVERY_MS || neverSaved.size) reconcile();
  }

  /** The app came back to the front (or the network came back). */
  function wake() {
    if (!userId) return;
    if (outbox.length) syncNow();
    if (now() - lastReconcile >= RECONCILE_EVERY_MS) reconcile();
  }

  async function reset() {
    clearTimeout(retryTimer);
    retryTimer = null;
    data = emptyData();
    outbox = [];
    lastReconcile = 0;
    lastError = null;
    userId = null;
    await persistChain;
    for (const t of Object.keys(TABLES)) await storage.del(`${PREFIX}cache:${t}`);
    await storage.del(`${PREFIX}outbox`);
    await storage.del(`${PREFIX}meta`);
    emitChange(Object.keys(TABLES));
    emitSync();
  }

  return {
    init, reset, put, remove, on, syncNow, reconcile, wake,
    all: (table) => data[table] || [],
    one: (name) => (name === 'settings' ? { ...SETTINGS_DEFAULTS, ...(data.settings[0] || {}) } : (data[name] || [])[0]),
    pending: () => outbox.length,
    state: syncState,
    settled: async () => { await persistChain; },
    stop: () => { clearTimeout(retryTimer); retryTimer = null; },
    dropped: () => dead,
  };
}

// ---------- browser storage: IndexedDB, with localStorage as the fallback ----------
function browserStorage() {
  const ls = {
    get: async (k) => localStorage.getItem(k),
    set: async (k, v) => { localStorage.setItem(k, v); },
    del: async (k) => { localStorage.removeItem(k); },
  };
  if (typeof indexedDB === 'undefined') return ls;
  let dbp;
  const open = () => dbp || (dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open('physiq-v2', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction('kv', mode);
      const req = fn(t.objectStore('kv'));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = () => reject(t.error);
    });
  };
  return {
    get: async (k) => (await tx('readonly', (s) => s.get(k))) ?? null,
    set: (k, v) => tx('readwrite', (s) => s.put(v, k)),
    del: (k) => tx('readwrite', (s) => s.delete(k)),
  };
}

let singleton;
function lazy() {
  if (singleton) return singleton;
  singleton = createStore({
    fetch: (...a) => fetch(...a),
    storage: browserStorage(),
    getToken,
    refreshToken: refresh,
    isOnline: () => navigator.onLine,
  });
  return singleton;
}

export const store = new Proxy({}, { get: (_, name) => (...args) => lazy()[name](...args) });
