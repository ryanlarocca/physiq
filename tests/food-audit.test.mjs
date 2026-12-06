// Food audit 2026-12-06: one test per bug found. Each of these failed before its fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  macrosFor, amountText, amountInput, typedAmount, flipAmount, rowFitsFood, findLabelTwin, labelOnto, sameLabelProduct, MAX_AMOUNT,
} from '../js/lib/nutrition.js';
import { draftFromItem, dropPlateDuplicates, applyPick } from '../js/lib/food-draft.js';

const near = (a, b, t = 0.05) => assert.ok(Math.abs(a - b) <= t, `${a} is not within ${t} of ${b}`);
let n = 0;
const id = () => `d${++n}`;

// The saved food as it was on the morning of 12-6: USDA generic egg white, serving = one large white.
const USDA_EGG_WHITE = {
  id: 'f-egg', name: 'Egg white', brand: null, state: 'na', source: 'usda', fdc_id: 172183, basis: '100g',
  kcal: 52, protein: 10.9, carbs: 0.73, fat: 0.17, serving_g: 33, serving_label: '1 large white', aliases: [],
  is_default_state: true, use_count: 3, last_qty: 5, last_unit: 'serving', archived: false,
};
// The carton's label, as the server hands it over (stored per 100 g so it can be weighed).
const BOB_EVANS = {
  name: 'Liquid egg whites', brand: 'Bob Evans', state: 'na', source: 'label', fdc_id: null, basis: '100g',
  kcal: (25 * 100) / 46, protein: (5 * 100) / 46, carbs: 0, fat: 0, serving_g: 46, serving_label: '3 Tbsp (46g)',
};

// ---------- 1. plate photos ----------
test('a plate photo on its own keeps its lines (the list was emptied through a shared array)', () => {
  const drafts = [{ name: 'Chicken breast', fromPhoto: 'plate' }, { name: 'White rice', fromPhoto: 'plate' }];
  const { drafts: kept } = dropPlateDuplicates(drafts);
  drafts.length = 0; // what the + sheet did before re-filling the list
  assert.equal(kept.length, 2);
});

// ---------- 2. the label wins (12-6, Bob Evans egg whites) ----------
test('scale photo with the label in view: the label numbers and serving are used, not the saved USDA food', () => {
  const item = {
    name: 'egg whites', state: 'na', assumed_state: false, estimate: false, qty: 81.7, unit: 'g', grams: 81.7,
    match: { kind: 'label', food: BOB_EVANS, food_id: 'f-egg' },
  };
  let d = draftFromItem(item, [USDA_EGG_WHITE], id);
  assert.equal(d.src, 'label');
  assert.equal(d.replaceId, 'f-egg');
  near(macrosFor(d.food, d.qty, d.unit).protein, 8.9);
  // he switches to servings and types 4: 4 x the label's 5 g
  d = { ...d, unit: 'serving', qty: 4 };
  const m = macrosFor(d.food, d.qty, d.unit);
  near(m.protein, 20, 0.001);
  near(m.kcal, 100, 0.001);
  near(m.grams, 184, 0.001);
});

test('a label replaces the matching saved food in place (same row, label numbers, label serving)', () => {
  const twin = findLabelTwin([USDA_EGG_WHITE], BOB_EVANS, 'f-egg');
  assert.equal(twin.id, 'f-egg');
  const row = labelOnto(twin, BOB_EVANS);
  assert.equal(row.id, 'f-egg');
  assert.equal(row.name, 'Egg white'); // his own name for it stays: voice and the chip keep working
  assert.equal(row.brand, 'Bob Evans');
  assert.equal(row.source, 'label');
  assert.equal(row.fdc_id, null);
  assert.equal(row.serving_g, 46);
  assert.equal(row.serving_label, '3 Tbsp (46g)');
  assert.ok(row.aliases.includes('liquid egg whites'));
  assert.equal(row.last_qty, null); // "5 servings" meant 5 large whites: it must not become 5 x 46 g
  near(macrosFor(row, 4, 'serving').protein, 20, 0.001);
  assert.equal(row.use_count, 3);
});

test('label twin: same name without a hint, plural or not; never another brand, never an archived food', () => {
  assert.equal(findLabelTwin([USDA_EGG_WHITE], { ...BOB_EVANS, name: 'Egg whites' }, null).id, 'f-egg');
  assert.equal(findLabelTwin([USDA_EGG_WHITE], { ...BOB_EVANS, name: 'Greek yogurt' }, null), null);
  assert.equal(findLabelTwin([{ ...USDA_EGG_WHITE, archived: true }], BOB_EVANS, 'f-egg'), null);
  const other = { ...USDA_EGG_WHITE, source: 'label', brand: 'Kirkland' };
  assert.equal(findLabelTwin([other], { ...BOB_EVANS, name: 'Egg whites' }, 'f-egg'), null);
  // the same brand read a little differently is the same product (he has two "Lucerne" cheese rows from this)
  const cheese = { ...USDA_EGG_WHITE, id: 'f-ch', name: 'Shredded Mexican Style Cheese Blend', source: 'label', brand: 'Lucerne' };
  assert.equal(findLabelTwin([cheese], { ...BOB_EVANS, name: 'Shredded Mexican Style Cheese Blend', brand: 'Lucerne Dairy Farms' }, null).id, 'f-ch');
});

