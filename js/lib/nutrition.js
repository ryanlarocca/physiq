// Food math. Code, never AI: numbers come from saved foods; rounding happens only when displayed.

/** Sum of the saved snapshot columns for one day. */
export function dayTotals(foodLogRows, day) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const r of foodLogRows) {
    if (r.day !== day) continue;
    t.kcal += Number(r.kcal) || 0;
    t.protein += Number(r.protein) || 0;
    t.carbs += Number(r.carbs) || 0;
    t.fat += Number(r.fat) || 0;
  }
  return t;
}

/**
 * Nutrition for an amount of one food.
 * basis '100g': value x grams / 100 (unit 'serving' -> grams = qty x serving_g).
 * basis 'serving': value x qty (unit must be 'serving').
 */
export function macrosFor(food, qty, unit) {
  qty = Number(qty);
  if (!(qty >= 0)) throw new Error('Amount must be a number');
  if (food.basis === 'serving') {
    if (unit !== 'serving') throw new Error('A per-serving food needs a serving amount');
    const grams = food.serving_g ? qty * Number(food.serving_g) : null;
    return { grams, kcal: food.kcal * qty, protein: food.protein * qty, carbs: food.carbs * qty, fat: food.fat * qty };
  }
  let grams;
  if (unit === 'g') grams = qty;
  else if (unit === 'serving') {
    if (!food.serving_g) throw new Error('This food has no serving size');
    grams = qty * Number(food.serving_g);
  } else throw new Error(`Bad unit: ${unit}`);
  const k = grams / 100;
  return { grams, kcal: food.kcal * k, protein: food.protein * k, carbs: food.carbs * k, fat: food.fat * k };
}

// ---------- helpers used by the Food page and the Add food flow (all pure) ----------

const r1 = (n) => Math.round(n * 10) / 10;

/** Lower-case words only, single spaces: the form in which a typed phrase is compared and stored as an alias. */
export function normPhrase(s) {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Units a food can be measured in. */
export function unitsFor(food) {
  if (food.basis === 'serving') return ['serving'];
  return food.serving_g ? ['g', 'serving'] : ['g'];
}

/** macrosFor that returns null instead of throwing (blank or impossible amounts). */
export function safeMacros(food, qty, unit) {
  if (!food) return null;
  try {
    return macrosFor(food, qty, unit);
  } catch {
    return null;
  }
}

/** Amount a saved food opens with: what he logged last time, else 100 g / 1 serving. */
export function defaultAmount(food) {
  const units = unitsFor(food);
  const qty = Number(food.last_qty);
  if (qty > 0 && units.includes(food.last_unit)) return { qty, unit: food.last_unit };
  // First time: one serving whenever the food has one (a label food, a counted food); 100 g only for plain weighed foods.
  return units.includes('serving') ? { qty: 1, unit: 'serving' } : { qty: 100, unit: 'g' };
}

export function sumMacros(list) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const m of list) {
    if (!m) continue;
    t.kcal += m.kcal; t.protein += m.protein; t.carbs += m.carbs; t.fat += m.fat;
  }
  return t;
}

/** 2 -> "2", 1.5 -> "1.5", 0.25 -> "0.3" (one decimal at most, for display). */
export function fmtQty(n) {
  return String(r1(Number(n) || 0));
}

/** "300 g raw", "2 servings", "1 medium", "2 × medium" */
export function amountText(row, food) {
  const state = row.state === 'raw' || row.state === 'cooked' ? ` ${row.state}` : '';
  if (row.unit === 'serving') {
    const q = Number(row.qty);
    const g = Number(row.grams);
    // The saved food's serving changed after this was logged (5 "large whites" must not read "5 × 3 Tbsp (46g)"):
    // show what was logged, with its own weight.
    const moved = food && food.serving_g && g > 0 && q > 0 && Math.abs(g / q - Number(food.serving_g)) > 0.5;
    const label = food && food.serving_label && !moved ? String(food.serving_label) : '';
    if (label) return `${q === 1 ? '' : `${fmtQty(q)} × `}${label}${state}`;
    return `${fmtQty(q)} serving${q === 1 ? '' : 's'}${moved ? ` (${fmtQty(g)} g)` : ''}${state}`;
  }
  return `${fmtQty(row.qty)} g${state}`;
}

// ---------- amounts typed on a sheet ----------

/** More than this is a slipped decimal point or the wrong unit, never a meal. */
export const MAX_AMOUNT = { g: 5000, serving: 50 };

