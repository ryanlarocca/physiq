import test from 'node:test';
import assert from 'node:assert/strict';
import { sameFood, foodWords, dropPlateDuplicates } from '../js/lib/food-draft.js';

test('foodWords keeps what the food is, drops how it was cooked', () => {
  assert.deepEqual(foodWords('Mashed potatoes'), ['potato']);
  assert.deepEqual(foodWords('Red potato'), ['potato']);
  assert.deepEqual(foodWords('Chicken breast'), ['chicken', 'breast']);
  assert.deepEqual(foodWords('Asparagus'), ['asparagus']);
});

test('sameFood: same food cooked differently matches; different foods do not', () => {
  assert.ok(sameFood('Chicken breast', 'chicken breast'));
  assert.ok(sameFood('Red potato', 'Mashed potatoes'));
  assert.ok(sameFood('Rice', 'Fried rice'));
  assert.ok(!sameFood('Chicken breast', 'Chicken thigh'));
  assert.ok(!sameFood('Potato', 'Sweet potato'));
  assert.ok(!sameFood('Asparagus', 'Chicken breast'));
});

test('the 12-2 dinner: weighed chicken + potato, plate close-up of asparagus', () => {
  const drafts = [
    { name: 'Chicken breast', origName: 'chicken breast', fromPhoto: 'scale' },
    { name: 'Red potato', origName: 'red potato', fromPhoto: 'scale' },
    { name: 'Asparagus', origName: 'asparagus', fromPhoto: 'plate' },
    { name: 'Chicken breast', origName: 'chicken breast', fromPhoto: 'plate' },
    { name: 'Mashed potatoes', origName: 'mashed potatoes', fromPhoto: 'plate' },
    { name: 'Sour Brite Crawlers', origName: 'Sour Brite Crawlers' },
  ];
  const { drafts: kept, dropped } = dropPlateDuplicates(drafts);
  assert.deepEqual(kept.map((d) => d.name), ['Chicken breast', 'Red potato', 'Asparagus', 'Sour Brite Crawlers']);
  assert.deepEqual(dropped, ['Chicken breast', 'Mashed potatoes']);
});

test('no scale photo: plate guesses all stay', () => {
  const drafts = [{ name: 'Chicken breast', fromPhoto: 'plate' }, { name: 'Rice', fromPhoto: 'plate' }];
  assert.equal(dropPlateDuplicates(drafts).drafts.length, 2);
});

test('two scale photos of the same food both stay (two pieces weighed)', () => {
  const drafts = [{ name: 'Chicken breast', fromPhoto: 'scale' }, { name: 'Chicken breast', fromPhoto: 'scale' }];
  assert.equal(dropPlateDuplicates(drafts).drafts.length, 2);
});
