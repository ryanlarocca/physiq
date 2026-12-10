// Gym: today's session, the exercise list, cardio. The only place a set or cardio entry is logged.
import { store } from '../store.js';
import { today, fmtDay } from '../lib/dates.js';
import { gymWeek } from '../lib/week.js';
import {
  RESET_DAY, fmtSet, fmtNum, isBodyweight, sinceReset, sessionExercises, orderExercises, lastTime, lastSet, setsOf,
  sessionsByDay, bestSinceReset, findDuplicate, cleanName, validateSet, validateCardio, fmtCardio, parseNum,
  variantsFor, gripOf, gripLabel, fmtSetGrip, bestByGrip, SPLITS, splitOf, splitFromName, pickSplit,
} from '../lib/gym.js';
import { esc, sheet, toast, busy, confirmSheet } from '../ui.js';
import * as settings from './settings.js';

const RELEVANT = ['settings', 'gym_exercises', 'gym_sets', 'gym_cardio', 'gym_days'];
const GEAR = '<svg viewBox="0 0 24 24"><path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.4"/><circle cx="8" cy="16" r="2.4"/></svg>';

let root = null;
let renderedDay = null;
// Push / Pull / Legs tab he tapped today (null = the app picks; see pickSplit).
let pickedTab = null;
let pickedDay = null;

export function mount(el) {
  root = el;
  root.addEventListener('click', onClick);
  setInterval(() => { if (root && !root.hidden && renderedDay !== today()) render(); }, 30000);
  render();
}

export function show() {
  render();
}

export function refresh(changed) {
  if (RELEVANT.some((t) => changed.has(t))) render();
}

const exercises = () => store.all('gym_exercises');
const sets = () => store.all('gym_sets');
const cardio = () => store.all('gym_cardio');
const exById = (id) => exercises().find((e) => e.id === id);
const nowIso = () => new Date().toISOString();

// ---------- rendering ----------
function chip(s) {
  return `<button class="set" data-act="editset" data-id="${esc(s.id)}">${esc(fmtSetGrip(s))}</button>`;
}

function lastLine(exerciseId, day) {
  const lt = lastTime(sets(), exerciseId, day);
  return lt ? `Last time: ${esc(fmtSetGrip(lt.best))}` : 'First time since the reset';
}

function sessionCard(day) {
  const list = sessionExercises(sets(), exercises(), day);
  const todays = cardio().filter((c) => c.date === day && c.date >= RESET_DAY);
  if (!list.length && !todays.length) {
    return `<div class="card"><div class="lbl">Today’s session</div>
      <p class="empty">Nothing logged yet today. Tap an exercise below to log your first set.</p></div>`;
  }
  const lifts = list.map(({ exercise, sets: ss }) => `<div class="ex">
      <button class="n" data-act="log" data-ex="${esc(exercise.id)}">${esc(exercise.name)}</button>
      <div class="sets">${ss.map(chip).join('')}<button class="set add" data-act="log" data-ex="${esc(exercise.id)}">+ Add set</button></div>
      <div class="last">${lastLine(exercise.id, day)}</div>
    </div>`).join('');
  const cards = todays.length ? `<div class="ex"><div class="n">Cardio</div>
      ${todays.map((c) => `<button class="cardio-line" data-act="editcardio" data-id="${esc(c.id)}">${esc(fmtCardio(c))}<span class="chev">›</span></button>`).join('')}
    </div>` : '';
  return `<div class="card"><div class="lbl">Today’s session</div>${lifts}${cards}</div>`;
}

function currentTab(day) {
  if (pickedTab && pickedDay === day) return pickedTab;
  return pickSplit({ exercises: exercises(), sets: sets(), day });
}

function chooseTab(key) {
  pickedTab = key;
  pickedDay = today();
}

