// Food page: the day's calories + macros, the meals eaten (tap one to fix it), and the My foods manager used by Settings.
import { store } from '../store.js';
import { today, addDays, fmtDay } from '../lib/dates.js';
import { dayTotals, groupMeals, leftOver, amountText, macrosFor, rowFitsFood } from '../lib/nutrition.js';
import { draftFromLogRow } from '../lib/food-draft.js';
import { esc, fmt, sheet, toast, busy, confirmSheet } from '../ui.js';
import * as settings from './settings.js';
import { openItemEditor } from './food-edit.js';
import { ensureFood } from './addfood.js';

const RELEVANT = ['food_log', 'settings', 'foods'];
const GEAR = '<svg viewBox="0 0 24 24"><path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.4"/><circle cx="8" cy="16" r="2.4"/></svg>';
const LEFT = '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>';
const RIGHT = '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';

let root = null;
let day = null; // null = today
let renderedToday = null;

const shown = () => day || today();
const pct = (v, goal) => (goal > 0 ? Math.max(0, Math.min(100, (v / goal) * 100)) : 0);

/** The day the Food page is showing, or null when it is today (the + logs there). */
export function shownDay() {
  return day && day !== today() ? day : null;
}

export function mount(el) {
  root = el;
  root.addEventListener('click', onClick);
  setInterval(() => { if (root && !root.hidden && renderedToday !== today()) render(); }, 30000);
  render();
}

export function show() {
  day = null;
  render();
}

export function refresh(changed) {
  if (RELEVANT.some((t) => changed.has(t))) render();
}

const timeOf = (iso) => (iso ? fmt.time(iso) : '');

function macroCol(label, eaten, target) {
  const lo = leftOver(target, eaten);
  return `<div><div class="lbl">${label}</div>
    <div class="fd-mv">${fmt.g(eaten)}<small> / ${fmt.g(target)} g</small></div>
    <div class="bar fd-mbar"><div style="width:${pct(eaten, target)}%"></div></div>
    <div class="fd-ml${lo.over ? ' over' : ''}">${fmt.g(lo.amount)} g ${lo.over ? 'over' : 'left'}</div></div>`;
}

function panel(s, d, isToday) {
  const t = dayTotals(store.all('food_log'), d);
  const lo = leftOver(s.calories, t.kcal);
  return `<div class="card fd-panel"><div class="lbl">${isToday ? 'Calories today' : 'Calories'}</div>
    <div class="fd-top"><div class="fd-cal">${fmt.cal(t.kcal)}<small>of ${fmt.cal(s.calories)}</small></div>
      <div class="fd-left${lo.over ? ' over' : ''}">${fmt.cal(lo.amount)} ${lo.over ? 'over' : 'left'}</div></div>
    <div class="bar fd-cbar"><div style="width:${pct(t.kcal, s.calories)}%"></div></div>
    <div class="fd-mac">${macroCol('Protein', t.protein, s.protein)}${macroCol('Carbs', t.carbs, s.carbs)}${macroCol('Fat', t.fat, s.fat)}</div></div>`;
}

function mealCard(m) {
  const foods = store.all('foods');
  const names = m.rows.map((r) => r.name).join(', ');
  const amounts = m.rows.map((r) => amountText(r, foods.find((f) => f.id === r.food_id))).join(', ');
  return `<button type="button" class="fd-meal row" data-meal="${esc(m.mealId)}">
    <div class="fd-mtxt"><div class="fd-mn">${esc(names)}</div><div class="fd-mw">${esc(timeOf(m.at))} · ${esc(amounts)}</div></div>
    <div class="fd-k">${fmt.cal(m.totals.kcal)} cal<small>${fmt.g(m.totals.protein)} P · ${fmt.g(m.totals.carbs)} C · ${fmt.g(m.totals.fat)} F</small></div></button>`;
}

function render() {
  if (!root) return;
  const s = store.one('settings');
  const d = shown();
  const isToday = d === today();
  renderedToday = today();
  const meals = groupMeals(store.all('food_log'), d);
  root.innerHTML = `
    <div class="view-head">
      <div><div class="eyebrow fd-day">
        <button class="fd-arrow" data-act="prev" aria-label="Previous day">${LEFT}</button>
        <span id="fdDayLabel">${esc(fmtDay(d, 'long'))}</span>
        <button class="fd-arrow" data-act="next" aria-label="Next day"${isToday ? ' disabled' : ''}>${RIGHT}</button></div>
        <h1>Food</h1></div>
      <button class="gear" data-act="settings" aria-label="Settings">${GEAR}</button>
    </div>
    ${panel(s, d, isToday)}
    <div class="card fd-eaten"><div class="lbl">${isToday ? 'Eaten today' : `Eaten · ${esc(fmtDay(d, 'md'))}`}</div>
      ${meals.length ? meals.map(mealCard).join('') : `<p class="fd-empty">${isToday ? 'Nothing logged yet today.' : 'Nothing logged this day.'}</p>`}</div>
    <p class="fd-hint">Tap + to add food</p>`;
}