// ---------- 3. grams <-> servings keeps the amount ----------
test('flipping grams -> servings -> grams gives back the same grams', () => {
  const food = { ...BOB_EVANS };
  const servings = flipAmount(food, 81.7, 'g', 'serving');
  near(flipAmount(food, servings, 'serving', 'g'), 81.7, 1e-9);
  assert.equal(amountInput(servings, 'serving'), '1.78');
  assert.equal(amountInput(81.7, 'g'), '81.7');
  assert.equal(amountInput(4, 'serving'), '4');
});

test('an amount he did not retype stays exact; one he typed is what he typed', () => {
  const exact = 81.7 / 46;
  assert.equal(typedAmount('1.78', '1.78', exact), exact); // box untouched
  assert.equal(typedAmount('4', '1.78', exact), 4);
  assert.equal(typedAmount('81,7', '1.78', exact), 81.7); // comma decimal
  assert.ok(Number.isNaN(typedAmount('', '1.78', exact)));
  assert.ok(Number.isNaN(typedAmount('-81.7', '1.78', exact))); // a minus sign is never an amount
  assert.ok(Number.isNaN(typedAmount('abc', '1.78', exact)));
});

test('an impossible amount is refused (a slipped decimal point: 8170 g, 400 servings)', () => {
  assert.ok(Number.isNaN(typedAmount(String(MAX_AMOUNT.g + 1), '', 0, 'g')));
  assert.ok(Number.isNaN(typedAmount(String(MAX_AMOUNT.serving + 1), '', 0, 'serving')));
  assert.equal(typedAmount('880', '', 0, 'g'), 880);
  assert.equal(typedAmount('12', '', 0, 'serving'), 12);
});

// ---------- 4. zero is not an amount ----------
test('a scale that reads 0 asks "How much?" instead of logging 0 g', () => {
  const food = { ...BOB_EVANS };
  const d = draftFromItem({ name: 'egg whites', state: 'na', qty: 0, unit: 'g', grams: 0, estimate: false, match: { kind: 'label', food } }, [], id);
  assert.equal(d.needsAmount, true);
  const ok = draftFromItem({ name: 'egg whites', state: 'na', qty: 81.7, unit: 'g', grams: 81.7, estimate: false, match: { kind: 'label', food } }, [], id);
  assert.ok(!ok.needsAmount);
});

// ---------- 6. meals already logged keep their own numbers ----------
test('a logged row whose saved food has changed since is shown and edited from its own numbers', () => {
  // 5 large whites logged on 12-3 (165 g, 86 cal); the saved food became the Bob Evans carton on 12-6.
  const row = { qty: 5, unit: 'serving', grams: 165, kcal: 85.8, protein: 18, carbs: 1.2, fat: 0.3, state: 'na' };
  const now = labelOnto(USDA_EGG_WHITE, BOB_EVANS);
  assert.equal(rowFitsFood(row, now), false);
  assert.equal(rowFitsFood(row, USDA_EGG_WHITE), true);
  assert.equal(amountText(row, now), '5 servings (165 g)'); // not "5 × 3 Tbsp (46g)"
  assert.equal(amountText({ ...row, qty: 4, grams: 184 }, now), '4 × 3 Tbsp (46g)');
  // a weighed row fits as long as the numbers per gram are the same
  assert.equal(rowFitsFood({ qty: 200, unit: 'g', grams: 200, kcal: 104, protein: 21.8, carbs: 1.5, fat: 0.3 }, USDA_EGG_WHITE), true);
  assert.equal(rowFitsFood({ qty: 200, unit: 'g', grams: 200, kcal: 104, protein: 21.8, carbs: 1.5, fat: 0.3 }, now), false);
  // a row counted in servings whose food lost its serving size cannot be worked out from the food at all
  assert.equal(rowFitsFood(row, { ...USDA_EGG_WHITE, serving_g: null }), false);
});