function splitTabs(tab) {
  const tabs = [...SPLITS, ...(exercises().some((e) => !splitOf(e)) ? [{ key: 'other', label: 'Other' }] : [])];
  return `<div class="seg split-tabs" role="tablist" aria-label="Push, pull or legs">${tabs.map((t) => `<button type="button" role="tab" data-act="split" data-split="${t.key}" class="${t.key === tab ? 'on' : ''}" aria-selected="${t.key === tab}">${t.label}</button>`).join('')}</div>`;
}

function exerciseRows(tab) {
  const all = sets();
  return orderExercises(exercises(), all).filter((e) => (splitOf(e) || 'other') === tab).map((e) => {
    const last = lastSet(all, e.id);
    const sub = last ? `Last: ${esc(fmtSetGrip(last))} · ${esc(fmtDay(last.date, 'short'))}` : 'No sets yet';
    return `<button class="ex row exrow" data-act="log" data-ex="${esc(e.id)}">
      <div><div class="n">${esc(e.name)}</div><div class="last">${sub}</div></div><div class="chev">›</div></button>`;
  }).join('');
}

function render() {
  if (!root) return;
  const day = today();
  renderedDay = day;
  const goal = Number(store.one('settings').gym_goal) || 3;
  const wk = gymWeek({ sets: sets(), cardio: cardio(), gymDays: store.all('gym_days'), day });
  const tab = currentTab(day);
  const rows = exerciseRows(tab);
  const tabName = (SPLITS.find((t) => t.key === tab) || { label: 'Other' }).label;
  root.innerHTML = `
    <div class="view-head">
      <div><div class="eyebrow">${wk.count} of ${goal} this week</div><h1>Gym</h1></div>
      <button class="gear" data-act="settings" aria-label="Settings">${GEAR}</button>
    </div>
    ${sessionCard(day)}
    ${exercises().length
    ? `<div class="card exlist">${splitTabs(tab)}${rows || `<p class="empty">No ${esc(tabName)} exercises yet.</p>`}</div>`
    : '<div class="card"><p class="empty">No exercises yet. Add your first one to start logging.</p></div>'}
    <div class="gym-actions">
      <button class="btn" data-act="addex">+ Add exercise</button>
      <button class="btn ghost" data-act="addcardio">+ Cardio</button>
    </div>`;
}

// ---------- events ----------
function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act, ex, id } = b.dataset;
  if (act === 'settings') return settings.open();
  if (act === 'split') { chooseTab(b.dataset.split); return render(); }
  if (act === 'log') return openExerciseSheet(ex);
  if (act === 'editset') return openSetSheet({ set: sets().find((s) => s.id === id) });
  if (act === 'addex') return openAddExercise();
  if (act === 'addcardio') return openCardioSheet({});
  if (act === 'editcardio') return openCardioSheet({ row: cardio().find((c) => c.id === id) });
}

// ---------- shared form pieces ----------
const field = (id, label, attrs = '') => `<div class="field-row"><label for="${id}">${label}</label><input id="${id}" class="field" ${attrs}></div>`;

function dateField(id, value) {
  return field(id, 'Date', `type="date" value="${esc(value)}" min="${RESET_DAY}" max="${today()}"`);
}

function validDay(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= RESET_DAY && v <= today();
}

// Variation buttons (pull-up grip, curl style). One can be on; tapping the one that's on turns it off.
function gripRow(id, current, kind) {
  return `<div class="grip-box"><div class="grip-lbl">${esc(kind.name)}</div>
    <div class="seg grip-seg" id="${id}" role="group" aria-label="${esc(kind.name)}">${kind.options.map((g) => `<button type="button" data-grip="${g.key}" class="${g.key === current ? 'on' : ''}" aria-pressed="${g.key === current}">${esc(g.label)}</button>`).join('')}</div></div>`;
}

