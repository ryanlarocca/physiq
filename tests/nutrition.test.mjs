import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dayTotals, macrosFor, normPhrase, unitsFor, safeMacros, defaultAmount, sumMacros, fmtQty, amountText,
  groupMeals, leftOver, withAlias, isSameFood, stateTwin, sameLabelProduct,
} from '../js/lib/nutrition.js';
import { draftFromItem, draftFromSavedFood, applyPick, calc, tagOf, logSource } from '../js/lib/food-draft.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('dayTotals sums only the saved snapshot of that day', () => {
  const rows = [
    { day: '2026-12-01', kcal: 200, protein: 30, carbs: 0, fat: 5 },
    { day: '2026-12-01', kcal: '300', protein: 10, carbs: 40, fat: 10.5 },
    { day: '2026-11-30', kcal: 999, protein: 99, carbs: 99, fat: 99 },
  ];
  assert.deepEqual(dayTotals(rows, '2026-12-01'), { kcal: 500, protein: 40, carbs: 40, fat: 15.5 });
  assert.deepEqual(dayTotals([], '2026-12-01'), { kcal: 0, protein: 0, carbs: 0, fat: 0 });
});

test('macrosFor: per 100 g food, grams', () => {
  const chicken = { basis: '100g', kcal: 120, protein: 22.5, carbs: 0, fat: 2.6, serving_g: null };
  const m = macrosFor(chicken, 300, 'g');
  assert.equal(m.grams, 300);
  near(m.kcal, 360); near(m.protein, 67.5); near(m.fat, 7.8);
});

test('macrosFor: servings on a per-100 g food use serving_g', () => {
  const banana = { basis: '100g', kcal: 89, protein: 1.1, carbs: 22.8, fat: 0.3, serving_g: 118 };
  const m = macrosFor(banana, 2, 'serving');
  assert.equal(m.grams, 236);
  near(m.kcal, 89 * 2.36);
  assert.throws(() => macrosFor({ ...banana, serving_g: null }, 1, 'serving'));
});

test('macrosFor: per-serving food multiplies by qty and needs serving unit', () => {
  const bar = { basis: 'serving', kcal: 210, protein: 20, carbs: 22, fat: 7, serving_g: 60 };
  const m = macrosFor(bar, 1.5, 'serving');
  near(m.kcal, 315); near(m.protein, 30); assert.equal(m.grams, 90);
  assert.throws(() => macrosFor(bar, 100, 'g'));
  assert.equal(macrosFor({ ...bar, serving_g: null }, 1, 'serving').grams, null);
});

test('macrosFor rejects bad amounts', () => {
  assert.throws(() => macrosFor({ basis: '100g', kcal: 1, protein: 1, carbs: 1, fat: 1 }, 'x', 'g'));
  assert.throws(() => macrosFor({ basis: '100g', kcal: 1, protein: 1, carbs: 1, fat: 1 }, 5, 'oz'));
});

test('macrosFor: 100 g basis at several amounts, including zero and decimals', () => {
  const rice = { basis: '100g', kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, serving_g: null };
  const z = macrosFor(rice, 0, 'g');
  assert.equal(z.grams, 0); assert.equal(z.kcal, 0); assert.equal(z.protein, 0);
  const d = macrosFor(rice, 42.5, 'g');
  near(d.kcal, 130 * 0.425); near(d.carbs, 28 * 0.425);
  near(macrosFor(rice, 100, 'g').kcal, 130);
});

test('macrosFor: serving basis with decimal and zero servings', () => {
  const bar = { basis: 'serving', kcal: 200, protein: 10, carbs: 20, fat: 8, serving_g: 40 };
  near(macrosFor(bar, 0.5, 'serving').kcal, 100);
  assert.equal(macrosFor(bar, 0, 'serving').kcal, 0);
  assert.equal(macrosFor(bar, 0.5, 'serving').grams, 20);
});

test('macrosFor: serving unit on a 100 g food converts through serving_g', () => {
  const egg = { basis: '100g', kcal: 143, protein: 12.6, carbs: 0.7, fat: 9.5, serving_g: 50 };
  const m = macrosFor(egg, 3, 'serving');
  assert.equal(m.grams, 150);
  near(m.kcal, 143 * 1.5); near(m.fat, 9.5 * 1.5);
  assert.throws(() => macrosFor(egg, -1, 'g'));
});

test('unitsFor and safeMacros', () => {
  assert.deepEqual(unitsFor({ basis: 'serving' }), ['serving']);
  assert.deepEqual(unitsFor({ basis: '100g', serving_g: 118 }), ['g', 'serving']);
  assert.deepEqual(unitsFor({ basis: '100g', serving_g: null }), ['g']);
  assert.equal(safeMacros({ basis: '100g', kcal: 1, protein: 1, carbs: 1, fat: 1 }, 'x', 'g'), null);
  assert.equal(safeMacros(null, 1, 'g'), null);
  assert.equal(safeMacros({ basis: '100g', kcal: 100, protein: 1, carbs: 1, fat: 1 }, 50, 'g').kcal, 50);
});