// ---------- 8. swapping a best guess for a real food ----------
test('a best guess swapped for a database food is no longer an estimate; a plate photo line still is', () => {
  const guess = { name: 'Zorblax chips', brand: null, state: 'na', source: 'estimate', fdc_id: null, basis: 'serving', kcal: 140, protein: 2, carbs: 19, fat: 6, serving_g: 28, serving_label: '1 oz' };
  const usda = { name: 'Potato chips', brand: null, state: 'na', source: 'usda', fdc_id: 1, basis: '100g', kcal: 536, protein: 7, carbs: 53, fat: 35, serving_g: null, serving_label: null };
  const d = draftFromItem({ name: 'zorblax chips', state: 'na', qty: 1, unit: 'serving', grams: 28, estimate: true, match: { kind: 'estimate', food: guess } }, [], id);
  assert.equal(d.estimate, true);
  const swapped = applyPick(d, { food: usda, foodId: null, src: 'usda' });
  assert.equal(swapped.estimate, false);
  assert.equal(swapped.qty, 28);
  const plate = draftFromItem({ name: 'chips', state: 'na', qty: 40, unit: 'g', grams: 40, estimate: true, plate: true, match: { kind: 'usda', food: usda } }, [], id);
  assert.equal(applyPick(plate, { food: { ...usda, fdc_id: 2 }, foodId: null, src: 'usda' }).estimate, true);
});

test('the same label read under another name is the same saved food (no second copy, no rewrite of a plain food)', () => {
  const honey = { id: 'f-h', name: 'Honey peanut butter', brand: null, state: 'na', source: 'label', fdc_id: null, basis: '100g', kcal: 625, protein: 21.875, carbs: 18.75, fat: 50, serving_g: 32, serving_label: '2 Tbsp (32g)', archived: false };
  const read = { ...honey, id: undefined, name: 'Peanut butter', brand: 'Skippy' };
  assert.equal(sameLabelProduct([honey], read).id, 'f-h');
  assert.equal(sameLabelProduct([honey], { ...read, kcal: 600 }), null);
  assert.equal(sameLabelProduct([{ ...honey, archived: true }], read), null);
  assert.equal(sameLabelProduct([{ ...honey, brand: 'Jif' }], read), null);
});

// ---------- store: a refresh from the server must not double food rows ----------
import { createStore } from '../js/store.js';

function miniServer(tables) {
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    const res = (status, body) => ({ status, ok: status < 300, json: async () => body });
    if ((init.method || 'GET') !== 'GET') return res(201, null);
    const offset = Number(u.searchParams.get('offset'));
    return res(200, (tables[table] || []).slice(offset, offset + Number(u.searchParams.get('limit'))));
  };
  return { fetch };
}

test('refresh from the server: a food row whose id starts with 0 or 1 is not counted twice, and a deleted one goes away', async () => {
  const mem = new Map();
  const storage = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => { mem.set(k, v); }, del: async (k) => { mem.delete(k); } };
  const row = (id) => ({ id, user_id: 'u1', day: '2026-12-05', logged_at: '2026-12-05T20:00:00+00:00', meal_id: `m-${id}`, name: 'Egg whites', qty: 100, unit: 'g', grams: 100, kcal: 54, protein: 11, carbs: 0, fat: 0 });
  // real ids from his log: one starts with "0", one with "1", one with "b"
  const tables = { food_log: [row('0fc9e918-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), row('1c360ccc-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), row('bf402d80-aaaa-4aaa-8aaa-aaaaaaaaaaaa')] };
  const clock = { t: Date.UTC(2026, 11, 6, 20, 0, 0) };
  const store = createStore({ fetch: miniServer(tables).fetch, storage, getToken: async () => 't', refreshToken: async () => 't', url: 'https://x.test', anonKey: 'anon', now: () => clock.t });
  await store.init({ id: 'u1' });
  await store.reconcile();
  assert.equal(store.all('food_log').length, 3);
  clock.t += 6 * 60 * 1000;
  await store.reconcile(); // the same three rows come back
  assert.equal(store.all('food_log').length, 3, 'rows were added a second time');
  const kcal = store.all('food_log').reduce((t, r) => t + r.kcal, 0);
  assert.equal(kcal, 162);
  // deleted elsewhere (another device, a fix in the database): it must leave the phone too
  tables.food_log = tables.food_log.filter((r) => !r.id.startsWith('0'));
  clock.t += 6 * 60 * 1000;
  await store.reconcile();
  assert.deepEqual(store.all('food_log').map((r) => r.id[0]).sort(), ['1', 'b']);
  store.stop();
});

test('a phone copy that already holds a row twice paints it once', async () => {
  const mem = new Map();
  const storage = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => { mem.set(k, v); }, del: async (k) => { mem.delete(k); } };
  const r = { id: '0fc9e918', user_id: 'u1', day: '2026-12-05', kcal: 54 };
  mem.set('physiq:v2:meta', JSON.stringify({ userId: 'u1', lastReconcile: Date.UTC(2026, 11, 6, 20, 0, 0) }));
  mem.set('physiq:v2:cache:food_log', JSON.stringify([r, { ...r }, { ...r, id: 'bf402d80' }]));
  const store = createStore({ fetch: async () => { throw new TypeError('offline'); }, storage, getToken: async () => 't', refreshToken: async () => 't', url: 'https://x.test', anonKey: 'anon', now: () => Date.UTC(2026, 11, 6, 20, 1, 0) });
  await store.init({ id: 'u1' });
  assert.equal(store.all('food_log').length, 2);
  store.stop();
});

