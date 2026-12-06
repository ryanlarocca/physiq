// Shared food sheets: change one item (amount, unit, raw/cooked, swap the food), search foods, enter numbers by hand.
// Used by the Check before saving sheet, the tap-a-saved-food amount sheet and the meal editor on the Food page.
import { store } from '../store.js';
import * as api from '../api.js';
import { esc, fmt, sheet, toast } from '../ui.js';
import { unitsFor, normPhrase, stateTwin, fmtQty, amountInput, typedAmount, amountProblem, flipAmount } from '../lib/nutrition.js';
import { calc, tagOf, applyPick } from '../lib/food-draft.js';

export const macroLine = (m) => `${fmt.cal(m.kcal)} cal · ${fmt.g(m.protein)} P · ${fmt.g(m.carbs)} C · ${fmt.g(m.fat)} F`;

/**
 * The numbers the way the package prints them: per serving when the food has a serving ("per 2 scoops (82g) ·
 * 310 cal · 50 P · 18 C · 4 F"), per 100 g only for foods that have no serving (plain USDA foods like chicken).
 */
export function perText(f) {
  const servingName = f.serving_label || (f.serving_g ? `${fmtQty(f.serving_g)} g` : 'serving');
  if (f.basis === 'serving') return `per ${servingName} · ${fmt.cal(f.kcal)} cal · ${fmt.g(f.protein)} P · ${fmt.g(f.carbs)} C · ${fmt.g(f.fat)} F`;
  if (f.serving_g) {
    const k = Number(f.serving_g) / 100;
    // Label foods: whole numbers, as printed. Plain USDA foods: one decimal under 10 g, so the serving times the
    // amount adds up to the total shown (1 egg white = 3.6 P; 5 = 18 P).
    const g = f.source === 'usda' ? fmt.g1 : fmt.g;
    return `per ${servingName} · ${fmt.cal(f.kcal * k)} cal · ${g(f.protein * k)} P · ${g(f.carbs * k)} C · ${g(f.fat * k)} F`;
  }
  return `per 100 g · ${fmt.cal(f.kcal)} cal · ${fmt.g(f.protein)} P · ${fmt.g(f.carbs)} C · ${fmt.g(f.fat)} F`;
}

const tagHtml = (d) => (tagOf(d) ? `<span class="fd-tag">${esc(tagOf(d))}</span>` : '');

/**
 * Change one item. draft = a draft from lib/food-draft.js. onSave(newDraft) gets the edited copy; onRemove() if allowed.
 * A draft with no food yet (no match) shows search / enter-by-hand first.
 */
