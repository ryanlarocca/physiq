import test from 'node:test';
import assert from 'node:assert/strict';
import { dayTotals, macrosFor } from '../js/lib/nutrition.js';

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
