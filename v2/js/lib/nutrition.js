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