export function openItemEditor({ title = 'Change', draft, saveLabel = 'Done', canSwap = true, canRemove = false, allowState = true, onSave, onRemove }) {
  let d = { ...draft };
  let shown = null; // what the amount box was filled with: untouched, the exact amount behind it stays (1.78 = 81.7 g)
  let done = false; // a second tap on the button while the sheet closes must not save twice
  sheet({
    title,
    render(body, close) {
      const draw = () => {
        if (!d.food) {
          body.innerHTML = `<div class="fd-ed-head"><b>${esc(d.name)}</b><span class="fd-tag fd-tag-none">NO MATCH</span></div>
            <p class="hint">I could not find this one. Search the food list, or type its numbers in yourself.</p>
            <button class="btn wide" data-a="search">Search foods</button>
            <button class="btn ghost wide" data-a="manual">Enter numbers by hand</button>
            ${canRemove ? '<button class="btn danger wide" data-a="remove">Remove this item</button>' : ''}`;
          return;
        }
        const units = unitsFor(d.food);
        shown = d.needsAmount || !(Number(d.qty) > 0) ? '' : amountInput(d.qty, d.unit);
        const unitCtl = units.length > 1
          ? `<div class="seg fd-unit" id="fdUnit">${units.map((u) => `<button type="button" data-u="${u}" class="${u === d.unit ? 'on' : ''}">${u === 'g' ? 'g' : 'servings'}</button>`).join('')}</div>`
          : `<span class="fd-unit-one">${units[0] === 'g' ? 'g' : 'servings'}</span>`;
        const stateCtl = allowState && (d.food.state === 'raw' || d.food.state === 'cooked') && d.food.source !== 'label'
          ? `<div class="field-row"><label>Raw or cooked</label><div class="seg" id="fdState">${['raw', 'cooked'].map((s) => `<button type="button" data-s="${s}" class="${s === d.state ? 'on' : ''}">${s === 'raw' ? 'Raw' : 'Cooked'}</button>`).join('')}</div></div>`
          : '';
        body.innerHTML = `<div class="fd-ed-head"><b>${esc(d.name)}</b>${tagHtml(d)}</div>
          <div class="field-row"><label for="fdQty">Amount</label>
            <div class="fd-amt"><input id="fdQty" class="field" type="text" inputmode="decimal" autocomplete="off" value="${esc(shown)}">${unitCtl}</div></div>
          ${stateCtl}
          <div class="fd-preview" id="fdPrev"></div>
          <p class="hint">${esc(d.food.serving_g || d.food.basis === 'serving' ? perText(d.food).replace(/^per /, '1 serving = ') : perText(d.food))}</p>
          ${canSwap ? '<button class="linkbtn" data-a="swap" style="text-align:left">Not the right food? Swap it</button>' : ''}
          <div class="btns">${canRemove ? '<button class="btn danger" data-a="remove" style="flex:0 0 110px">Remove</button>' : ''}<button class="btn" data-a="save" id="fdEdSave">${esc(saveLabel)}</button></div>`;
        preview();
      };
      const readQty = () => {
        const el = body.querySelector('#fdQty');
        if (!el) return;
        if (shown != null && el.value.trim() === shown && Number(d.qty) > 0) return; // untouched: keep the exact amount
        d.qty = typedAmount(el.value, null, null, d.unit);
        d.approx = false; // he typed the amount himself
        d.needsAmount = false;
        shown = null;
      };
      const preview = () => {
        const el = body.querySelector('#fdPrev');
        if (!el) return;
        const m = Number.isFinite(d.qty) && d.qty > 0 ? calc(d) : null;
        const box = body.querySelector('#fdQty');
        el.textContent = m ? macroLine(m) : (box && amountProblem(box.value, d.unit)) || 'Enter an amount';
        const btn = body.querySelector('#fdEdSave');
        if (btn) btn.disabled = !m;
      };
      body.addEventListener('input', (e) => { if (e.target.id === 'fdQty') { readQty(); preview(); } });
      body.addEventListener('click', async (e) => {
        const b = e.target.closest('button');
        if (!b || b.disabled) return;
        if (b.dataset.u) {
          readQty();
          const from = d.unit;
          if (from !== b.dataset.u) {
            // keep the same real amount when flipping between grams and servings, unrounded: the box shows it
            // rounded, and flipping back gives the grams he started with (12-6: 81.7 g -> 1.8 servings -> 82.8 g)
            if (Number.isFinite(d.qty) && d.qty > 0) d.qty = flipAmount(d.food, d.qty, from, b.dataset.u);
            d.unit = b.dataset.u;
          }
          return draw();
        }
        if (b.dataset.s) return switchState(b.dataset.s);
        const a = b.dataset.a;
        if (a === 'save') {
          readQty();
          if (done || !calc(d) || !(d.qty > 0)) return;
          done = true;
          close();
          onSave({ ...d });
        } else if (a === 'remove') {
          close();
          if (onRemove) onRemove();
        } else if (a === 'search' || a === 'swap') {
          readQty();
          openFoodSearch({ query: d.origName && !d.food ? d.origName : d.name, state: d.state, onPick: (pick) => { d = applyPick(d, pick); draw(); } });
        } else if (a === 'manual') {
          openManualFood({ name: d.name, onDone: (food) => { d = applyPick(d, { food, foodId: null, src: 'manual' }); draw(); } });
        }
      });
      async function switchState(to) {
        readQty();
        if (to === d.state) return;
        const seg = body.querySelector('#fdState');
        if (seg) seg.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        let pick = null;
        const twin = stateTwin(store.all('foods'), d.food, to);
        if (twin) pick = { food: twin, foodId: twin.id, src: 'my_foods' };
        else {
          try {
            const hit = (await api.searchFoods(d.name, to)).find((r) => r.food && r.food.state === to);
            if (hit) pick = { food: hit.food, foodId: null, src: 'usda' };
          } catch (err) {
            toast(err.message);
          }
        }
        if (pick) d = applyPick(d, pick, { keepName: true });
        else toast(`No ${to} version found. Use Swap to pick one.`);
        draw();
      }
      draw();
    },
  });
}