test('defaultAmount: last used amount, else a sensible start', () => {
  assert.deepEqual(defaultAmount({ basis: '100g', serving_g: null, last_qty: 300, last_unit: 'g' }), { qty: 300, unit: 'g' });
  assert.deepEqual(defaultAmount({ basis: '100g', serving_g: 118, last_qty: 2, last_unit: 'serving' }), { qty: 2, unit: 'serving' });
  assert.deepEqual(defaultAmount({ basis: '100g', serving_g: null, last_qty: 2, last_unit: 'serving' }), { qty: 100, unit: 'g' });
  assert.deepEqual(defaultAmount({ basis: 'serving', last_qty: null }), { qty: 1, unit: 'serving' });
  // a label food (per 100 g with a serving) starts at 1 serving, never 100 g (the '61 P' confusion, 12-01)
  assert.deepEqual(defaultAmount({ basis: '100g', serving_g: 82, last_qty: null }), { qty: 1, unit: 'serving' });
});

test('normPhrase, withAlias, fmtQty, sumMacros, leftOver', () => {
  assert.equal(normPhrase('  Chicken,  BREAST! '), 'chicken breast');
  assert.deepEqual(withAlias([], 'Chicken', 'Chicken breast'), ['chicken']);
  assert.deepEqual(withAlias(['chicken'], 'chicken', 'Chicken breast'), ['chicken']);
  assert.deepEqual(withAlias(null, 'chicken breast', 'Chicken breast'), []);
  assert.equal(fmtQty(300), '300'); assert.equal(fmtQty(1.54), '1.5');
  assert.deepEqual(sumMacros([{ kcal: 1, protein: 2, carbs: 3, fat: 4 }, null, { kcal: 1, protein: 1, carbs: 1, fat: 1 }]), { kcal: 2, protein: 3, carbs: 4, fat: 5 });
  assert.deepEqual(leftOver(3250, 1093), { over: false, amount: 2157 });
  assert.deepEqual(leftOver(100, 130), { over: true, amount: 30 });
});

test('amountText', () => {
  assert.equal(amountText({ qty: 300, unit: 'g', state: 'raw' }), '300 g raw');
  assert.equal(amountText({ qty: 200, unit: 'g', state: 'na' }), '200 g');
  assert.equal(amountText({ qty: 2, unit: 'serving', state: 'na' }), '2 servings');
  assert.equal(amountText({ qty: 1, unit: 'serving', state: 'na' }, { serving_label: '1 medium' }), '1 medium');
  assert.equal(amountText({ qty: 2, unit: 'serving', state: 'na' }, { serving_label: 'bar' }), '2 × bar');
});

test('groupMeals: by meal_id, newest first, one day only', () => {
  const rows = [
    { id: 'a', day: '2026-12-01', meal_id: 'm1', logged_at: '2026-12-01T16:00:00Z', kcal: 100, protein: 1, carbs: 1, fat: 1 },
    { id: 'b', day: '2026-12-01', meal_id: 'm1', logged_at: '2026-12-01T16:00:00Z', kcal: 50, protein: 1, carbs: 1, fat: 1 },
    { id: 'c', day: '2026-12-01', meal_id: 'm2', logged_at: '2026-12-01T20:00:00Z', kcal: 10, protein: 0, carbs: 0, fat: 0 },
    { id: 'd', day: '2026-11-30', meal_id: 'm3', logged_at: '2026-11-30T20:00:00Z', kcal: 999, protein: 0, carbs: 0, fat: 0 },
    { id: 'e', day: '2026-12-01', meal_id: null, logged_at: '2026-12-01T08:00:00Z', kcal: 5, protein: 0, carbs: 0, fat: 0 },
  ];
  const m = groupMeals(rows, '2026-12-01');
  assert.deepEqual(m.map((x) => x.mealId), ['m2', 'm1', 'e']);
  assert.equal(m[1].rows.length, 2);
  assert.equal(m[1].totals.kcal, 150);
});

test('isSameFood and stateTwin', () => {
  const row = { id: '1', name: 'Chicken breast', brand: null, state: 'raw', basis: '100g', fdc_id: 171477, kcal: 120, protein: 22, carbs: 0, fat: 2.6 };
  assert.ok(isSameFood(row, { name: 'x', state: 'raw', fdc_id: 171477 }));
  assert.ok(!isSameFood(row, { name: 'x', state: 'cooked', fdc_id: 171477 }));
  assert.ok(!isSameFood({ ...row, archived: true }, { name: 'x', state: 'raw', fdc_id: 171477 }));
  const lab = { id: '2', name: 'Bar', brand: 'Acme', state: 'na', basis: 'serving', fdc_id: null, kcal: 200, protein: 20, carbs: 20, fat: 5 };
  assert.ok(isSameFood(lab, { name: 'bar', brand: 'ACME', state: 'na', basis: 'serving', fdc_id: null, kcal: 200, protein: 20, carbs: 20, fat: 5 }));
  assert.ok(!isSameFood(lab, { name: 'bar', brand: 'Acme', state: 'na', basis: 'serving', fdc_id: null, kcal: 201, protein: 20, carbs: 20, fat: 5 }));
  const cooked = { ...row, id: '3', state: 'cooked' };
  assert.equal(stateTwin([row, cooked], row, 'cooked').id, '3');
  assert.equal(stateTwin([row], row, 'cooked'), null);
});