function onClick(e) {
  const meal = e.target.closest('[data-meal]');
  if (meal) return openMeal(meal.dataset.meal);
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  if (b.dataset.act === 'settings') return settings.open();
  if (b.dataset.act === 'prev') { day = addDays(shown(), -1); return render(); }
  if (b.dataset.act === 'next') {
    const n = addDays(shown(), 1);
    day = n >= today() ? null : n;
    render();
  }
}

// ---------- editing what was eaten ----------

const mealRows = (mealId) => store.all('food_log').filter((r) => (r.meal_id || r.id) === mealId);

/** A Food-shaped stand-in built from a log row's saved numbers, for rows whose food is gone from My foods. */
function foodFromSnapshot(row) {
  const qty = Number(row.qty);
  if (!(qty > 0)) return null;
  const base = { name: row.name, brand: null, state: row.state || 'na', source: 'manual', fdc_id: null, serving_label: null };
  if (row.unit === 'serving') {
    const g = Number(row.grams);
    // With a known weight the stand-in is per 100 g with its own serving, so it can be changed in grams too.
    if (g > 0) return { ...base, basis: '100g', kcal: (row.kcal * 100) / g, protein: (row.protein * 100) / g, carbs: (row.carbs * 100) / g, fat: (row.fat * 100) / g, serving_g: g / qty };
    return { ...base, basis: 'serving', kcal: row.kcal / qty, protein: row.protein / qty, carbs: row.carbs / qty, fat: row.fat / qty, serving_g: null };
  }
  const g = Number(row.grams) || qty;
  return { ...base, basis: '100g', kcal: (row.kcal * 100) / g, protein: (row.protein * 100) / g, carbs: (row.carbs * 100) / g, fat: (row.fat * 100) / g, serving_g: null };
}

function editItem(row) {
  const linked = store.all('foods').find((f) => f.id === row.food_id) || null;
  // The saved food changed after this was logged (new label, edited numbers, serving removed): edit the row from
  // its own numbers, so changing the amount never swaps in the food's new numbers behind his back.
  const saved = linked && rowFitsFood(row, linked) ? linked : null;
  const food = saved || foodFromSnapshot(row);
  if (!food) { toast('This item cannot be edited. Delete it and add it again.'); return; }
  const draft = draftFromLogRow(row, saved);
  draft.food = food;
  openItemEditor({
    title: 'Change amount', draft, saveLabel: 'Save', canSwap: false, canRemove: false, allowState: !!saved,
    onSave: (nd) => {
      const m = macrosFor(nd.food, nd.qty, nd.unit);
      const keep = nd.foodId || row.food_id || null;
      const foodId = nd.food !== food ? (ensureFood(nd) || { id: null }).id : keep;
      store.put('food_log', {
        ...row, food_id: foodId, name: nd.name, state: nd.state, qty: nd.qty, unit: nd.unit, grams: m.grams,
        kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat,
      });
      toast('Updated');
    },
  });
}

function deleteRows(rows, label) {
  for (const r of rows) store.remove('food_log', r.id);
  toast(label, { undo: () => { for (const r of rows) store.put('food_log', r); } });
}

function openMeal(mealId) {
  if (!mealRows(mealId).length) return;
  sheet({
    title: 'This meal',
    render(body, close) {
      const draw = () => {
        const rows = mealRows(mealId).sort((a, b) => String(a.logged_at).localeCompare(String(b.logged_at)) || String(a.id).localeCompare(String(b.id)));
        if (!rows.length) { close(); return; }
        const foods = store.all('foods');
        const t = dayTotals(rows, rows[0].day);
        body.innerHTML = `<p class="fd-sub">${esc(timeOf(rows[0].logged_at))} · ${esc(fmt.cal(t.kcal))} cal · ${fmt.g(t.protein)} P · ${fmt.g(t.carbs)} C · ${fmt.g(t.fat)} F</p>
          <div class="fd-items">${rows.map((r) => `<div class="fd-item row">
            <button type="button" class="fd-itemtap" data-edit="${esc(r.id)}"><div class="fd-iname">${esc(r.name)}</div>
              <div class="fd-iwhat">${esc(amountText(r, foods.find((f) => f.id === r.food_id)))} · <span class="fd-edit">change</span></div></button>
            <div class="fd-k">${fmt.cal(r.kcal)} cal<small>${fmt.g(r.protein)} P · ${fmt.g(r.carbs)} C · ${fmt.g(r.fat)} F</small></div>
            <button type="button" class="fd-del" data-del="${esc(r.id)}" aria-label="Delete ${esc(r.name)}">×</button></div>`).join('')}</div>
          <button class="btn danger wide" id="fdDelMeal">Delete this meal</button>`;
      };
      draw();
      const off = store.on('change', (changed) => { if (changed.has('food_log')) draw(); });
      const stop = new MutationObserver(() => { if (!body.isConnected) { off(); stop.disconnect(); } });
      stop.observe(document.body, { childList: true });
      body.addEventListener('click', (e) => {
        const ed = e.target.closest('[data-edit]');
        if (ed) return editItem(mealRows(mealId).find((r) => r.id === ed.dataset.edit));
        const del = e.target.closest('[data-del]');
        if (del) {
          const r = mealRows(mealId).find((x) => x.id === del.dataset.del);
          if (r) deleteRows([r], `Deleted ${r.name}`);
          return;
        }
        if (e.target.closest('#fdDelMeal')) {
          const rows = mealRows(mealId);
          close();
          deleteRows(rows, 'Meal deleted');
        }
      });
    },
  });
}

