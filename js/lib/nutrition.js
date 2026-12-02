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
    const label = food && food.serving_label ? String(food.serving_label) : '';
    const q = Number(row.qty);
    if (label) return `${q === 1 ? '' : `${fmtQty(q)} × `}${label}${state}`;
    return `${fmtQty(q)} serving${q === 1 ? '' : 's'}${state}`;
  }
  return `${fmtQty(row.qty)} g${state}`;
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