/** What the amount box shows: grams to one decimal, servings to two (81.7 g of a 46 g serving = 1.78). */
export function amountInput(qty, unit) {
  const n = Number(qty);
  if (!(n > 0)) return n === 0 ? '0' : '';
  const k = unit === 'serving' ? 100 : 10;
  return String(Math.round(n * k) / k);
}

/**
 * The amount for what is in the box. A box he did not touch (`text` is still what the sheet put there, `shown`)
 * keeps the exact amount behind it, so "1.78" does not turn 81.7 g into 81.9 g. NaN = not an amount:
 * blank, words, zero, a minus sign, or more than MAX_AMOUNT for the unit.
 */
export function typedAmount(text, shown, exact, unit) {
  const raw = String(text ?? '').trim();
  if (raw === '') return NaN;
  if (shown != null && raw === shown && Number(exact) > 0) return Number(exact);
  if (!/^\d*[.,]?\d+$|^\d+[.,]$/.test(raw)) return NaN;
  const v = Number(raw.replace(',', '.'));
  if (!Number.isFinite(v) || !(v > 0)) return NaN;
  if (unit && MAX_AMOUNT[unit] && v > MAX_AMOUNT[unit]) return NaN;
  return v;
}

/** Why typedAmount said no, in his words (or '' when the box is simply empty). */
export function amountProblem(text, unit) {
  const raw = String(text ?? '').trim().replace(',', '.');
  const v = Number(raw);
  if (raw !== '' && Number.isFinite(v) && unit && MAX_AMOUNT[unit] && v > MAX_AMOUNT[unit]) {
    return unit === 'g' ? `${fmtQty(v)} g is too much for one food. Check the number.` : `${fmtQty(v)} servings is too much for one food. Check the number.`;
  }
  return '';
}

/** The same real amount in the other unit, unrounded (rounding is for the screen only). */
export function flipAmount(food, qty, from, to) {
  const q = Number(qty);
  const sg = Number(food && food.serving_g);
  if (from === to || !(sg > 0) || !Number.isFinite(q)) return q;
  return to === 'g' ? q * sg : q / sg;
}

// ---------- logged rows vs the saved food ----------

/**
 * Do this logged row's own numbers still come out of the saved food? False once the food's numbers or serving
 * changed after the meal was logged (or the row can no longer be worked out from it at all). Such a row is shown
 * and edited from its own snapshot: changing a food never changes meals already logged.
 */
export function rowFitsFood(row, food) {
  const m = safeMacros(food, row.qty, row.unit);
  if (!m) return false;
  const close = (a, b) => Math.abs(Number(a) - Number(b)) <= Math.max(1, Math.abs(Number(b)) * 0.02);
  if (row.grams != null && m.grams != null && Math.abs(Number(row.grams) - m.grams) > Math.max(0.5, m.grams * 0.01)) return false;
  return close(row.kcal, m.kcal) && close(row.protein, m.protein) && close(row.carbs, m.carbs) && close(row.fat, m.fat);
}

/** Log rows of one day grouped into meals (rows sharing meal_id), newest meal first. */
export function groupMeals(rows, day) {
  const by = new Map();
  for (const r of rows) {
    if (r.day !== day) continue;
    const k = r.meal_id || r.id;
    if (!by.has(k)) by.set(k, { mealId: k, rows: [] });
    by.get(k).rows.push(r);
  }
  const meals = [...by.values()];
  for (const m of meals) {
    m.rows.sort((a, b) => String(a.logged_at).localeCompare(String(b.logged_at)) || String(a.id).localeCompare(String(b.id)));
    m.at = m.rows[0] ? String(m.rows[0].logged_at) : '';
    m.totals = dayTotals(m.rows, day);
  }
  meals.sort((a, b) => b.at.localeCompare(a.at));
  return meals;
}

/** "2,157 left" / "12 over" pieces: { over, amount } */
export function leftOver(target, eaten) {
  const d = Number(target) - Number(eaten);
  return { over: d < 0, amount: Math.abs(d) };
}

/** Existing aliases plus the phrase he used, unless it adds nothing. */
export function withAlias(aliases, phrase, foodName) {
  const list = Array.isArray(aliases) ? [...aliases] : [];
  const p = normPhrase(phrase);
  if (!p || p === normPhrase(foodName) || list.includes(p)) return list;
  list.push(p);
  return list;
}

const same = (a, b) => (a ?? null) === (b ?? null);
const sameNum = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;

