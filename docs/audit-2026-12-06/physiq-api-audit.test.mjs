// Food audit 2026-12-06 (physiq-app/docs/audit-2026-12-06/REPORT.md). Each test failed before the patch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { parseMeal, parsePhoto, servingParts } = require('../lib/food');
const { loadData } = require('../lib/data');
const data = loadData();

const split = (name, amount, unit, state = 'unstated', brand = null) => ({ name, state, brand, amount, unit });
const fakeLlm = (items) => ({ splitMeal: async () => ({ items }), pickFoods: async () => new Map(), estimateFoods: async () => [] });
const say = (text, items, myFoods = []) => parseMeal(text, myFoods, { data, llm: fakeLlm(items), env: {} });
const near = (a, b, t = 0.06) => assert.ok(Math.abs(a - b) <= t, `${a} is not within ${t} of ${b}`);

// His saved food on the morning of 12-6: the USDA generic, serving = one large white.
const EGG = { id: 'f-egg', name: 'Egg white', brand: null, state: 'na', aliases: [], basis: '100g', serving_g: 33, serving_label: '1 large white', is_default_state: true };
const BOB_LABEL = { product_name: 'Liquid egg whites', brand: 'Bob Evans', serving_size_text: '3 Tbsp (46g)', serving_size_g: 46, servings_per_container: 10, calories: 25, protein_g: 5, carbs_g: 0, fat_g: 0 };
const photo = (out, myFoods = []) => parsePhoto({ imageBase64: 'x', mimeType: 'image/jpeg' }, myFoods, { data, llm: { readPhoto: async () => out, pickFoods: async () => new Map() }, env: {} });

test('12-6: scale + label with a saved food of the same name: the label wins, and names the saved food it replaces', async () => {
  const out = await photo({ kind: 'scale', heard: 'carton on scale', plate: null, menu: null,
    scale: { food_name: 'egg whites', state: 'unstated', reading: -81.7, unit: 'g', reading_secondary: null }, label: BOB_LABEL }, [EGG]);
  const it = out.items[0];
  assert.equal(it.match.kind, 'label');
  assert.equal(it.match.food_id, 'f-egg');
  assert.equal(it.grams, 81.7); assert.equal(it.unit, 'g');
  const f = it.match.food;
  assert.equal(f.serving_g, 46); assert.equal(f.serving_label, '3 Tbsp (46g)'); assert.equal(f.brand, 'Bob Evans');
  near((f.protein * 46 * 4) / 100, 20, 1e-9); // 4 servings = 20 g protein, not 14
  near((f.kcal * 81.7) / 100, 44.4);
});

test('a label photo names the saved food it is the label of; another brand is left alone', async () => {
  const label = { kind: 'label', heard: 'label', scale: null, plate: null, menu: null, label: BOB_LABEL };
  assert.equal((await photo(label, [{ ...EGG, name: 'Liquid egg whites' }])).label.food_id, 'f-egg');
  assert.equal((await photo(label, [{ ...EGG, aliases: ['liquid egg whites'] }])).label.food_id, 'f-egg');
  assert.equal((await photo(label, [{ ...EGG, name: 'Liquid egg whites', brand: 'Kirkland' }])).label.food_id, undefined);
  assert.equal((await photo(label, [])).label.food_id, undefined);
});

test('scale + label with no printed gram weight but a printed mL: the reading is used, not "1 serving"', async () => {
  const out = await photo({ kind: 'scale', heard: 'milk on scale', plate: null, menu: null,
    scale: { food_name: 'milk', state: 'unstated', reading: 360, unit: 'g', reading_secondary: null },
    label: { product_name: '1% Lowfat Milk', brand: 'Lucerne', serving_size_text: '1 cup (240mL)', serving_size_g: null, servings_per_container: 8, calories: 110, protein_g: 8, carbs_g: 13, fat_g: 2.5 } });
  const it = out.items[0];
  assert.equal(it.unit, 'serving'); assert.equal(it.qty, 1.5); assert.equal(it.estimate, true);
  assert.equal(it.match.food.basis, 'serving'); assert.equal(it.match.food.kcal, 110);
});