// ---------- My foods manager (rendered inside Settings) ----------

/** Hook for Settings: the My foods list, with rename / edit numbers / default state / archive. */
export function renderMyFoodsManager(el) {
  const draw = () => {
    const all = store.all('foods');
    const active = all.filter((f) => !f.archived).sort((a, b) => a.name.localeCompare(b.name));
    const archived = all.filter((f) => f.archived).sort((a, b) => a.name.localeCompare(b.name));
    const line = (f) => `<button type="button" class="set-line fd-mf" data-food="${esc(f.id)}"><span class="fd-mfname">${esc(f.name)}${f.state && f.state !== 'na' ? ` <span class="fd-state">${esc(f.state)}</span>` : ''}${f.brand ? `<small>${esc(f.brand)}</small>` : ''}</span><span class="muted fd-mfnum">${f.basis === 'serving' ? `${esc(f.serving_label || 'serving')} · ${fmt.cal(f.kcal)} cal` : f.serving_g ? `${esc(f.serving_label || `${f.serving_g} g`)} · ${fmt.cal((f.kcal * f.serving_g) / 100)} cal` : `100 g · ${fmt.cal(f.kcal)} cal`}</span></button>`;
    el.innerHTML = `${active.length ? active.map(line).join('') : '<p class="hint">No saved foods yet. Foods you log are saved here automatically, so next time it is one tap.</p>'}
      ${archived.length ? `<div class="fd-arch"><div class="lbl" style="margin:14px 0 2px">Archived</div>${archived.map(line).join('')}</div>` : ''}`;
  };
  draw();
  const off = store.on('change', (changed) => {
    if (!el.isConnected) { off(); return; }
    if (changed.has('foods')) draw();
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-food]');
    if (!b) return;
    const f = store.all('foods').find((x) => x.id === b.dataset.food);
    if (f) editFood(f);
  });
}