/** Is this saved food the same product as `food` (a Food-shaped object)? Used to avoid duplicate My foods. */
export function isSameFood(row, food) {
  if (row.archived) return false;
  if (food.fdc_id != null) return Number(row.fdc_id) === Number(food.fdc_id) && row.state === food.state;
  return normPhrase(row.name) === normPhrase(food.name) && same(normPhrase(row.brand), normPhrase(food.brand))
    && row.state === food.state && row.basis === food.basis
    && sameNum(row.kcal, food.kcal) && sameNum(row.protein, food.protein) && sameNum(row.carbs, food.carbs) && sameNum(row.fat, food.fat);
}

/** The saved food with the same name in another state (raw <-> cooked), if he has one. */
export function stateTwin(foods, food, state) {
  const n = normPhrase(food.name);
  return foods.find((f) => !f.archived && f.state === state && normPhrase(f.name) === n) || null;
}

// ---------- a label replaces the saved food it is the label of ----------
// Ryan 12-6: his saved "Egg white" was the USDA generic (33 g "1 large white"). He photographed the Bob Evans carton
// (3 Tbsp (46g), 25 cal, 5 P) and the app kept using the generic. Rule: when a label is read, the label wins, and
// the saved food of the same name becomes that product: same row (so the chip, his name for it and his aliases
// stay), label numbers, label serving, label brand. Meals already logged keep their own numbers.

const wordsOf = (s) => normPhrase(s).split(' ').filter(Boolean).map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
const sameWords = (a, b) => { const x = wordsOf(a).sort().join(' '); return x !== '' && x === wordsOf(b).sort().join(' '); };

/** Two brand readings of one product ("Lucerne" / "Lucerne Dairy Farms"); a missing brand fits any. */
function brandFits(a, b) {
  const x = wordsOf(a); const y = wordsOf(b);
  if (!x.length || !y.length) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.every((w) => long.includes(w));
}

/**
 * The saved label food that is this very product under another name: same printed numbers, same serving, brand
 * not in conflict. (12-4: the honey peanut butter jar was read as "Peanut butter" one day and "Honey peanut butter"
 * another; "Lucerne" / "Lucerne Dairy Farms" cheese was saved twice.)
 */
// Numbers per 100 g whichever way they are stored, so a label saved "per serving" one day and "per 100 g" the
// next is still one product (12-6: Quaker rice chips were saved twice, 110 per 28 g and 392.9 per 100 g).
const per100 = (f, k) => (f.basis === 'serving'
  ? (Number(f.serving_g) > 0 ? (Number(f[k]) * 100) / Number(f.serving_g) : NaN)
  : Number(f[k]));
const closeNum = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(0.05, Math.abs(b) * 0.005);

export function sameLabelProduct(foods, food) {
  return foods.find((f) => !f.archived && f.source === 'label' && brandFits(f.brand, food.brand)
    && Number(f.serving_g) > 0 && Math.abs(Number(f.serving_g) - Number(food.serving_g)) < 0.01
    && ['kcal', 'protein', 'carbs', 'fat'].every((k) => closeNum(per100(f, k), per100(food, k)))) || null;
}

/**
 * The saved food a label belongs to, or null. `hintId` is the saved food the server matched the label's name to;
 * without it, a saved food whose name (or an alias) is the same words. Never an archived food or another brand.
 */
export function findLabelTwin(foods, food, hintId) {
  const ok = (f) => f && !f.archived && brandFits(f.brand, food.brand);
  const hinted = hintId ? foods.find((f) => f.id === hintId) : null;
  if (hinted) return ok(hinted) ? hinted : null;
  const hits = foods.filter((f) => ok(f) && (sameWords(f.name, food.name) || (f.aliases || []).some((a) => sameWords(a, food.name))));
  return hits.find((f) => f.is_default_state) || hits[0] || null;
}

/** The saved row `twin` rewritten as the label `food`. `name` = what he typed on the label sheet, if anything. */
export function labelOnto(twin, food, name) {
  const keep = String(name ?? '').trim() || twin.name;
  let aliases = withAlias(twin.aliases, food.name, keep);
  if (keep !== twin.name) aliases = withAlias(aliases, twin.name, keep);
  const sameServing = Number(twin.serving_g) > 0 && Math.abs(Number(twin.serving_g) - Number(food.serving_g)) < 0.01 && twin.basis === food.basis;
  return {
    ...twin, name: keep, brand: food.brand ?? twin.brand ?? null, source: 'label', fdc_id: null, basis: food.basis,
    kcal: food.kcal, protein: food.protein, carbs: food.carbs, fat: food.fat,
    serving_g: food.serving_g ?? null, serving_label: food.serving_label ?? null, aliases,
    // "5 servings" of the old serving is not 5 of the new one: start again from one label serving.
    ...(sameServing || twin.last_unit === 'g' ? {} : { last_qty: null, last_unit: null }),
  };
}