test('servingParts reads how the package counts a serving', () => {
  assert.deepEqual(servingParts('3 Tbsp (46g)'), { n: 3, kind: 'measure', unit: 'tbsp' });
  assert.deepEqual(servingParts('2 scoops (82g)'), { n: 2, kind: 'count', unit: 'scoop' });
  assert.deepEqual(servingParts('About 16 pieces (28g)'), { n: 16, kind: 'count', unit: 'piece' });
  assert.deepEqual(servingParts('1/2 cup (115g)'), { n: 0.5, kind: 'measure', unit: 'cup' });
  assert.deepEqual(servingParts('1 1/2 cups (40g)'), { n: 1.5, kind: 'measure', unit: 'cup' });
  assert.deepEqual(servingParts('0.5 cup'), { n: 0.5, kind: 'measure', unit: 'cup' });
  assert.deepEqual(servingParts('2 SPRING ROLLS'), { n: 2, kind: 'count', unit: 'spring roll' });
  assert.deepEqual(servingParts('1 tortilla (49g)'), { n: 1, kind: 'count', unit: 'tortilla' });
  assert.deepEqual(servingParts('1 large white'), { n: 1, kind: 'count', unit: 'large white' });
  assert.deepEqual(servingParts('1/2 cup dry (40 g)'), { n: 0.5, kind: 'measure', unit: 'cup' });
  assert.deepEqual(servingParts('8 fl oz (240mL)'), { n: 8, kind: 'measure', unit: 'floz' });
  assert.deepEqual(servingParts('1 can (12 fl oz)'), { n: 1, kind: 'count', unit: 'can' });
  assert.equal(servingParts('28 g').kind, 'weight');
  assert.equal(servingParts('1 oz (28g)').kind, 'weight');
  assert.equal(servingParts(null).kind, null);
  assert.equal(servingParts('serving').kind, null);
});

const POWDER = { id: 'f-pp', name: 'Protein powder', brand: null, state: 'na', aliases: [], basis: '100g', serving_g: 82, serving_label: '2 scoops (82g)', is_default_state: true };
const CHIPS = { id: 'f-ch', name: 'Rice chips', brand: 'Quaker', state: 'na', aliases: [], basis: '100g', serving_g: 28, serving_label: 'About 16 pieces (28g)', is_default_state: true };
const CREAMER = { id: 'f-cr', name: 'Zorblax creamer', brand: null, state: 'na', aliases: [], basis: '100g', serving_g: 15, serving_label: '1 Tbsp (15mL)', is_default_state: true };
const COTTAGE = { id: 'f-cc', name: 'Zorblax curd', brand: null, state: 'na', aliases: [], basis: '100g', serving_g: 115, serving_label: '1/2 cup (115g)', is_default_state: true };
const BOB = { ...EGG, brand: 'Bob Evans', serving_g: 46, serving_label: '3 Tbsp (46g)' };

test('"2 scoops of protein powder" is ONE serving when the label says 2 scoops (not 4 scoops, 100 g protein)', async () => {
  const it = (await say('2 scoops of protein powder', [split('protein powder', 2, 'other')], [POWDER])).items[0];
  assert.deepEqual([it.qty, it.unit, it.grams, it.estimate], [1, 'serving', 82, false]);
  const one = (await say('one scoop of protein powder', [split('protein powder', 1, 'other')], [POWDER])).items[0];
  assert.deepEqual([one.qty, one.grams], [0.5, 41]);
  // a container word that is not the label's word still counts servings, as before
  const tub = (await say('a tub of protein powder', [split('protein powder', 1, 'other')], [POWDER])).items[0];
  assert.deepEqual([tub.qty, tub.unit], [1, 'serving']);
});

