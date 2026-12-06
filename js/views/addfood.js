// The + sheet: type, speak or snap what he ate, or tap a saved food. Every route ends in the
// Check before saving sheet; saving writes one food_log row per item (sharing a meal_id) with the
// numbers snapshotted through macrosFor, and keeps My foods up to date.
import { store } from '../store.js';
import * as api from '../api.js';
import { today, fmtDay, parseDay } from '../lib/dates.js';
import { activeFast, endFast } from '../lib/fast.js';
import { dayTotals, defaultAmount, sumMacros, unitsFor, withAlias, isSameFood, normPhrase, fmtQty, safeMacros, findLabelTwin, labelOnto, sameLabelProduct, amountInput, typedAmount, amountProblem, flipAmount } from '../lib/nutrition.js';
import { draftFromItem, draftFromSavedFood, calc, logSource, tagOf, dropPlateDuplicates, labelOverScale } from '../lib/food-draft.js';
import { esc, fmt, sheet, toast, busy, confirmSheet } from '../ui.js';
import { openItemEditor, perText } from './food-edit.js';
import { createRecorder } from '../lib/recorder.js';

const CAMERA = '<svg viewBox="0 0 24 24"><path d="M4 8h3l1.6-2.4h6.8L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.4"/></svg>';
const MIC = '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';
const DICTATE_HINT = 'Tap the mic on your keyboard to dictate';

/** Local noon-ish instant on `day` carrying the current time of day, so a past-day meal sorts sensibly. */
function loggedAtFor(day, now = new Date()) {
  const d = parseDay(day);
  d.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), 0);
  return d.toISOString();
}

// ---------- saving ----------

/**
 * The My foods row for a draft: the saved one, or (labels only, 12-6) a new one made from the label.
 * `used` bumps use_count / last_qty / last_unit / last_used_at; a swapped phrase is remembered as an alias.
 */
export function ensureFood(d, { used = false, iso = new Date().toISOString() } = {}) {
  // A model's guess is never saved as one of his foods: next time it is guessed again, and a label photo makes it exact.
  if (d.src === 'estimate' && !d.foodId) return null;
  const foods = store.all('foods');
  let row = d.foodId ? foods.find((f) => f.id === d.foodId) : null;
  if (!row && d.food) row = foods.find((f) => isSameFood(f, d.food)) || null;
  // A label read from a photo: the saved food of the same name becomes this product (the label wins, 12-6).
  if (!row && d.src === 'label' && d.food) {
    row = sameLabelProduct(foods, d.food); // the same product, saved under another name
    const twin = row ? null : labelTwinOf(d);
    if (twin) row = labelOnto(twin, d.food);
  }
  // 12-6 (Ryan): My foods is his label library + his basics + what he saves by hand. A voice, photo or search match
  // to a generic food logs fine but never becomes a new saved food: that is what filled the list with one-offs
  // (a 905 g "1 fruit" pineapple, a pint-glass beer). Only a label, or numbers he typed in himself, becomes a new
  // saved food.
  if (!row && d.src !== 'label' && d.src !== 'manual') return null;
  const base = row || {
    id: crypto.randomUUID(), name: d.name, brand: d.food.brand ?? null, state: d.food.state || d.state || 'na',
    source: d.food.source || 'manual', fdc_id: d.food.fdc_id ?? null, basis: d.food.basis,
    kcal: d.food.kcal, protein: d.food.protein, carbs: d.food.carbs, fat: d.food.fat,
    serving_g: d.food.serving_g ?? null, serving_label: d.food.serving_label ?? null, aliases: [],
    is_default_state: !foods.some((f) => !f.archived && normPhrase(f.name) === normPhrase(d.name)),
    use_count: 0, archived: false,
  };
  // A swap never teaches the food a new name (12-6: "ground beef with peppers and onions" became a name for ground
  // turkey). Names come from labels (labelOnto) and from his own edits.
  const aliases = Array.isArray(base.aliases) ? base.aliases : [];
  if (row && !used && aliases.length === (row.aliases || []).length && foods.includes(row)) return row;
  return store.put('foods', {
    ...base, aliases,
    ...(used ? { use_count: (Number(base.use_count) || 0) + 1, last_qty: d.qty, last_unit: d.unit, last_used_at: iso } : {}),
  });
}

/** The saved food a label line will rewrite when it is saved, or null. */
export function labelTwinOf(d) {
  if (d.src !== 'label' || !d.food || d.foodId) return null;
  const foods = store.all('foods');
  if (foods.some((f) => isSameFood(f, d.food)) || sameLabelProduct(foods, d.food)) return null; // already saved as this product
  return findLabelTwin(foods, d.food, d.replaceId);
}

