// A "draft" is one food line before it is saved: what the Check before saving sheet works on.
// Pure functions only (no DOM), so Node tests can drive them. Numbers always come from macrosFor.
import { safeMacros, unitsFor } from './nutrition.js';

const TAGS = { my_foods: 'MY FOODS', usda: 'USDA', label: 'LABEL', manual: 'MANUAL' };
const STATES = ['raw', 'cooked', 'na'];

const cap = (s) => {
  const t = String(s ?? '').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
};

/** Keep the unit valid for the food (a per-serving food cannot be weighed, a food without serving_g cannot be counted). */
function fitAmount(d, grams) {
  const units = unitsFor(d.food);
  if (units.includes(d.unit)) return;
  if (d.unit === 'serving') { // food can only be weighed
    d.unit = 'g';
    // Weight unknown: never guess "1 g" (12-4: wine and peanut butter logged at 1 g). Leave it empty and ask.
    if (Number(grams) > 0) d.qty = Number(grams);
    else { d.qty = 0; d.needsAmount = true; d.approx = false; }
  } else if (d.food.serving_g && Number(grams) > 0) { // food can only be counted
    d.unit = 'serving';
    d.qty = Number(grams) / Number(d.food.serving_g);
  } else {
    d.unit = 'serving';
    d.qty = 1;
  }
}

/** From a server Item. `foods` = the saved foods (to resolve match.food_id on the phone). */
export function draftFromItem(item, foods, newId = () => crypto.randomUUID()) {
  const d = {
    id: newId(), name: cap(item.name), origName: String(item.name ?? ''), state: STATES.includes(item.state) ? item.state : 'na',
    assumed: !!item.assumed_state, qty: Number(item.qty) || 0, unit: item.unit === 'serving' ? 'serving' : 'g',
    // `plate` (set by the caller for plate photos) is a real estimate; a server `estimate` on its own only means the
    // weight came from a count or size ("a banana"), so the numbers are still USDA / My foods and only the grams are approximate.
    estimate: !!item.plate, approx: !!item.estimate && !item.plate, src: null, food: null, foodId: null, aliasPhrase: null,
    plate: !!item.plate, replaceId: null,
  };
  const m = item.match || { kind: 'none' };
  if (m.kind === 'my_food') {
    const f = foods.find((x) => x.id === m.food_id && !x.archived);
    if (f) { d.food = f; d.foodId = f.id; d.src = 'my_foods'; }
  } else if ((m.kind === 'usda' || m.kind === 'label' || m.kind === 'estimate') && m.food) {
    d.food = m.food;
    d.src = m.kind === 'estimate' || m.food.source === 'estimate' ? 'estimate' : m.food.source === 'label' ? 'label' : 'usda';
    // A best guess from the model (no database had the food): the numbers themselves are the estimate.
    if (d.src === 'estimate') { d.estimate = true; d.approx = false; }
    // A label read from the photo wins over the saved food of the same name; saving rewrites that saved food
    // as this product (12-6, Bob Evans egg whites). The server names the saved food it matched.
    if (d.src === 'label' && m.food_id && foods.some((x) => x.id === m.food_id && !x.archived)) d.replaceId = m.food_id;
  }
  if (d.food) {
    if (STATES.includes(d.food.state)) d.state = d.food.state; // the numbers are for that state: never show another
    fitAmount(d, item.grams);
    // Zero is not an amount (a scale that reads 0.0, an empty count): ask, never log 0 g.
    if (!(Number(d.qty) > 0)) { d.qty = 0; d.needsAmount = true; d.approx = false; }
  }
  return d;
}

/** From a saved food (a My foods row), at its last used amount or a given one. */
export function draftFromSavedFood(row, amount, newId = () => crypto.randomUUID()) {
  return {
    id: newId(), name: row.name, origName: row.name, state: row.state, assumed: false, qty: amount.qty, unit: amount.unit,
    estimate: false, src: 'my_foods', food: row, foodId: row.id, aliasPhrase: null,
  };
}

/** A draft for a food row that is already in the log (editing a logged item). */
export function draftFromLogRow(row, food) {
  return {
    id: row.id, name: row.name, origName: row.name, state: row.state || 'na', assumed: false, qty: Number(row.qty), unit: row.unit,
    estimate: row.source === 'estimate', src: row.source === 'estimate' ? (food ? 'my_foods' : 'manual') : row.source,
    food: food || null, foodId: food ? food.id : null, aliasPhrase: null,
  };
}

/**
 * Put a chosen food on a draft. pick = { food, foodId, src }. `keepName` is for raw/cooked switches (same food, other state);
 * a real swap renames the line and remembers the phrase he used so the server matches it next time.
 */
export function applyPick(d, pick, { keepName = false } = {}) {
  const next = { ...d, food: pick.food, foodId: pick.foodId || null, src: pick.src };
  if (STATES.includes(pick.food.state)) next.state = pick.food.state;
  next.assumed = false;
  next.replaceId = null;
  // A best guess swapped for a real food carries real numbers now. A plate photo's weight is still a guess.
  if (d.src === 'estimate' && pick.src !== 'estimate' && !d.plate) next.estimate = false;
  if (!keepName) {
    next.aliasPhrase = d.aliasPhrase || d.origName || d.name;
    next.name = cap(pick.food.name || d.name);
  }
  fitAmount(next, safeMacros(d.food, d.qty, d.unit)?.grams ?? null);
  return next;
}