test('offline: a new food logged, then used again before the first sync, still reaches the server (the meal is not dropped)', async () => {
  const mem = new Map();
  const storage = { get: async (k) => mem.get(k) ?? null, set: async (k, v) => { mem.set(k, v); }, del: async (k) => { mem.delete(k); } };
  const tables = { foods: [], food_log: [] };
  let offline = true;
  const rejected = [];
  // PostgREST with the real foreign key: food_log.food_id must exist in foods, else 409
  const fetch = async (url, init = {}) => {
    if (offline) throw new TypeError('Failed to fetch');
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    const res = (status, body) => ({ status, ok: status < 300, json: async () => body });
    if ((init.method || 'GET') === 'POST') {
      const body = JSON.parse(init.body);
      if (table === 'food_log' && body.food_id && !tables.foods.some((f) => f.id === body.food_id)) { rejected.push(body.id); return res(409, { code: '23503' }); }
      const list = (tables[table] ||= []);
      const i = list.findIndex((r) => r.id === body.id);
      if (i >= 0) list[i] = body; else list.push(body);
      return res(201, null);
    }
    return res(200, (tables[table] || []).slice(0, 1000));
  };
  let n = 0;
  const store = createStore({ fetch, storage, getToken: async () => 't', refreshToken: async () => 't', url: 'https://x.test', anonKey: 'anon', now: () => Date.UTC(2026, 11, 6, 20, 0, 0), uuid: () => `op-${++n}` });
  await store.init({ id: 'u1' });
  store.put('foods', { id: 'food-x', name: 'Granola', use_count: 1 });
  store.put('food_log', { id: 'log-a', day: '2026-12-06', food_id: 'food-x', name: 'Granola', kcal: 200 });
  await store.syncNow(); // no signal: both stay queued
  store.put('foods', { id: 'food-x', name: 'Granola', use_count: 2 }); // tapped again: the food row is written again
  store.put('food_log', { id: 'log-b', day: '2026-12-06', food_id: 'food-x', name: 'Granola', kcal: 200 });
  offline = false;
  await store.syncNow();
  assert.deepEqual(rejected, []);
  assert.deepEqual(tables.food_log.map((r) => r.id), ['log-a', 'log-b']);
  assert.equal(tables.foods[0].use_count, 2);
  assert.equal(store.dropped(), 0);
  store.stop();
});

// ---------- several photos: the label photo and the scale photo of the same food ----------
import { labelOverScale } from '../js/lib/food-draft.js';

test('scale photo + label photo of the same food in one go: one line, the scale weight at the label numbers', () => {
  const scale = { ...draftFromItem({ name: 'egg whites', state: 'na', qty: 81.7, unit: 'g', grams: 81.7, estimate: false, match: { kind: 'my_food', food_id: 'f-egg' } }, [USDA_EGG_WHITE], id), fromPhoto: 'scale' };
  const label = { ...draftFromItem({ name: 'Liquid egg whites', state: 'na', qty: 1, unit: 'serving', grams: 46, estimate: true, match: { kind: 'label', food: BOB_EVANS } }, [USDA_EGG_WHITE], id), fromPhoto: 'label' };
  const rice = { ...draftFromItem({ name: 'white rice', state: 'cooked', qty: 150, unit: 'g', grams: 150, estimate: false, match: { kind: 'usda', food: { name: 'White rice', state: 'cooked', source: 'usda', fdc_id: 9, basis: '100g', kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, serving_g: null, serving_label: null } } }, [], id), fromPhoto: 'scale' };
  const { drafts, merged } = labelOverScale([scale, label, rice]);
  assert.equal(drafts.length, 2);
  assert.deepEqual(merged, ['Egg whites']);
  const d = drafts[0];
  assert.equal(d.src, 'label');
  assert.equal(d.qty, 81.7); assert.equal(d.unit, 'g');
  assert.equal(d.replaceId, 'f-egg'); // the saved food the scale line had matched becomes the labelled product
  assert.equal(d.foodId, null);
  near(macrosFor(d.food, d.qty, d.unit).protein, 8.88);
  // a label photo of something that was not weighed stays its own line (1 serving)
  const alone = labelOverScale([rice, label]);
  assert.equal(alone.drafts.length, 2);
  assert.deepEqual(alone.merged, []);
});