/** Wire a gripRow: calls onPick(key | null) and repaints the buttons. */
function wireGrip(box, getCurrent, onPick) {
  if (!box) return;
  const paint = () => box.querySelectorAll('[data-grip]').forEach((b) => {
    const on = b.dataset.grip === getCurrent();
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  box.querySelectorAll('[data-grip]').forEach((b) => {
    b.onclick = () => { onPick(b.dataset.grip === getCurrent() ? null : b.dataset.grip); paint(); };
  });
}

// Push / Pull / Legs picker for Add exercise and Rename. `auto` = what the name says (null = it doesn't).
function splitRow(id, current) {
  return `<div class="grip-box"><div class="grip-lbl">Day</div>
    <div class="seg grip-seg" id="${id}" role="group" aria-label="Push, pull or legs">${SPLITS.map((g) => `<button type="button" data-split="${g.key}" class="${g.key === current ? 'on' : ''}" aria-pressed="${g.key === current}">${g.label}</button>`).join('')}</div></div>`;
}

function wireSplit(box, getCurrent, onPick) {
  const paint = () => box.querySelectorAll('[data-split]').forEach((b) => {
    const on = b.dataset.split === getCurrent();
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
  box.querySelectorAll('[data-split]').forEach((b) => { b.onclick = () => { onPick(b.dataset.split); paint(); }; });
  return paint;
}

/** What shows after a set in the lists: its grip, then its note. */
const setExtra = (s) => [gripLabel(s.grip), s.notes].filter(Boolean).join(' · ');

// ---------- exercise sheet: stays open while he works through his sets ----------
// The next set is filled in from the one he just did, so most sets are one tap on "Log set". Weight and
// reps are the iPhone's own spin wheels (native <select>), with −/+ buttons for the usual one-step change.
const W_STEP = 5;
const LOG_GUARD_MS = 600;
// A second set on the same exercise this soon after the last one is almost always a double tap (his
// data had two, 1.7 s apart): ask before saving it. (Ryan 2026-12-10)
const DOUBLE_TAP_MS = 5000;

function weightOptions(current) {
  const top = Math.max(600, Math.ceil(((Number(current) || 0) + 100) / W_STEP) * W_STEP);
  const vals = [];
  for (let w = W_STEP; w <= top; w += W_STEP) vals.push(w);
  if (current > 0 && !vals.includes(current)) vals.push(current);
  return vals.sort((a, b) => a - b);
}

function repOptions(current) {
  const vals = [];
  for (let r = 1; r <= 50; r += 1) vals.push(r);
  if (current > 0 && !vals.includes(current)) vals.push(current);
  return vals.sort((a, b) => a - b);
}

/** Fill a wheel with its options and select `value` (null = nothing picked yet). */
function setWheel(sel, value, options, unit) {
  const has = value != null && value > 0;
  sel.innerHTML = (has ? '' : '<option value="">–</option>')
    + options(has ? value : 0).map((v) => `<option value="${v}">${esc(fmtNum(v))}${unit}</option>`).join('');
  sel.value = has ? String(value) : '';
}

function openExerciseSheet(exerciseId) {
  const exercise = exById(exerciseId);
  if (!exercise) return;
  let unsub = null;
  sheet({
    title: exercise.name,
    onClose: () => unsub && unsub(),
    render(body, close) {
      const day0 = today();
      const todays0 = setsOf(sets(), exerciseId).filter((s) => s.date === day0);
      const prefill = todays0[todays0.length - 1] || lastSet(sets(), exerciseId);
      let bw = prefill ? isBodyweight(prefill) : false;
      let weight = prefill && !bw ? Number(prefill.weight_lbs) : null;
      let reps = prefill ? Number(prefill.reps) : null;
      const kind = variantsFor(exercise);
      const grips = !!kind;
      let grip = grips && prefill && kind.options.some((o) => o.key === prefill.grip) ? prefill.grip : null;
      body.innerHTML = `
        <div class="last" id="gLast"></div>
        <div id="gToday" class="aset-list"></div>
        <div class="bw-row"><span>Bodyweight</span>
          <button class="switch" id="gBw" role="switch" aria-checked="${bw}" aria-label="Bodyweight"><i></i></button></div>
        <div class="wheel-row" id="gWRow" ${bw ? 'hidden' : ''}>
          <button class="step" data-step="-${W_STEP}" aria-label="${W_STEP} pounds less">−${W_STEP}</button>
          <select id="gW" class="wheel" aria-label="Weight in pounds"></select>
          <button class="step" data-step="${W_STEP}" aria-label="${W_STEP} pounds more">+${W_STEP}</button>
        </div>
        <div class="wtype" id="gWType" ${bw ? 'hidden' : ''}>
          <input id="gWT" type="text" inputmode="decimal" autocomplete="off" placeholder="Type lb" aria-label="Type an exact weight in pounds">
        </div>
        <div class="wheel-row">
          <button class="step" data-rstep="-1" aria-label="One rep less">−1</button>
          <select id="gR" class="wheel" aria-label="Reps"></select>
          <button class="step" data-rstep="1" aria-label="One rep more">+1</button>
        </div>
        ${grips ? gripRow('gGrip', grip, kind) : ''}
        <button class="link more-link" id="gMore">Different day or a note</button>
        <div id="gMoreBox" hidden>
          ${dateField('gD', day0)}
          ${field('gN', 'Note (optional)', 'type="text" autocomplete="off" maxlength="200"')}
        </div>
        <p class="hint err" id="gHint"></p>
        <button class="btn wide" id="gSave">Log set</button>
        <button class="btn ghost wide" id="gDone">Done</button>
        <div id="gInfo"></div>
        <div class="ex-tools"><button class="link" id="gRename">Rename or move</button><button class="link danger-link" id="gDelete">Delete exercise</button></div>`;
      const $ = (sel) => body.querySelector(sel);
      const wSel = $('#gW');
      const rSel = $('#gR');
      const hint = $('#gHint');
      const btn = $('#gSave');
      const dayIn = $('#gD');
      const paintW = () => setWheel(wSel, weight, weightOptions, ' lb');
      const paintR = () => setWheel(rSel, reps, repOptions, ' reps');
      paintW(); paintR();
      // 12-7: odd weights (57.2) the 5 lb wheel cannot reach. Typing sets the weight; the wheel then carries it.
      const wType = $('#gWT');
      wType.addEventListener('input', () => {
        const typed = parseNum(wType.value);
        if (typed > 0) { weight = typed; paintW(); hint.textContent = ''; }
      });
      wSel.onchange = () => { weight = wSel.value === '' ? null : Number(wSel.value); wType.value = ''; paintW(); hint.textContent = ''; };
      rSel.onchange = () => { reps = rSel.value === '' ? null : Number(rSel.value); paintR(); hint.textContent = ''; };
      body.querySelectorAll('[data-step]').forEach((b) => {
        b.onclick = () => { weight = Math.max(W_STEP, (weight || 0) + Number(b.dataset.step)); wType.value = ''; paintW(); hint.textContent = ''; };
      });
      body.querySelectorAll('[data-rstep]').forEach((b) => {
        b.onclick = () => { reps = Math.max(1, (reps || 0) + Number(b.dataset.rstep)); paintR(); hint.textContent = ''; };
      });
      const bwBtn = $('#gBw');
      bwBtn.onclick = () => {
        bw = !bw;
        bwBtn.setAttribute('aria-checked', String(bw));
        $('#gWRow').hidden = bw;
        $('#gWType').hidden = bw;
      };
      $('#gMore').onclick = () => { $('#gMoreBox').hidden = false; $('#gMore').hidden = true; };
      wireGrip($('#gGrip'), () => grip, (k) => { grip = k; });

      let fresh = null;
      const paintSets = () => {
        const day = validDay(dayIn.value) ? dayIn.value : today();
        const list = setsOf(sets(), exerciseId).filter((s) => s.date === day);
        const head = day === today() ? 'Today' : fmtDay(day, 'short');
        $('#gToday').innerHTML = list.length
          ? `<h3>${esc(head)}</h3>${list.map((s, i) => `<button class="aset${s.id === fresh ? ' fresh' : ''}" data-act="editset" data-id="${esc(s.id)}"><span class="i">${i + 1}</span><b>${esc(fmtSet(s))}</b>${setExtra(s) ? `<span class="note">${esc(setExtra(s))}</span>` : ''}<span class="chev">›</span></button>`).join('')}`
          : '';
        btn.textContent = `Log set ${list.length + 1}`;
        $('#gLast').innerHTML = lastLine(exerciseId, day);
      };
      const info = $('#gInfo');
      const paint = () => { paintSets(); info.innerHTML = exerciseInfo(exerciseId, kind); };
      paint();
      dayIn.addEventListener('change', paintSets);
      unsub = store.on('change', (changed) => { if (changed.has('gym_sets')) paint(); });
      body.addEventListener('click', (e) => {
        const c = e.target.closest('[data-act="editset"]');
        if (c) openSetSheet({ set: sets().find((s) => s.id === c.dataset.id) });
      });

      let lastTap = 0;
      let asking = false;
      btn.onclick = async () => {
        const t = Date.now();
        if (t - lastTap < LOG_GUARD_MS || asking) return;
        const v = validateSet({ weight: weight == null ? '' : weight, reps: reps == null ? '' : reps, bodyweight: bw });
        const day = dayIn.value;
        if (v.error) { hint.textContent = v.error.replace('Enter the reps, like 10', 'Pick the reps').replace(/^Enter the weight.*/, 'Pick the weight (or switch on Bodyweight)'); return; }
        if (!validDay(day)) { hint.textContent = 'Pick a day from Dec 1 up to today'; return; }
        lastTap = t;
        const prev = setsOf(sets(), exerciseId).filter((s) => s.created_at && s.date === day).sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).pop();
        const ago = prev ? Date.now() - Date.parse(prev.created_at) : Infinity;
        if (ago >= 0 && ago < DOUBLE_TAP_MS) {
          asking = true;
          const secs = Math.max(1, Math.round(ago / 1000));
          const again = await confirmSheet(`You logged ${fmtSetGrip(prev)} ${secs} ${secs === 1 ? 'second' : 'seconds'} ago. Log another set?`, 'Log it');
          asking = false;
          lastTap = Date.now();
          if (!again) return;
        }
        hint.textContent = '';
        const row = store.put('gym_sets', {
          exercise_id: exerciseId, date: day, weight_lbs: v.weight, reps: v.reps, grip: grips ? grip : null,
          notes: cleanName($('#gN').value) || null, is_pr: false, created_at: nowIso(),
        });
        $('#gN').value = '';
        wType.value = '';
        wType.blur();
        fresh = row.id;
        paint();
      };
      $('#gDone').onclick = () => close();
      $('#gRename').onclick = () => { close(); openRename(exerciseId); };
      $('#gDelete').onclick = () => deleteExercise(exerciseId, close);
    },
  });
}

function exerciseInfo(exerciseId, kind = null) {
  const all = sets();
  const lines = [];
  const byGrip = kind ? bestByGrip(all, exerciseId) : [];
  if (byGrip.some((g) => g.grip)) {
    // One line per grip / style (a biceps-grip 7 and an open-grip 7 are different lifts).
    for (const { grip, best } of byGrip) {
      const name = grip ? gripLabel(grip) : kind.none;
      const both = best.weighted && best.bodyweight;
      if (best.weighted) lines.push([both ? `${name}, weighted` : name, fmtSet(best.weighted)]);
      if (best.bodyweight) lines.push([both ? `${name}, bodyweight` : name, fmtSet(best.bodyweight)]);
    }
  } else {
    const best = bestSinceReset(all, exerciseId);
    if (best.weighted) lines.push(['Weighted', fmtSet(best.weighted)]);
    if (best.bodyweight) lines.push(['Bodyweight', fmtSet(best.bodyweight)]);
  }
  const labelled = lines.length > 1 || byGrip.some((g) => g.grip);
  const bestHtml = lines.length
    ? `<div class="set-section"><h3>Best since Dec 1</h3>${lines.map(([k, v]) => `<div class="set-line">${labelled ? `<span>${esc(k)}</span>` : ''}<b>${esc(v)}</b></div>`).join('')}</div>`
    : '<div class="set-section"><h3>Best since Dec 1</h3><p class="hint">No sets yet.</p></div>';
  const days = sessionsByDay(all, exerciseId).slice(0, 8);
  const hist = days.length
    ? `<div class="set-section"><h3>Recent days</h3>${days.map((d) => `<div class="hist-day"><div class="muted">${esc(fmtDay(d.day, 'short'))}</div><div class="sets">${d.sets.map(chip).join('')}</div></div>`).join('')}</div>`
    : '';
  return bestHtml + hist;
}

// ---------- edit / delete a set ----------
function openSetSheet({ set }) {
  if (!set) return;
  const exercise = exById(set.exercise_id);
  const bwStart = isBodyweight(set);
  const kind = variantsFor(exercise);
  const grips = !!kind;
  let grip = gripOf(set.grip) ? set.grip : null;
  sheet({
    title: exercise ? exercise.name : 'Set',
    render(body, close) {
      body.innerHTML = `
        <div class="bw-row"><span>Bodyweight</span>
          <button class="switch" id="eBw" role="switch" aria-checked="${bwStart}" aria-label="Bodyweight"><i></i></button></div>
        <div class="field-pair">
          <div class="field-row" id="eWRow" ${bwStart ? 'hidden' : ''}><label for="eW">Weight (lb)</label>
            <input id="eW" class="field" type="text" inputmode="decimal" autocomplete="off" value="${bwStart ? '' : esc(fmtNum(set.weight_lbs))}"></div>
          <div class="field-row"><label for="eR">Reps</label>
            <input id="eR" class="field" type="text" inputmode="decimal" autocomplete="off" value="${esc(fmtNum(set.reps))}"></div>
        </div>
        ${grips ? gripRow('eGrip', grip, kind) : ''}
        ${dateField('eD', set.date)}
        ${field('eN', 'Note (optional)', `type="text" autocomplete="off" maxlength="200" value="${esc(set.notes || '')}"`)}
        <p class="hint err" id="eHint"></p>
        <div class="btns"><button class="btn danger" id="eDel">Delete</button><button class="btn" id="eSave">Save</button></div>`;
      const bw = body.querySelector('#eBw');
      const hint = body.querySelector('#eHint');
      wireGrip(body.querySelector('#eGrip'), () => grip, (k) => { grip = k; });
      bw.onclick = () => {
        const on = bw.getAttribute('aria-checked') !== 'true';
        bw.setAttribute('aria-checked', String(on));
        body.querySelector('#eWRow').hidden = on;
      };
      let done = false;
      const btn = body.querySelector('#eSave');
      btn.onclick = () => {
        if (done) return;
        const v = validateSet({ weight: body.querySelector('#eW').value, reps: body.querySelector('#eR').value, bodyweight: bw.getAttribute('aria-checked') === 'true' });
        const day = body.querySelector('#eD').value;
        if (v.error) { hint.textContent = v.error; return; }
        if (!validDay(day)) { hint.textContent = 'Pick a day from Dec 1 up to today'; return; }
        done = true;
        busy(btn, Promise.resolve().then(() => {
          store.put('gym_sets', { ...set, date: day, weight_lbs: v.weight, reps: v.reps, grip: grips ? grip : (set.grip ?? null), notes: cleanName(body.querySelector('#eN').value) || null, is_pr: false });
          close();
          toast('Set updated');
        }));
      };
      body.querySelector('#eDel').onclick = () => {
        if (done) return;
        done = true;
        store.remove('gym_sets', set.id);
        close();
        toast('Set deleted', { undo: () => store.put('gym_sets', set) });
      };
    },
  });
}

// ---------- add / rename / delete an exercise ----------
function nameProblem(name, exceptId) {
  if (!cleanName(name)) return 'Give the exercise a name';
  const dup = findDuplicate(exercises(), name, exceptId);
  return dup ? `You already have “${dup.name}”` : '';
}

function openAddExercise() {
  sheet({
    title: 'Add exercise',
    render(body, close) {
      body.innerHTML = `${field('aName', 'Name', 'type="text" autocomplete="off" autocapitalize="words" maxlength="60" placeholder="Incline DB Press"')}
        ${splitRow('aSplit', null)}
        <p class="hint err" id="aHint"></p>
        <button class="btn wide" id="aSave">Add exercise</button>`;
      const input = body.querySelector('#aName');
      const hint = body.querySelector('#aHint');
      // The name picks the group as he types; a tap overrides it.
      let picked = null;
      const group = () => picked || splitFromName(input.value);
      const paintSplit = wireSplit(body.querySelector('#aSplit'), group, (k) => { picked = k; hint.textContent = ''; });
      input.addEventListener('input', paintSplit);
      let done = false;
      const btn = body.querySelector('#aSave');
      const save = () => {
        if (done) return;
        const problem = nameProblem(input.value);
        if (problem) { hint.textContent = problem; return; }
        const g = group();
        if (!g) { hint.textContent = 'Pick Push, Pull or Legs'; return; }
        done = true;
        busy(btn, Promise.resolve().then(() => {
          const split = g === splitFromName(input.value) ? null : g;
          chooseTab(g); // before the put: the put redraws the list
          const row = store.put('gym_exercises', { name: cleanName(input.value), category: 'strength', split, created_at: nowIso() });
          close();
          setTimeout(() => openExerciseSheet(row.id), 240);
        }));
      };
      btn.onclick = save;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
      setTimeout(() => input.focus(), 260);
    },
  });
}

function openRename(exerciseId) {
  const exercise = exById(exerciseId);
  if (!exercise) return;
  sheet({
    title: 'Edit exercise',
    render(body, close) {
      body.innerHTML = `${field('rName', 'Name', `type="text" autocomplete="off" autocapitalize="words" maxlength="60" value="${esc(exercise.name)}"`)}
        ${splitRow('rSplit', splitOf(exercise))}
        <p class="hint err" id="rHint"></p>
        <button class="btn wide" id="rSave">Save</button>`;
      const input = body.querySelector('#rName');
      const hint = body.querySelector('#rHint');
      let picked = splitOf(exercise);
      wireSplit(body.querySelector('#rSplit'), () => picked, (k) => { picked = k; hint.textContent = ''; });
      let done = false;
      const btn = body.querySelector('#rSave');
      const save = () => {
        if (done) return;
        const problem = nameProblem(input.value, exerciseId);
        if (problem) { hint.textContent = problem; return; }
        const g = picked || splitFromName(input.value);
        if (!g) { hint.textContent = 'Pick Push, Pull or Legs'; return; }
        done = true;
        busy(btn, Promise.resolve().then(() => {
          chooseTab(g); // before the put: the put redraws the list
          store.put('gym_exercises', { ...exercise, name: cleanName(input.value), split: g === splitFromName(input.value) ? null : g });
          close();
          toast('Renamed');
        }));
      };
      btn.onclick = save;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
      setTimeout(() => input.select(), 260);
    },
  });
}

async function deleteExercise(exerciseId, closeParent) {
  const exercise = exById(exerciseId);
  if (!exercise) return;
  const mine = sets().filter((s) => s.exercise_id === exerciseId);
  const text = mine.length
    ? `Delete “${exercise.name}” and its ${mine.length} logged ${mine.length === 1 ? 'set' : 'sets'}? This can’t be undone.`
    : `Delete “${exercise.name}”?`;
  if (!(await confirmSheet(text, 'Delete'))) return;
  for (const s of mine) store.remove('gym_sets', s.id);
  store.remove('gym_exercises', exerciseId);
  closeParent();
  toast('Exercise deleted');
}

// ---------- cardio ----------
function openCardioSheet({ row }) {
  const lastRow = [...sinceReset(cardio())].sort((a, b) => (`${a.date}|${a.created_at || ''}` < `${b.date}|${b.created_at || ''}` ? -1 : 1)).pop();
  const val = (v) => (v == null ? '' : esc(fmtNum(v)));
  sheet({
    title: row ? 'Edit cardio' : 'Add cardio',
    render(body, close) {
      body.innerHTML = `
        ${field('cName', 'Name', `type="text" autocomplete="off" autocapitalize="words" maxlength="60" placeholder="Treadmill" value="${esc(row ? row.exercise_name : lastRow ? lastRow.exercise_name : '')}"`)}
        <div class="field-pair">
          ${field('cMin', 'Minutes', `type="text" inputmode="decimal" autocomplete="off" placeholder="20" value="${row ? val(row.duration_minutes) : ''}"`)}
          ${field('cSpeed', 'Speed (mph)', `type="text" inputmode="decimal" autocomplete="off" placeholder="optional" value="${row ? val(row.speed_mph) : ''}"`)}
        </div>
        <div class="field-pair">
          ${field('cInc', 'Incline (%)', `type="text" inputmode="decimal" autocomplete="off" placeholder="optional" value="${row ? val(row.incline_pct) : ''}"`)}
          ${dateField('cDate', row ? row.date : today())}
        </div>
        ${field('cNote', 'Note (optional)', `type="text" autocomplete="off" maxlength="200" value="${esc(row ? row.notes || '' : '')}"`)}
        <p class="hint err" id="cHint"></p>
        ${row ? '<div class="btns"><button class="btn danger" id="cDel">Delete</button><button class="btn" id="cSave">Save</button></div>'
    : '<button class="btn wide" id="cSave">Save cardio</button>'}`;
      const hint = body.querySelector('#cHint');
      let done = false;
      const btn = body.querySelector('#cSave');
      btn.onclick = () => {
        if (done) return;
        const v = validateCardio({
          name: body.querySelector('#cName').value, minutes: body.querySelector('#cMin').value,
          speed: body.querySelector('#cSpeed').value, incline: body.querySelector('#cInc').value,
        });
        const day = body.querySelector('#cDate').value;
        if (v.error) { hint.textContent = v.error; return; }
        if (!validDay(day)) { hint.textContent = 'Pick a day from Dec 1 up to today'; return; }
        done = true;
        busy(btn, Promise.resolve().then(() => {
          store.put('gym_cardio', {
            ...(row || { created_at: nowIso() }), date: day, exercise_name: v.name, duration_minutes: v.minutes,
            speed_mph: v.speed, incline_pct: v.incline, notes: cleanName(body.querySelector('#cNote').value) || null,
          });
          close();
          toast(row ? 'Cardio updated' : `Logged ${fmtCardio({ exercise_name: v.name, duration_minutes: v.minutes })}`);
        }));
      };
      const del = body.querySelector('#cDel');
      if (del) {
        del.onclick = () => {
          if (done) return;
          done = true;
          store.remove('gym_cardio', row.id);
          close();
          toast('Cardio deleted', { undo: () => store.put('gym_cardio', row) });
        };
      }
      setTimeout(() => body.querySelector(row ? '#cMin' : '#cName').focus(), 260);
    },
  });
}