/** Writes the meal. Returns { mealId, totals }. Throws only if an item has no usable numbers. */
function saveMeal({ day, drafts, inputKind, heard }) {
  const iso = new Date().toISOString();
  const loggedAt = day === today() ? iso : loggedAtFor(day);
  const mealId = crypto.randomUUID();
  const macros = drafts.map((d) => {
    const m = calc(d);
    if (!m) throw new Error(`No numbers for ${d.name}`);
    if (!(Number(d.qty) > 0)) throw new Error(`How much ${String(d.name).toLowerCase()}?`);
    return m;
  });
  const foodIds = drafts.map((d) => { const row = ensureFood(d, { used: true, iso }); return row ? row.id : null; });
  drafts.forEach((d, i) => {
    const m = macros[i];
    store.put('food_log', {
      id: d.id, day, logged_at: new Date(new Date(loggedAt).getTime() + i).toISOString(), meal_id: mealId, food_id: foodIds[i], name: d.name, state: d.state,
      qty: d.qty, unit: d.unit, grams: m.grams, kcal: m.kcal, protein: m.protein, carbs: m.carbs, fat: m.fat,
      source: logSource(d), input_kind: inputKind, heard: heard || null,
    });
  });
  return { mealId, totals: sumMacros(macros) };
}

async function afterSave(day, totals) {
  if (day === today() && activeFast()) {
    if (await confirmSheet('End your fast?', 'End fast')) endFast();
  }
  toast(`Meal saved · ${fmt.cal(totals.kcal)} cal`);
}

// ---------- Check before saving ----------