function editFood(f) {
  sheet({
    title: f.archived ? 'Archived food' : 'Edit food',
    render(body, close) {
      // A label food is stored per 100 g (so it can be weighed) but edited per serving, as printed on the package.
      const asServing = f.basis === '100g' && Number(f.serving_g) > 0;
      const shown = asServing ? { kcal: (f.kcal * f.serving_g) / 100, protein: (f.protein * f.serving_g) / 100, carbs: (f.carbs * f.serving_g) / 100, fat: (f.fat * f.serving_g) / 100 } : f;
      let basis = asServing ? 'serving' : f.basis;
      let state = f.state || 'na';
      let dflt = !!f.is_default_state;
      const v = (n) => (n == null ? '' : String(+Number(n).toFixed(2)));
      const states = [['raw', 'Raw'], ['cooked', 'Cooked'], ['na', 'N/A']];
      body.innerHTML = `<div class="field-row"><label for="efName">Name</label><input id="efName" class="field" autocomplete="off" value="${esc(f.name)}"></div>
        <div class="field-row"><label for="efBrand">Brand (optional)</label><input id="efBrand" class="field" autocomplete="off" value="${esc(f.brand || '')}"></div>
        <div class="field-row"><label>Numbers are</label><div class="seg" id="efBasis"><button type="button" data-b="100g" class="${basis === '100g' ? 'on' : ''}">Per 100 g</button><button type="button" data-b="serving" class="${basis === 'serving' ? 'on' : ''}">Per serving</button></div></div>
        <div class="field-pair">
          <div class="field-row"><label for="efKcal">Calories</label><input id="efKcal" class="field" inputmode="decimal" value="${v(shown.kcal)}"></div>
          <div class="field-row"><label for="efPro">Protein (g)</label><input id="efPro" class="field" inputmode="decimal" value="${v(shown.protein)}"></div>
          <div class="field-row"><label for="efCarb">Carbs (g)</label><input id="efCarb" class="field" inputmode="decimal" value="${v(shown.carbs)}"></div>
          <div class="field-row"><label for="efFat">Fat (g)</label><input id="efFat" class="field" inputmode="decimal" value="${v(shown.fat)}"></div>
          <div class="field-row"><label for="efSg">One serving (g)</label><input id="efSg" class="field" inputmode="decimal" value="${v(f.serving_g)}"></div>
          <div class="field-row"><label for="efSl">Serving called</label><input id="efSl" class="field" autocomplete="off" value="${esc(f.serving_label || '')}"></div>
        </div>
        <div class="field-row"><label>Raw or cooked</label><div class="seg" id="efState">${states.map(([k, t]) => `<button type="button" data-s="${k}" class="${k === state ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        <div class="field-row"><label>When I do not say raw or cooked</label><div class="seg" id="efDef"><button type="button" data-d="1" class="${dflt ? 'on' : ''}">Use this one</button><button type="button" data-d="0" class="${dflt ? '' : 'on'}">Do not assume</button></div></div>
        <p class="hint" id="efHint">Changing numbers does not change meals already logged.</p>
        <button class="btn wide" id="efSave">Save</button>
        <button class="btn ghost wide" id="efArch" style="margin-top:10px">${f.archived ? 'Restore to My foods' : 'Archive (hide from My foods)'}</button>`;
      const $ = (id) => body.querySelector('#' + id);
      const seg = (id, attr, set) => $(id).addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        set(b.dataset[attr]);
        $(id).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      });
      // The boxes hold numbers for the basis that is lit. Switching the basis converts them (12-6: it only flipped
      // the switch, so "25 cal per serving" was saved as "25 cal per 100 g").
      const boxes = ['efKcal', 'efPro', 'efCarb', 'efFat'];
      const typed = () => Object.fromEntries(boxes.map((id) => [id, $(id).value]));
      let filled = typed(); // what the sheet put in the boxes
      let exact = { efKcal: shown.kcal, efPro: shown.protein, efCarb: shown.carbs, efFat: shown.fat }; // the unrounded numbers behind them
      const current = (id) => ($(id).value === filled[id] ? exact[id] : num(id));
      seg('efBasis', 'b', (x) => {
        if (x === basis) return;
        const sg = num('efSg');
        if (sg > 0) {
          const k = x === '100g' ? 100 / sg : sg / 100;
          const next = {};
          for (const id of boxes) { const n = current(id); next[id] = n == null ? null : n * k; }
          for (const id of boxes) $(id).value = v(next[id]);
          exact = next;
          filled = typed();
        }
        basis = x;
      });
      seg('efState', 's', (x) => { state = x; });
      seg('efDef', 'd', (x) => { dflt = x === '1'; });
      const num = (id) => {
        const raw = $(id).value.trim().replace(',', '.');
        const n = Number(raw);
        return raw !== '' && Number.isFinite(n) && n >= 0 ? n : null;
      };
      const save = $('efSave');
      save.onclick = () => busy(save, Promise.resolve().then(() => {
        const name = $('efName').value.trim();
        const [kcal, protein, carbs, fat] = boxes.map(current);
        if (!name) { $('efHint').textContent = 'Give it a name.'; return; }
        if ([kcal, protein, carbs, fat].includes(null)) { $('efHint').textContent = 'Fill in all four numbers (0 is fine).'; return; }
        const sg = num('efSg');
        // Per-serving numbers with a gram weight are kept per 100 g, so the food can still be weighed.
        const per100 = basis === 'serving' && sg > 0;
        const k = per100 ? 100 / sg : 1;
        store.put('foods', {
          ...f, name, brand: $('efBrand').value.trim() || null, basis: per100 ? '100g' : basis,
          kcal: kcal * k, protein: protein * k, carbs: carbs * k, fat: fat * k,
          serving_g: sg > 0 ? sg : null, serving_label: $('efSl').value.trim() || null, state, is_default_state: dflt,
        });
        toast('Saved');
        close();
      }));
      const arch = $('efArch');
      arch.onclick = async () => {
        if (!f.archived) {
          const ok = await confirmSheet(`Archive ${f.name}? It leaves your My foods list. Meals already logged keep their numbers.`, 'Archive');
          if (!ok) return;
        }
        store.put('foods', { ...f, archived: !f.archived });
        toast(f.archived ? 'Restored' : 'Archived');
        close();
      };
    },
  });
}