test('"16 rice chips" is one serving when the label says about 16 pieces (not 16 servings, 1,760 cal)', async () => {
  const it = (await say('16 rice chips', [split('rice chips', 16, 'each')], [CHIPS])).items[0];
  assert.deepEqual([it.qty, it.unit, it.grams], [1, 'serving', 28]);
  const eight = (await say('8 rice chips', [split('rice chips', 8, 'each')], [CHIPS])).items[0];
  assert.deepEqual([eight.qty, eight.grams], [0.5, 14]);
});

test('spoken spoons and cups go by the label measure: 3 Tbsp of a "1 Tbsp" food = 3 servings, 1 cup of a "1/2 cup" food = 2', async () => {
  const a = (await say('3 tablespoons of zorblax creamer', [split('zorblax creamer', 3, 'tbsp')], [CREAMER])).items[0];
  assert.deepEqual([a.qty, a.unit, a.grams], [3, 'serving', 45]);
  const b = (await say('a cup of zorblax curd', [split('zorblax curd', 1, 'cup')], [COTTAGE])).items[0];
  assert.deepEqual([b.qty, b.unit, b.grams], [2, 'serving', 230]);
  const c = (await say('2 teaspoons of zorblax creamer', [split('zorblax creamer', 2, 'tsp')], [CREAMER])).items[0];
  near(c.grams, 10, 0.01);
  // his egg whites: 6 tablespoons = 2 label servings = 92 g
  const d = (await say('6 tablespoons of egg whites', [split('egg white', 6, 'tbsp')], [BOB])).items[0];
  assert.deepEqual([d.qty, d.unit, d.grams], [2, 'serving', 92]);
});

test('a count of a food whose label serving is a measure is not that many servings ("5 egg whites" is not 5 x 3 Tbsp)', async () => {
  const it = (await say('5 egg whites', [split('egg white', 5, 'each')], [BOB])).items[0];
  assert.equal(it.grams, 165); // five large whites (USDA 33 g each), flagged approximate
  assert.equal(it.estimate, true);
  // said in servings, it is servings
  const s = (await say('4 servings of egg whites', [split('egg white', 4, 'serving')], [BOB])).items[0];
  assert.deepEqual([s.qty, s.unit, s.grams, s.estimate], [4, 'serving', 184, false]);
});

test('unchanged: one each of a one-item serving, sizes, and weights', async () => {
  const TORT = { id: 'f-t', name: 'Flour tortillas', brand: 'Mission', state: 'na', aliases: [], basis: '100g', serving_g: 49, serving_label: '1 tortilla (49g)', is_default_state: true };
  const a = (await say('2 flour tortillas', [split('flour tortilla', 2, 'each')], [TORT])).items[0];
  assert.deepEqual([a.qty, a.unit, a.grams], [2, 'serving', 98]);
  const b = (await say('100 grams of protein powder', [split('protein powder', 100, 'g')], [POWDER])).items[0];
  assert.deepEqual([b.qty, b.unit, b.grams], [100, 'g', 100]);
  const c = (await say('5 egg whites', [split('egg white', 5, 'each')], [EGG])).items[0];
  assert.deepEqual([c.qty, c.unit, c.grams], [5, 'serving', 165]);
});

test('a per-serving food with no gram weight still counts what he said: "2 cups of milk" of a "1 cup (240mL)" label = 2 servings', async () => {
  const MILK = { id: 'f-m', name: 'Zorblax milk', brand: null, state: 'na', aliases: [], basis: 'serving', serving_g: null, serving_label: '1 cup (240mL)', is_default_state: true };
  const it = (await say('2 cups of zorblax milk', [split('zorblax milk', 2, 'cup')], [MILK])).items[0];
  assert.deepEqual([it.qty, it.unit, it.grams, it.estimate], [2, 'serving', null, false]);
  const real = (await say('2 cups of milk', [split('milk', 2, 'cup')], [{ ...MILK, name: 'Milk' }])).items[0];
  assert.deepEqual([real.qty, real.unit], [2, 'serving']); // used to come back as 1 serving
});