function openConfirm({ day, heard, drafts, inputKind, onSaved }) {
  let list = drafts.slice();
  let fixRec = null;
  let saving = false;
  sheet({
    title: 'Check before saving',
    onClose: () => { if (fixRec) fixRec.cancel(); },
    render(body, close) {
      // "Something to fix?" stays put while the lines below re-draw, so typing or recording is never lost.
      body.innerHTML = `<div class="fd-fix"><input id="fxText" class="field" enterkeyhint="send" autocomplete="off" placeholder="Something to fix? Say “I had 2 of them”">
          <button class="fd-rnd hot" id="fxMic" type="button" aria-label="Say what to fix">${MIC}</button></div>
        <p class="fd-note" id="fxNote" hidden></p>
        <div id="fdMain"></div>`;
      const main = body.querySelector('#fdMain');
      const fxNote = (t, err) => { const n = body.querySelector('#fxNote'); n.hidden = !t; n.textContent = t || ''; n.classList.toggle('err', !!err); };
      let fixing = false;
      const applyFix = async (said) => {
        said = String(said || '').trim();
        if (!said || fixing) return;
        fixing = true;
        fxNote('Updating…');
        try {
          const lines = list.map((d) => ({ name: d.name, qty: d.qty, unit: d.unit, serving_label: d.food ? d.food.serving_label || null : null }));
          const r = await api.reviseMeal(said, lines, store.all('foods'));
          const changes = (r.changes || []).slice().sort((a, b) => b.index - a.index);
          for (const c of changes) {
            const d = list[c.index];
            if (!d) continue;
            if (c.action === 'remove') { list.splice(c.index, 1); continue; }
            const next = { ...d, approx: false };
            if (c.action === 'multiply' && c.factor > 0) next.qty = Math.round(d.qty * c.factor * 100) / 100;
            if (c.action === 'set' && c.qty > 0) {
              const units = d.food ? unitsFor(d.food) : [c.unit];
              if (units.includes(c.unit)) { next.unit = c.unit; next.qty = c.qty; }
              else if (c.unit === 'g' && d.food && d.food.serving_g) { next.unit = 'serving'; next.qty = Math.round((c.qty / d.food.serving_g) * 100) / 100; }
              else if (c.unit === 'serving' && d.food && d.food.serving_g) { next.unit = 'g'; next.qty = c.qty * d.food.serving_g; }
            }
            if (next.qty > 0) next.needsAmount = false;
            list[c.index] = next;
          }
          const all = store.all('foods');
          for (const it of r.added || []) list.push(draftFromItem(it, all));
          const n = changes.length + (r.added || []).length;
          body.querySelector('#fxText').value = '';
          fxNote(n ? '' : 'I did not see anything to change in that. Try “make it 2” or “remove the rice”.', !n);
          draw();
        } catch (e) {
          fxNote(e.message || 'That did not go through. Try again.', true);
        } finally {
          fixing = false;
        }
      };
      fixRec = createRecorder({
        onStart: () => { body.querySelector('#fxMic').classList.add('listening'); fxNote('Listening… tap the mic when you are done'); },
        onStop: () => { const m = body.querySelector('#fxMic'); if (m) m.classList.remove('listening'); },
        onBlob: async (blob) => {
          fxNote('Writing down what you said…');
          try {
            const words = await api.transcribe(blob);
            if (!words) { fxNote('I did not catch that. Tap the mic and try again.', true); return; }
            body.querySelector('#fxText').value = words;
            await applyFix(words);
          } catch (e) { fxNote('Voice did not go through. Type it instead.', true); }
        },
        onError: (why) => fxNote(why === 'short' ? 'That was too short. Tap the mic and say it.' : why === 'denied' ? 'Physiq is not allowed to use the microphone. Type it instead.' : 'Voice is not available here. Type it instead.', why !== 'short'),
      });
      body.querySelector('#fxMic').onclick = () => (fixRec.recording ? fixRec.stop() : (fixRec.supported() ? fixRec.start() : (body.querySelector('#fxText').focus(), fxNote('Type what to fix, or use the mic on your keyboard.'))));
      body.querySelector('#fxText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyFix(e.target.value); } });
      const draw = () => {
        const s = store.one('settings');
        const resolved = list.map((d) => calc(d));
        const t = sumMacros(resolved);
        const eaten = dayTotals(store.all('food_log'), day);
        const after = { kcal: eaten.kcal + t.kcal, protein: eaten.protein + t.protein };
        const when = day === today() ? '' : ` (${fmtDay(day, 'md')})`;
        const lines = list.map((d, i) => {
          const m = resolved[i];
          const tag = tagOf(d);
          const grams = d.unit === 'serving' && m && m.grams != null ? ` · ${fmtQty(m.grams)} g` : '';
          const amount = d.needsAmount ? '<b class="fd-ask">How much?</b>' : d.unit === 'serving'
            ? `${amountInput(d.qty, 'serving')} serving${Number(d.qty) === 1 ? '' : 's'}${d.food && d.food.serving_label ? ` (${esc(d.food.serving_label)})` : ''}`
            : `${d.approx ? '≈ ' : ''}${fmtQty(d.qty)} g`;
          const state = d.food && (d.state === 'raw' || d.state === 'cooked') ? ` · ${d.state}${d.assumed ? ' (assumed)' : ''}` : '';
          const twin = labelTwinOf(d);
          const updates = twin ? ` · updates your saved ${esc(String(twin.name).toLowerCase())}` : '';
          return `<div class="fd-item row" data-i="${i}">
            <div><div class="fd-iname">${esc(d.name)}${tag ? `<span class="fd-tag fd-tag-${esc(tag.toLowerCase().replace(' ', '-'))}">${esc(tag)}</span>` : '<span class="fd-tag fd-tag-none">NO MATCH</span>'}</div>
              <div class="fd-iwhat">${m ? `${amount}${grams}${state}${d.src === 'estimate' ? ` · best guess${d.food && d.food.brand && /pollo|chipotle|mcdonald|taco|burger|grill|kitchen|cafe|restaurant|subway|wendy|panda|chick|wingstop|in-n-out|five guys|jack/i.test(d.food.brand) ? '' : ', snap the label to make it exact'}` : ''}${updates}` : esc(amount)} · <button type="button" class="fd-edit" data-change="${i}">${m ? 'change' : 'find it'}</button></div></div>
            <div class="fd-k">${m && !d.needsAmount ? `${fmt.cal(m.kcal)} cal<small>${fmt.g(m.protein)} P · ${fmt.g(m.carbs)} C · ${fmt.g(m.fat)} F</small>` : '<small>—</small>'}</div></div>`;
        }).join('');
        main.innerHTML = `${day === today() ? '' : `<p class="fd-sub">Adding to ${esc(fmtDay(day, 'short'))}</p>`}
          ${heard ? `<p class="fd-heard">Heard: <b>“${esc(heard)}”</b></p>` : ''}
          <div class="fd-items">${lines}</div>
          <div class="fd-total row"><b>${fmt.cal(t.kcal)} cal</b><span>${fmt.g(t.protein)} P · ${fmt.g(t.carbs)} C · ${fmt.g(t.fat)} F</span></div>
          <p class="fd-after">After saving${esc(when)}: ${fmt.cal(after.kcal)} of ${fmt.cal(s.calories)} cal · ${fmt.g(after.protein)} of ${fmt.g(s.protein)} g protein</p>
          <div class="btns fd-sticky"><button class="btn ghost" id="fdCancel" style="flex:0 0 110px">Cancel</button><button class="btn" id="fdSave">Save meal</button></div>`;
      };
      draw();
      body.addEventListener('click', async (e) => {
        const ch = e.target.closest('[data-change]');
        if (ch) {
          const i = Number(ch.dataset.change);
          openItemEditor({
            title: 'Change', draft: list[i], canRemove: true,
            onSave: (nd) => { list[i] = nd; draw(); },
            onRemove: () => {
              list.splice(i, 1);
              if (!list.length) { close(); return; }
              draw();
            },
          });
          return;
        }
        if (e.target.closest('#fdCancel')) return close();
        const save = e.target.closest('#fdSave');
        if (!save || saving) return;
        if (!list.length) { toast('Nothing to save. Cancel, or say what you had.'); return; }
        if (list.some((d) => !calc(d))) { toast('Find or remove the item with no match first'); return; }
        const ask = list.find((d) => d.needsAmount);
        if (ask) { toast(`How much ${ask.name.toLowerCase()}? Tap change.`); return; }
        saving = true;
        await busy(save, Promise.resolve().then(async () => {
          try {
            const { totals } = saveMeal({ day, drafts: list, inputKind, heard });
            close();
            if (onSaved) onSaved();
            await afterSave(day, totals);
          } catch (err) {
            saving = false;
            toast(err.message);
          }
        }));
      });
    },
  });
}

// ---------- label photo ----------

function openLabelSheet({ food, perContainer, twinId, day, onDone }) {
  // From the + he is logging food: the label sheet logs in one tap (1 serving filled in) and keeps the food in
  // My foods for next time. "Only save it" is the side door. (12-01: "Save to My foods" as the main button
  // saved the powder but logged nothing, and he thought the app lost it.)
  sheet({
    title: 'Nutrition label',
    render(body, close) {
      const units = unitsFor(food);
      const hasServing = units.includes('serving');
      let unit = hasServing ? 'serving' : 'g';
      // He already has this food saved under his own name (from the plain food list, or an older label): the label
      // wins. That saved food becomes this product, and keeps his name for it unless he types another.
      const all = store.all('foods');
      const have = all.find((f) => isSameFood(f, { ...food, source: 'label', fdc_id: null })) || sameLabelProduct(all, food);
      const twin = have ? null : findLabelTwin(all, food, twinId);
      body.innerHTML = `<div class="field-row"><label for="lbName">Name</label><input id="lbName" class="field" autocomplete="off" value="${esc((twin || have || food).name || '')}"></div>
        ${twin ? `<p class="hint" id="lbTwin">This updates your saved ${esc(String(twin.name).toLowerCase())} to the numbers and serving on this label. Meals already logged stay as they are.</p>` : ''}
        <div class="fd-lbnums"><div class="lbl">Printed on the label</div><b>${esc(perText(food))}</b>
          ${perContainer ? `<div class="sub">${esc(fmtQty(perContainer))} servings per container</div>` : ''}</div>
        <div class="field-row"><label for="lbQty">How much did you have?${food.serving_label && hasServing ? ` · 1 serving = ${esc(food.serving_label)}` : ''}</label>
          <div class="fd-amt"><input id="lbQty" class="field" inputmode="decimal" autocomplete="off" value="${hasServing ? '1' : ''}" placeholder="${hasServing ? '1' : 'grams'}">
          ${units.length > 1 ? `<div class="seg fd-unit" id="lbUnit"><button type="button" data-u="serving" class="on">servings</button><button type="button" data-u="g">g</button></div>` : `<span class="fd-unit-one">${unit === 'g' ? 'g' : 'servings'}</span>`}</div></div>
        <p class="fd-lbprev" id="lbPrev"></p>
        <p class="hint" id="lbHint"></p>
        <div class="btns"><button class="btn ghost" id="lbCancel" style="flex:0 0 110px">Cancel</button><button class="btn" id="lbSave">Log it</button></div>
        <button type="button" class="linkbtn" id="lbOnly" style="margin-top:12px">Only save it to My foods, don't log</button>`;
      const $ = (id) => body.querySelector('#' + id);
      // What the box shows is rounded; `exact` is the amount behind it until he types something else.
      let shown = $('lbQty').value;
      let exact = hasServing ? 1 : 0;
      const qtyVal = () => typedAmount($('lbQty').value, shown, exact, unit);
      const preview = () => {
        const q = qtyVal();
        const m = Number.isNaN(q) ? null : safeMacros(food, q, unit);
        $('lbPrev').textContent = m ? `${fmt.cal(m.kcal)} cal · ${fmt.g(m.protein)} P · ${fmt.g(m.carbs)} C · ${fmt.g(m.fat)} F${unit === 'serving' && m.grams ? ` · ${fmtQty(m.grams)} g` : ''}` : '';
      };
      preview();
      $('lbQty').addEventListener('input', preview);
      if ($('lbUnit')) {
        $('lbUnit').addEventListener('click', (e) => {
          const btn = e.target.closest('button[data-u]');
          if (!btn) return;
          const q = qtyVal();
          // keep the same amount when switching: 1 serving <-> 82 g (exactly: the box only shows it rounded)
          if (!Number.isNaN(q) && food.serving_g && unit !== btn.dataset.u) {
            exact = flipAmount(food, q, unit, btn.dataset.u);
            shown = amountInput(exact, btn.dataset.u);
            $('lbQty').value = shown;
          }
          unit = btn.dataset.u;
          $('lbUnit').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === btn));
          preview();
        });
      }
      const keepFood = (name) => {
        const candidate = { ...food, name, source: 'label', fdc_id: null };
        const foods = store.all('foods');
        const same = foods.find((f) => isSameFood(f, candidate)) || sameLabelProduct(foods, food);
        if (same) return same.name === name ? same : store.put('foods', { ...same, name, aliases: withAlias(same.aliases, same.name, name) });
        const now = twin ? foods.find((f) => f.id === twin.id && !f.archived) : null;
        if (now) return store.put('foods', labelOnto(now, food, name));
        return store.put('foods', {
          id: crypto.randomUUID(), name, brand: food.brand ?? null, state: food.state || 'na', source: 'label', fdc_id: null,
          basis: food.basis, kcal: food.kcal, protein: food.protein, carbs: food.carbs, fat: food.fat,
          serving_g: food.serving_g ?? null, serving_label: food.serving_label ?? null, aliases: [], is_default_state: true,
          use_count: 0, archived: false,
        });
      };
      $('lbCancel').onclick = () => close();
      $('lbOnly').onclick = () => {
        const name = $('lbName').value.trim();
        if (!name) { $('lbHint').textContent = 'Give it a name.'; return; }
        keepFood(name);
        close();
        toast('Saved to My foods (not logged)');
        onDone();
      };
      const save = $('lbSave');
      save.onclick = () => busy(save, Promise.resolve().then(async () => {
        const name = $('lbName').value.trim();
        const qty = qtyVal();
        if (!name) { $('lbHint').textContent = 'Give it a name.'; return; }
        if (Number.isNaN(qty)) { $('lbHint').textContent = amountProblem($('lbQty').value, unit) || 'Enter how much, like 1 serving or 82 g.'; return; }
        const row = keepFood(name);
        const d = draftFromSavedFood(row, { qty, unit });
        d.src = 'label';
        const { totals } = saveMeal({ day, drafts: [d], inputKind: 'label_photo', heard: null });
        close();
        onDone();
        await afterSave(day, totals);
      }));
    },
  });
}