const CHICKEN = { name: 'Chicken breast', brand: null, state: 'raw', source: 'usda', fdc_id: 1, basis: '100g', kcal: 120, protein: 22.5, carbs: 0, fat: 2.6, serving_g: null, serving_label: null };
let n = 0;
const id = () => `id${++n}`;

test('draftFromItem: USDA match, my food match, no match, unit repair', () => {
  const d = draftFromItem({ name: 'chicken breast', state: 'raw', assumed_state: true, qty: 300, unit: 'g', grams: 300, estimate: false, match: { kind: 'usda', fdc_id: 1, description: 'x', food: CHICKEN } }, [], id);
  assert.equal(d.name, 'Chicken breast'); assert.equal(tagOf(d), 'USDA'); assert.equal(calc(d).kcal, 360);
  const mine = { id: 'f1', name: 'Rice', state: 'cooked', basis: '100g', kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, serving_g: null };
  const r = draftFromItem({ name: 'rice', state: 'raw', qty: 200, unit: 'g', match: { kind: 'my_food', food_id: 'f1' } }, [mine], id);
  assert.equal(tagOf(r), 'MY FOODS'); assert.equal(r.state, 'cooked'); assert.equal(r.foodId, 'f1');
  const gone = draftFromItem({ name: 'rice', state: 'raw', qty: 200, unit: 'g', match: { kind: 'my_food', food_id: 'zzz' } }, [mine], id);
  assert.equal(gone.food, null); assert.equal(tagOf(gone), null); assert.equal(calc(gone), null);
  const counted = draftFromItem({ name: 'chicken', state: 'raw', qty: 1, unit: 'serving', grams: 150, match: { kind: 'usda', food: CHICKEN } }, [], id);
  assert.equal(counted.unit, 'g'); assert.equal(counted.qty, 150);
});

test('plate estimates are tagged ESTIMATE and logged as estimate', () => {
  const d = draftFromItem({ name: 'chicken', state: 'raw', qty: 150, unit: 'g', estimate: true, plate: true, match: { kind: 'usda', food: CHICKEN } }, [], id);
  assert.equal(tagOf(d), 'ESTIMATE'); assert.equal(logSource(d), 'estimate');
});

test('applyPick: a swap renames and remembers the phrase; a state switch keeps the name', () => {
  const d = draftFromItem({ name: 'chicken', state: 'raw', qty: 100, unit: 'g', match: { kind: 'usda', food: { ...CHICKEN, name: 'Thigh' } } }, [], id);
  const sw = applyPick(d, { food: CHICKEN, foodId: null, src: 'usda' });
  assert.equal(sw.name, 'Chicken breast'); assert.equal(sw.aliasPhrase, 'chicken');
  const cooked = { ...CHICKEN, state: 'cooked', kcal: 165 };
  const st = applyPick(sw, { food: cooked, foodId: null, src: 'usda' }, { keepName: true });
  assert.equal(st.state, 'cooked'); assert.equal(st.name, 'Chicken breast'); assert.equal(calc(st).kcal, 165);
});

test('draftFromSavedFood uses the given amount', () => {
  const row = { id: 'f', name: 'Banana', state: 'na', basis: '100g', kcal: 89, protein: 1, carbs: 22, fat: 0.3, serving_g: 118 };
  const d = draftFromSavedFood(row, { qty: 2, unit: 'serving' }, id);
  assert.equal(calc(d).grams, 236); assert.equal(logSource(d), 'my_foods');
});

test('a counted item ("a banana") keeps its real source; only the weight is approximate', () => {
  const d = draftFromItem({ name: 'chicken', state: 'raw', qty: 150, unit: 'g', estimate: true, match: { kind: 'usda', food: CHICKEN } }, [], id);
  assert.equal(tagOf(d), 'USDA'); assert.equal(logSource(d), 'usda'); assert.equal(d.approx, true); assert.equal(d.estimate, false);
});

test('12-6: the same label saved per serving and per 100 g is one product (rice chips)', () => {
  const saved = [{ id: 'a', name: 'Popped Rice Chips', brand: 'Quaker', source: 'label', basis: 'serving', kcal: 110, protein: 1, carbs: 23, fat: 1.5, serving_g: 28, archived: false }];
  const read = { name: 'Quaker Rice Chips', brand: 'Quaker', source: 'label', basis: '100g', kcal: 392.857, protein: 3.5714, carbs: 82.143, fat: 5.357, serving_g: 28 };
  assert.equal(sameLabelProduct(saved, read)?.id, 'a');
  assert.equal(sameLabelProduct(saved, { ...read, kcal: 420 }), null); // other numbers = another product
  assert.equal(sameLabelProduct(saved, { ...read, brand: 'Lays' }), null); // another brand
});