/** Search My foods (local) and the food list (server). onPick({ food, foodId, src }). */
export function openFoodSearch({ query = '', state, onPick }) {
  sheet({
    title: 'Find a food',
    render(body, close) {
      body.innerHTML = `<div class="field-row"><input id="fdQ" class="field" type="search" autocomplete="off" enterkeyhint="search" placeholder="Search foods" value="${esc(query)}"></div>
        <div id="fdRes" class="fd-results"></div>
        <button class="linkbtn" data-a="manual" style="text-align:left">Enter numbers by hand instead</button>`;
      const input = body.querySelector('#fdQ');
      const res = body.querySelector('#fdRes');
      const picks = [];
      let seq = 0;
      let timer = null;
      const row = (f, src, extra) => {
        picks.push({ food: f, foodId: src === 'my_foods' ? f.id : null, src });
        return `<button type="button" class="fd-result" data-i="${picks.length - 1}"><b>${esc(extra || f.name)}${f.state && f.state !== 'na' ? ` <span class="fd-state">${esc(f.state)}</span>` : ''}</b><span>${esc(perText(f))}</span></button>`;
      };
      const run = async () => {
        const q = input.value.trim();
        const mine = ++seq;
        picks.length = 0;
        const tokens = normPhrase(q).split(' ').filter(Boolean);
        const local = tokens.length ? store.all('foods').filter((f) => {
          if (f.archived) return false;
          const hay = `${normPhrase(f.name)} ${normPhrase(f.brand)} ${(f.aliases || []).join(' ')}`;
          return tokens.every((t) => hay.includes(t));
        }).slice(0, 8) : [];
        let html = local.length ? `<div class="lbl fd-sec">My foods</div>${local.map((f) => row(f, 'my_foods')).join('')}` : '';
        if (!q) { res.innerHTML = html; return; }
        res.innerHTML = `${html}<p class="hint">Searching…</p>`;
        let found = [];
        let err = null;
        try { found = await api.searchFoods(q, state === 'raw' || state === 'cooked' ? state : undefined); } catch (e) { err = e; }
        if (mine !== seq) return;
        picks.length = local.length;
        html += found.length
          ? `<div class="lbl fd-sec">Food list</div>${found.slice(0, 15).map((r) => row({ ...r.food, name: r.food.name || r.description }, 'usda', r.description || r.food.name)).join('')}`
          : `<p class="hint">${esc(err ? err.message : 'Nothing found. Try a simpler word, or enter the numbers by hand.')}</p>`;
        res.innerHTML = html;
      };
      input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 400); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); input.blur(); run(); } });
      body.addEventListener('click', (e) => {
        const r = e.target.closest('.fd-result');
        if (r) {
          const p = picks[Number(r.dataset.i)];
          if (!p) return;
          close();
          onPick(p);
          return;
        }
        if (e.target.closest('[data-a="manual"]')) {
          close();
          openManualFood({ name: input.value.trim(), onDone: (food) => onPick({ food, foodId: null, src: 'manual' }) });
        }
      });
      run();
      setTimeout(() => { if (!query) input.focus(); }, 250);
    },
  });
}

/** Type the numbers for a food. onDone(Food). */
export function openManualFood({ name = '', onDone }) {
  sheet({
    title: 'Enter numbers by hand',
    render(body, close) {
      let basis = '100g';
      body.innerHTML = `<div class="field-row"><label for="mName">Name</label><input id="mName" class="field" autocomplete="off" value="${esc(name)}"></div>
        <div class="field-row"><label>Numbers are</label><div class="seg" id="mBasis"><button type="button" data-b="100g" class="on">Per 100 g</button><button type="button" data-b="serving">Per serving</button></div></div>
        <div class="field-pair">
          <div class="field-row"><label for="mKcal">Calories</label><input id="mKcal" class="field" inputmode="decimal"></div>
          <div class="field-row"><label for="mPro">Protein (g)</label><input id="mPro" class="field" inputmode="decimal"></div>
          <div class="field-row"><label for="mCarb">Carbs (g)</label><input id="mCarb" class="field" inputmode="decimal"></div>
          <div class="field-row"><label for="mFat">Fat (g)</label><input id="mFat" class="field" inputmode="decimal"></div>
        </div>
        <div class="field-pair">
          <div class="field-row"><label for="mSg" id="mSgL">One serving (g, optional)</label><input id="mSg" class="field" inputmode="decimal"></div>
          <div class="field-row"><label for="mSl">Serving called</label><input id="mSl" class="field" autocomplete="off" placeholder="1 slice"></div>
        </div>
        <p class="hint" id="mHint"></p>
        <button class="btn wide" id="mSave">Use these numbers</button>`;
      const $ = (id) => body.querySelector('#' + id);
      $('mBasis').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-b]');
        if (!b) return;
        basis = b.dataset.b;
        $('mBasis').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      });
      const num = (id) => {
        const raw = $(id).value.trim().replace(',', '.');
        const v = Number(raw);
        return raw !== '' && Number.isFinite(v) && v >= 0 ? v : null;
      };
      $('mSave').onclick = () => {
        const nm = $('mName').value.trim();
        const kcal = num('mKcal'); const protein = num('mPro'); const carbs = num('mCarb'); const fat = num('mFat');
        if (!nm) { $('mHint').textContent = 'Give it a name.'; return; }
        if ([kcal, protein, carbs, fat].includes(null)) { $('mHint').textContent = 'Fill in all four numbers (0 is fine).'; return; }
        const sg = num('mSg');
        const sl = $('mSl').value.trim();
        close();
        onDone({
          name: nm, brand: null, state: 'na', source: 'manual', fdc_id: null, basis, kcal, protein, carbs, fat,
          serving_g: sg > 0 ? sg : null, serving_label: sl || null,
        });
      };
      setTimeout(() => { if (!name) $('mName').focus(); }, 250);
    },
  });
}