// ---------- a photo that needs his words (a menu, or something it could not read) ----------

/**
 * Keeps the photo and asks him: menu items as buttons, plus a box and a mic. onAnswer(text) gets what he picked,
 * typed or said; the caller sends the same photo again with that as the caption.
 */
function openPhotoQuestion({ file, question, choices = [], onAnswer }) {
  let rec = null;
  sheet({
    title: question,
    onClose: () => { if (rec) rec.cancel(); },
    render(body, close) {
      const url = URL.createObjectURL(file);
      body.innerHTML = `<img class="fd-qimg" src="${url}" alt="">
        ${choices.length ? `<div class="fd-choices">${choices.map((c, i) => `<button type="button" class="fd-choice" data-i="${i}"><b>${esc(c.name)}</b>${c.calories_text ? `<small>${esc(c.calories_text)}</small>` : ''}</button>`).join('')}</div>` : ''}
        <div class="fd-fix"><input id="qText" class="field" enterkeyhint="send" autocomplete="off" placeholder="${choices.length ? 'Or say what you had' : 'Say or type what it is'}">
          <button class="fd-rnd hot" id="qMic" type="button" aria-label="Say it">${MIC}</button></div>
        <p class="fd-note" id="qNote" hidden></p>
        <button class="btn wide" id="qGo">Continue</button>`;
      const $ = (id) => body.querySelector('#' + id);
      const note = (t, err) => { $('qNote').hidden = !t; $('qNote').textContent = t || ''; $('qNote').classList.toggle('err', !!err); };
      const answer = (text) => {
        text = String(text || '').trim();
        if (!text) { note('Pick one, or say or type what you had.', true); return; }
        URL.revokeObjectURL(url);
        close();
        onAnswer(text);
      };
      body.addEventListener('click', (e) => {
        const c = e.target.closest('.fd-choice');
        if (c) answer(choices[Number(c.dataset.i)].name);
      });
      $('qGo').onclick = () => answer($('qText').value);
      $('qText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); answer(e.target.value); } });
      rec = createRecorder({
        onStart: () => { $('qMic').classList.add('listening'); note('Listening… tap the mic when you are done'); },
        onStop: () => { const m = $('qMic'); if (m) m.classList.remove('listening'); },
        onBlob: async (blob) => {
          note('Writing down what you said…');
          try {
            const words = await api.transcribe(blob);
            if (!words) { note('I did not catch that. Tap the mic and try again.', true); return; }
            $('qText').value = words;
            answer(words);
          } catch { note('Voice did not go through. Type it instead.', true); }
        },
        onError: (why) => note(why === 'short' ? 'That was too short. Tap the mic and say it.' : 'Voice is not available here. Type it instead.', why !== 'short'),
      });
      $('qMic').onclick = () => (rec.recording ? rec.stop() : (rec.supported() ? rec.start() : ($('qText').focus(), note('Type it, or use the mic on your keyboard.'))));
    },
  });
}

// ---------- the + sheet ----------

export function open({ day } = {}) {
  const target = day || today();
  let closed = false;
  let cleanupVoice = () => {};
  sheet({
    title: 'Add food',
    onClose: () => { closed = true; cleanupVoice(); },
    render(body, close) {
      // One chip per food: its raw and cooked versions share it (the amount sheet has the raw/cooked switch),
      // and the chip opens whichever he usually means.
      const byName = new Map();
      for (const f of store.all('foods')) {
        if (f.archived) continue;
        const key = `${String(f.name).toLowerCase()}|${String(f.brand || '').toLowerCase()}`;
        const uses = Number(f.use_count) || 0;
        const last = String(f.last_used_at || '');
        const cur = byName.get(key);
        if (!cur) { byName.set(key, { pick: f, uses, last }); continue; }
        cur.uses += uses;
        if (last > cur.last) cur.last = last;
        if (f.is_default_state && !cur.pick.is_default_state) cur.pick = f;
      }
      const foods = [...byName.values()]
        .sort((a, b) => b.uses - a.uses || b.last.localeCompare(a.last) || String(a.pick.name).localeCompare(String(b.pick.name)))
        .slice(0, 40).map((x) => x.pick);
      body.innerHTML = `${target === today() ? '' : `<p class="fd-sub">Adding to ${esc(fmtDay(target, 'short'))}</p>`}
        <div class="fd-ask">
          <textarea id="fdText" rows="1" enterkeyhint="send" autocomplete="off" placeholder="What did you eat?"></textarea>
          <button class="fd-rnd" id="fdCam" type="button" aria-label="Photo">${CAMERA}</button>
          <button class="fd-rnd hot" id="fdMic" type="button" aria-label="Dictate">${MIC}</button>
        </div>
        <input type="file" id="fdFile" accept="image/*" multiple hidden>
        <p class="fd-note" id="fdNote" hidden></p>
        <button class="btn wide" id="fdGo" hidden>Check this meal</button>
        <div class="fd-work" id="fdWork" hidden><i></i><span></span></div>
        <div class="lbl fd-sec">My foods</div>
        ${foods.length
          ? `<div class="fd-chips">${foods.map((f) => `<button type="button" class="fd-chip" data-food="${esc(f.id)}">${esc(f.name)}</button>`).join('')}</div>`
          : '<p class="hint">Foods you log are saved here, so next time it is one tap.</p>'}`;
      const $ = (id) => body.querySelector('#' + id);
      const input = $('fdText');
      let working = false;
      let voiceText = null;

      const note = (text, isError) => {
        $('fdNote').hidden = !text;
        $('fdNote').textContent = text || '';
        $('fdNote').classList.toggle('err', !!isError);
      };
      const updateGo = () => { $('fdGo').hidden = working || !input.value.trim(); };
      const setWorking = (text) => {
        working = !!text;
        $('fdWork').hidden = !text;
        $('fdWork').querySelector('span').textContent = text || '';
        for (const id of ['fdCam', 'fdMic', 'fdGo']) $(id).disabled = working;
        input.readOnly = working;
        body.querySelectorAll('.fd-chip').forEach((c) => { c.disabled = working; });
        updateGo();
      };

      const afterSaved = () => close();
      const handle = async (work, text) => {
        if (working) return;
        note('');
        setWorking(text);
        try {
          await work();
        } catch (e) {
          if (!closed) note(e.message || 'Something went wrong. Try again.', true);
        } finally {
          if (!closed) setWorking(null);
        }
      };

      const submit = () => {
        const text = input.value.trim();
        if (!text) return;
        const kind = voiceText != null && voiceText === text ? 'voice' : 'text';
        handle(async () => {
          const r = await api.parseMeal(text, store.all('foods'));
          if (closed) return;
          const all = store.all('foods');
          const drafts = (r.items || []).map((it) => draftFromItem(it, all));
          if (!drafts.length) { note('I could not find any food in that. Try again with amounts, like "300 g chicken breast".', true); return; }
          openConfirm({ day: target, heard: r.heard || text, drafts, inputKind: kind, onSaved: afterSaved });
        }, 'Reading your meal…');
      };

      // One or more photos -> one meal. A single label photo opens the label sheet (save it, maybe log some);
      // with several photos every readable one becomes lines of the same Check before saving sheet.
      const onPhotos = (files) => {
        files = Array.from(files || []).filter(Boolean).slice(0, 6);
        if (!files.length) return;
        const caption = input.value.trim();
        handle(async () => {
          const all = store.all('foods');
          const results = [];
          for (let i = 0; i < files.length; i += 3) { // three at a time keeps a weak signal from timing out
            const batch = files.slice(i, i + 3).map((f) => api.analysePhoto(f, caption, all).catch((e) => ({ kind: 'error', error: e })));
            results.push(...(await Promise.all(batch)));
            if (closed) return;
          }
          const failed = results.filter((r) => r.kind === 'error');
          if (failed.length === results.length) throw failed[0].error;
          // One photo that needs his words (a menu, or something it could not read): keep it and ask.
          if (files.length === 1 && (results[0].kind === 'menu' || results[0].kind === 'unknown')) {
            const r = results[0];
            const menu = r.kind === 'menu' && r.menu ? r.menu : null;
            openPhotoQuestion({
              file: files[0],
              question: menu ? 'Which one did you have?' : 'What is this?',
              choices: menu ? menu.items : [],
              onAnswer: (words) => {
                const said = menu && menu.restaurant && !words.toLowerCase().includes(menu.restaurant.toLowerCase()) ? `${words} (from ${menu.restaurant})` : words;
                input.value = said;
                input.dispatchEvent(new Event('input'));
                retryPhoto(files[0], said);
              },
            });
            return;
          }
          if (files.length === 1 && results[0].kind === 'label' && results[0].label && results[0].label.food) {
            const r = results[0];
            openLabelSheet({ food: r.label.food, perContainer: r.label.servings_per_container, twinId: r.label.food_id, day: target, onDone: afterSaved });
            return;
          }
          const drafts = [];
          const heard = [];
          let unread = failed.length;
          let anyPlate = false;
          for (const r of results) {
            if (r.kind === 'label' && r.label && r.label.food) {
              // a label alone says nothing about the amount: one serving, marked approximate, change it on the sheet
              const d = draftFromItem({ name: r.label.food.name, state: 'na', qty: 1, unit: 'serving', grams: r.label.food.serving_g, estimate: true, match: { kind: 'label', food: r.label.food, food_id: r.label.food_id } }, all);
              drafts.push({ ...d, fromPhoto: 'label' });
              if (r.heard) heard.push(r.heard);
            } else if ((r.kind === 'scale' || r.kind === 'plate') && Array.isArray(r.items) && r.items.length) {
              const plate = r.kind === 'plate';
              anyPlate = anyPlate || plate;
              drafts.push(...r.items.map((it) => ({ ...draftFromItem(plate ? { ...it, plate: true } : it, all), fromPhoto: r.kind })));
              if (r.heard) heard.push(r.heard);
            } else if (r.kind !== 'error') unread += 1;
          }
          // A food he weighed is not counted again because it also shows at the edge of a plate photo (12-2).
          // (12-6: emptying `drafts` here also emptied `kept`, the same array, so a plate photo on its own
          // always ended in "I could not tell what that photo shows".)
          const { drafts: kept, dropped } = dropPlateDuplicates(drafts);
          // The label photo and the scale photo of one food are one line: the weight, at the label's numbers.
          const { drafts: lines, merged } = labelOverScale(kept);
          drafts.splice(0, drafts.length, ...lines);
          if (!drafts.length) { note('I could not tell what that photo shows. Try a closer shot, or type what you ate.', true); return; }
          const kind = anyPlate ? 'plate_photo' : results.some((r) => r.kind === 'scale') ? 'scale_photo' : 'label_photo';
          openConfirm({ day: target, heard: heard.join(' · ') || null, drafts, inputKind: kind, onSaved: afterSaved });
          if (unread) toast(`${unread} photo${unread === 1 ? '' : 's'} could not be read and ${unread === 1 ? 'was' : 'were'} left out`);
          else if (dropped.length) toast(`Left out ${dropped.join(', ').toLowerCase()}: already weighed`);
          else if (merged.length) toast(`Used the label for ${merged.join(', ').toLowerCase()}`);
        }, files.length > 1 ? `Looking at ${files.length} photos…` : 'Looking at your photo…');
      };

      const retryPhoto = (file, caption) => {
        handle(async () => {
          const all = store.all('foods');
          const r = await api.analysePhoto(file, caption, all);
          if (closed) return;
          if ((r.kind === 'scale' || r.kind === 'plate') && Array.isArray(r.items) && r.items.length) {
            const plate = r.kind === 'plate';
            openConfirm({ day: target, heard: caption, drafts: r.items.map((it) => draftFromItem(plate ? { ...it, plate: true } : it, all)), inputKind: plate ? 'plate_photo' : 'scale_photo', onSaved: afterSaved });
            return;
          }
          if (r.kind === 'label' && r.label && r.label.food) {
            openLabelSheet({ food: r.label.food, perContainer: r.label.servings_per_container, twinId: r.label.food_id, day: target, onDone: afterSaved });
            return;
          }
          // The photo still does not settle it: his words alone are enough to log it.
          const p = await api.parseMeal(caption, all);
          if (closed) return;
          const drafts = (p.items || []).map((it) => draftFromItem(it, all));
          if (!drafts.length) { note('I still could not work that out. Type what you ate, like "chicken bowl from El Pollo Loco".', true); return; }
          openConfirm({ day: target, heard: caption, drafts, inputKind: 'text', onSaved: afterSaved });
        }, 'Looking again with what you said…');
      };

      // voice: record the whole description (a pause or a stumble never cuts it off), transcribe it on the server,
      // show the words in the box, then check the meal like typed text. Tap the mic again to stop.
      const fallbackDictation = (msg) => {
        input.focus();
        note(msg || DICTATE_HINT);
      };
      const recState = { rec: null, stream: null, chunks: [], timer: null, started: 0, tick: null, cancelled: false };
      const micLabel = (listening) => {
        $('fdMic').classList.toggle('listening', listening);
        $('fdMic').setAttribute('aria-label', listening ? 'Stop recording' : 'Dictate');
      };
      const stopTracks = () => {
        if (recState.stream) recState.stream.getTracks().forEach((t) => t.stop());
        recState.stream = null;
        clearTimeout(recState.timer); clearInterval(recState.tick);
        recState.timer = null; recState.tick = null;
      };
      const pickType = () => {
        if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
        return ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
      };
      const finishRecording = async (blob) => {
        if (closed) return;
        if (!blob || blob.size < 800 || Date.now() - recState.started < 600) {
          note('That was too short. Tap the mic and say the whole meal.');
          return;
        }
        let words = '';
        await handle(async () => {
          try {
            words = await api.transcribe(blob);
          } catch (e) {
            if (e && e.kind === 'offline') throw e;
            words = '';
            fallbackDictation('Voice did not go through this time. Tap the mic again, or use the mic on your keyboard.');
            return;
          }
          if (closed) return;
          if (!words) { note('I did not catch any words. Tap the mic and try again, or type it.'); return; }
          input.value = words;
          input.dispatchEvent(new Event('input'));
          voiceText = words;
        }, 'Writing down what you said…');
        if (!closed && voiceText && input.value.trim() === voiceText) submit();
      };
      const stopVoice = () => {
        const r = recState.rec;
        if (r && r.state !== 'inactive') r.stop(); // onstop does the rest
        else { recState.rec = null; stopTracks(); micLabel(false); }
      };
      const startVoice = async () => {
        if (recState.rec) return stopVoice();
        if (working) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) return fallbackDictation();
        note('');
        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        } catch (e) {
          return fallbackDictation(e && e.name === 'NotAllowedError'
            ? 'Physiq is not allowed to use the microphone. Allow it in Settings, or use the mic on your keyboard.'
            : DICTATE_HINT);
        }
        if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
        const type = pickType();
        let rec;
        try {
          rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 64000 } : undefined);
        } catch {
          stream.getTracks().forEach((t) => t.stop());
          return fallbackDictation();
        }
        Object.assign(recState, { rec, stream, chunks: [], started: Date.now(), cancelled: false });
        rec.ondataavailable = (e) => { if (e.data && e.data.size) recState.chunks.push(e.data); };
        rec.onerror = () => { recState.cancelled = true; };
        rec.onstop = () => {
          const parts = recState.chunks;
          const cancelled = recState.cancelled;
          recState.rec = null; recState.chunks = [];
          stopTracks(); micLabel(false);
          if (cancelled || closed) { if (!closed) note('The recording stopped unexpectedly. Tap the mic to try again.', true); return; }
          finishRecording(new Blob(parts, { type: rec.mimeType || type || 'audio/mp4' }));
        };
        rec.start(1000);
        micLabel(true);
        const show = () => { const s = Math.floor((Date.now() - recState.started) / 1000); note(`Listening… ${s}s · tap the mic when you are done`); };
        show();
        recState.tick = setInterval(show, 1000);
        recState.timer = setTimeout(stopVoice, 120000); // never record forever
      };
      cleanupVoice = () => { if (recState.rec) { recState.cancelled = true; try { recState.rec.stop(); } catch {} } stopTracks(); };

      input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 96)}px`; updateGo(); voiceText = voiceText === input.value.trim() ? voiceText : null; });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
      $('fdGo').onclick = submit;
      $('fdMic').onclick = startVoice;
      $('fdCam').onclick = () => $('fdFile').click();
      $('fdFile').addEventListener('change', () => { const fs = Array.from($('fdFile').files || []); $('fdFile').value = ''; onPhotos(fs); });
      body.addEventListener('click', (e) => {
        const chip = e.target.closest('.fd-chip');
        if (!chip || working) return;
        const row = store.all('foods').find((f) => f.id === chip.dataset.food);
        if (!row) return;
        // A saved food is already checked: the amount sheet logs it in one tap.
        openItemEditor({
          title: 'How much?', draft: draftFromSavedFood(row, defaultAmount(row)), saveLabel: 'Log it', canSwap: false,
          onSave: async (d) => {
            const { totals } = saveMeal({ day: target, drafts: [d], inputKind: 'tap', heard: null });
            afterSaved();
            await afterSave(target, totals);
          },
        });
      });
    },
  });
}
