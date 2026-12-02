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
    d.qty = Number(grams) > 0 ? Number(grams) : d.qty;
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
  }
  if (d.food) {
    if (STATES.includes(d.food.state)) d.state = d.food.state; // the numbers are for that state: never show another
    fitAmount(d, item.grams);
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