export function calc(d) {
  return d.food ? safeMacros(d.food, d.qty, d.unit) : null;
}

/** What is written in food_log.source. */
export function logSource(d) {
  return d.estimate ? 'estimate' : d.src;
}

/** The small tag beside the name; null when the line has no match yet. */
export function tagOf(d) {
  if (!d.food) return null;
  return d.estimate ? 'ESTIMATE' : TAGS[d.src] || null;
}

// ---------- weighed foods win over plate guesses ----------
// Ryan 2026-12-02: he weighed the chicken and a red potato raw, then sent a close-up of the asparagus on the plate.
// The plate photo also caught the cooked chicken and the mash at the edge and added them as estimates: counted twice.
// When a meal has a scale photo, a plate-photo guess for the same food is left out.

// Cooking words, colours and states that don't change which food it is.
const NOT_THE_FOOD = new Set(['raw', 'cooked', 'grilled', 'baked', 'roasted', 'boiled', 'steamed', 'mashed', 'fried', 'pan',
  'seared', 'sauteed', 'sautéed', 'air', 'smashed', 'whipped', 'chopped', 'sliced', 'diced', 'shredded', 'plain', 'fresh',
  'red', 'white', 'yellow', 'gold', 'golden', 'russet', 'skinless', 'boneless', 'and', 'with', 'of', 'the', 'a', 'some', 'leftover']);

// Words that make it a different food when only one name has them.
const OTHER_FOOD = new Set(['sweet', 'ground', 'egg']);

function singular(w) {
  if (w.endsWith('oes')) return w.slice(0, -2); // potatoes, tomatoes
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) return w.slice(0, -1); // keeps asparagus, hummus
  return w;
}

/** The words that say what the food is: "Mashed potatoes" -> ['potato'], "Chicken breast" -> ['chicken', 'breast']. */
export function foodWords(name) {
  return String(name ?? '').toLowerCase().replace(/[^a-zà-ÿ ]+/g, ' ').split(/\s+/).filter(Boolean)
    .map(singular).filter((w) => !NOT_THE_FOOD.has(w));
}

/** Same food, however it was cooked: the last word (the kind of food) matches and one name's words all appear in the other. */
export function sameFood(a, b) {
  const x = foodWords(a);
  const y = foodWords(b);
  if (!x.length || !y.length) return false;
  if (x[x.length - 1] !== y[y.length - 1]) return false; // chicken breast vs chicken thigh, potato vs sweet potato… no
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (long.some((w) => !short.includes(w) && OTHER_FOOD.has(w))) return false; // potato vs sweet potato
  return short.every((w) => long.includes(w));
}

/**
 * Drops plate-photo guesses for foods that were also weighed in the same meal.
 * `drafts` carry `fromPhoto: 'scale' | 'plate'`. Returns { drafts, dropped: [names] }.
 */
export function dropPlateDuplicates(drafts) {
  const weighed = drafts.filter((d) => d.fromPhoto === 'scale');
  if (!weighed.length) return { drafts: drafts.slice(), dropped: [] }; // a copy: the caller empties and refills its own list
  const dropped = [];
  const kept = drafts.filter((d) => {
    if (d.fromPhoto !== 'plate') return true;
    const twin = weighed.find((w) => sameFood(w.origName || w.name, d.origName || d.name));
    if (twin) { dropped.push(d.name); return false; }
    return true;
  });
  return { drafts: kept, dropped };
}

/**
 * Several photos in one go: when one is the scale photo of a food and another is the label of that same food, they
 * are one line: the weight from the scale at the numbers on the label (the label wins). Before 12-6 the label photo
 * added its own "1 serving" line, so the food was counted twice and the weighed line kept the saved food's numbers.
 * `drafts` carry `fromPhoto: 'scale' | 'label' | 'plate'`. Returns { drafts, merged: [names] }.
 */
export function labelOverScale(drafts) {
  const out = drafts.slice();
  const merged = [];
  for (const lab of drafts) {
    if (lab.fromPhoto !== 'label' || !lab.food) continue;
    const i = out.findIndex((d) => d.fromPhoto === 'scale' && d.src !== 'label' && !d.usedLabel && sameFood(d.origName || d.name, lab.origName || lab.name));
    if (i < 0) continue;
    const w = out[i];
    const grams = w.food ? safeMacros(w.food, w.qty, w.unit)?.grams ?? null : (w.unit === 'g' ? w.qty : null);
    const next = {
      ...w, food: lab.food, src: 'label', foodId: null, replaceId: w.foodId || lab.replaceId || null, state: 'na', assumed: false,
      estimate: false, usedLabel: true,
    };
    if (w.unit === 'serving' || !unitsFor(lab.food).includes(w.unit)) { next.unit = w.unit; fitAmount(next, grams); }
    if (Number(grams) > 0 && unitsFor(lab.food).includes('g')) { next.unit = 'g'; next.qty = Number(grams); next.needsAmount = false; }
    out[i] = next;
    out.splice(out.indexOf(lab), 1);
    merged.push(w.name);
  }
  return { drafts: out, merged };
}
