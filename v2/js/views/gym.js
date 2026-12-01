// Gym: today's session, the exercise list, cardio. The only place a set or cardio entry is logged.
import { store } from '../store.js';
import { today, fmtDay } from '../lib/dates.js';
import { gymWeek } from '../lib/week.js';
import {
  RESET_DAY, fmtSet, fmtNum, isBodyweight, sinceReset, sessionExercises, orderExercises, lastTime, lastSet, setsOf,
  sessionsByDay, bestSinceReset, findDuplicate, cleanName, validateSet, validateCardio, fmtCardio,
} from '../lib/gym.js';
import { esc, sheet, toast, busy, confirmSheet } from '../ui.js';
import * as settings from './settings.js';

const RELEVANT = ['settings', 'gym_exercises', 'gym_sets', 'gym_cardio', 'gym_days'];
const GEAR = '<svg viewBox="0 0 24 24"><path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.4"/><circle cx="8" cy="16" r="2.4"/></svg>';
const SAME_GUARD_MS = 600;

let root = null;
let renderedDay = null;
const lastSame = new Map();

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
  return `<button class="set" data-act="editset" data-id="${esc(s.id)}">${esc(fmtSet(s))}</button>`;
}

function lastLine(exerciseId, day) {
  const lt = lastTime(sets(), exerciseId, day);
  return lt ? `Last time: ${esc(fmtSet(lt.best))}` : 'First time since the reset';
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
      <div class="sets">${ss.map(chip).join('')}<button class="set add" data-act="same" data-ex="${esc(exercise.id)}">+ Same again</button></div>
      <div class="last">${lastLine(exercise.id, day)}</div>
    </div>`).join('');
  const cards = todays.length ? `<div class="ex"><div class="n">Cardio</div>
      ${todays.map((c) => `<button class="cardio-line" data-act="editcardio" data-id="${esc(c.id)}">${esc(fmtCardio(c))}<span class="chev">›</span></button>`).join('')}
    </div>` : '';
  return `<div class="card"><div class="lbl">Today’s session</div>${lifts}${cards}</div>`;
}

function exerciseRows() {
  const all = sets();
  return orderExercises(exercises(), all).map((e) => {
    const last = lastSet(all, e.id);
    const sub = last ? `Last: ${esc(fmtSet(last))} · ${esc(fmtDay(last.date, 'short'))}` : 'No sets yet';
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
  const rows = exerciseRows();
  root.innerHTML = `
    <div class="view-head">
      <div><div class="eyebrow">${wk.count} of ${goal} this week</div><h1>Gym</h1></div>
      <button class="gear" data-act="settings" aria-label="Settings">${GEAR}</button>
    </div>
    ${sessionCard(day)}
    ${rows ? `<div class="card exlist">${rows}</div>`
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
  if (act === 'log') return openExerciseSheet(ex);
  if (act === 'same') return sameAgain(ex);
  if (act === 'editset') return openSetSheet({ set: sets().find((s) => s.id === id) });
  if (act === 'addex') return openAddExercise();
  if (act === 'addcardio') return openCardioSheet({});
  if (act === 'editcardio') return openCardioSheet({ row: cardio().find((c) => c.id === id) });
}

function sameAgain(exerciseId) {
  const t = Date.now();
  if (t - (lastSame.get(exerciseId) || 0) < SAME_GUARD_MS) return;
  const day = today();
  const todays = setsOf(sets(), exerciseId).filter((s) => s.date === day);
  const prev = todays[todays.length - 1];
  if (!prev) return;
  lastSame.set(exerciseId, t);
  const row = store.put('gym_sets', {
    exercise_id: exerciseId, date: day, weight_lbs: prev.weight_lbs, reps: prev.reps, notes: null, is_pr: false, created_at: nowIso(),
  });
  toast(`Logged ${fmtSet(row)}`, { undo: () => store.remove('gym_sets', row.id) });
}

// ---------- shared form pieces ----------
const field = (id, label, attrs = '') => `<div class="field-row"><label for="${id}">${label}</label><input id="${id}" class="field" ${attrs}></div>`;

function dateField(id, value) {
  return field(id, 'Date', `type="date" value="${esc(value)}" min="${RESET_DAY}" max="${today()}"`);
}

function validDay(v) {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= RESET_DAY && v <= today();
}

// ---------- exercise sheet: log a set, best, history, rename, delete ----------
function openExerciseSheet(exerciseId) {
  const exercise = exById(exerciseId);
  if (!exercise) return;
  let unsub = null;
  sheet({
    title: exercise.name,
    onClose: () => unsub && unsub(),
    render(body, close) {
      const all = sets();
      const prefill = lastSet(all, exerciseId);
      const bwStart = prefill ? isBodyweight(prefill) : false;
      body.innerHTML = `
        <div class="bw-row"><span>Bodyweight</span>
          <button class="switch" id="gBw" role="switch" aria-checked="${bwStart}" aria-label="Bodyweight"><i></i></button></div>
        <div class="field-pair">
          <div class="field-row" id="gWRow" ${bwStart ? 'hidden' : ''}><label for="gW">Weight (lb)</label>
            <input id="gW" class="field" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${prefill && !bwStart ? esc(fmtNum(prefill.weight_lbs)) : ''}"></div>
          <div class="field-row"><label for="gR">Reps</label>
            <input id="gR" class="field" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${prefill ? esc(fmtNum(prefill.reps)) : ''}"></div>
        </div>
        ${dateField('gD', today())}
        ${field('gN', 'Note (optional)', 'type="text" autocomplete="off" maxlength="200"')}
        <p class="hint err" id="gHint"></p>
        <button class="btn wide" id="gSave">Save set</button>
        <div id="gInfo"></div>
        <div class="ex-tools"><button class="link" id="gRename">Rename</button><button class="link danger-link" id="gDelete">Delete exercise</button></div>`;
      const bw = body.querySelector('#gBw');
      const wRow = body.querySelector('#gWRow');
      const hint = body.querySelector('#gHint');
      bw.onclick = () => {
        const on = bw.getAttribute('aria-checked') !== 'true';
        bw.setAttribute('aria-checked', String(on));
        wRow.hidden = on;
      };
      const info = body.querySelector('#gInfo');
      const paint = () => { info.innerHTML = exerciseInfo(exerciseId); };
      paint();
      unsub = store.on('change', (changed) => { if (changed.has('gym_sets')) paint(); });
      info.addEventListener('click', (e) => {
        const c = e.target.closest('[data-act="editset"]');
        if (c) openSetSheet({ set: sets().find((s) => s.id === c.dataset.id) });
      });
      let saved = false;
      const btn = body.querySelector('#gSave');
      btn.onclick = () => {
        if (saved) return;
        const v = validateSet({ weight: body.querySelector('#gW').value, reps: body.querySelector('#gR').value, bodyweight: bw.getAttribute('aria-checked') === 'true' });
        const day = body.querySelector('#gD').value;
        if (v.error) { hint.textContent = v.error; return; }
        if (!validDay(day)) { hint.textContent = 'Pick a day from Dec 1 up to today'; return; }
        saved = true;
        busy(btn, Promise.resolve().then(() => {
          const row = store.put('gym_sets', {
            exercise_id: exerciseId, date: day, weight_lbs: v.weight, reps: v.reps,
            notes: cleanName(body.querySelector('#gN').value) || null, is_pr: false, created_at: nowIso(),
          });
          close();
          toast(`Logged ${fmtSet(row)}`);
        }));
      };
      body.querySelector('#gRename').onclick = () => { close(); openRename(exerciseId); };
      body.querySelector('#gDelete').onclick = () => deleteExercise(exerciseId, close);
      setTimeout(() => body.querySelector(bwStart ? '#gR' : '#gW').focus(), 260);
    },
  });
}

function exerciseInfo(exerciseId) {
  const all = sets();
  const best = bestSinceReset(all, exerciseId);
  const lines = [];
  if (best.weighted) lines.push(['Weighted', fmtSet(best.weighted)]);
  if (best.bodyweight) lines.push(['Bodyweight', fmtSet(best.bodyweight)]);
  const bestHtml = lines.length
    ? `<div class="set-section"><h3>Best since Dec 1</h3>${lines.map(([k, v]) => `<div class="set-line">${lines.length > 1 ? `<span>${k}</span>` : ''}<b>${esc(v)}</b></div>`).join('')}</div>`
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
        ${dateField('eD', set.date)}
        ${field('eN', 'Note (optional)', `type="text" autocomplete="off" maxlength="200" value="${esc(set.notes || '')}"`)}
        <p class="hint err" id="eHint"></p>
        <div class="btns"><button class="btn danger" id="eDel">Delete</button><button class="btn" id="eSave">Save</button></div>`;
      const bw = body.querySelector('#eBw');
      const hint = body.querySelector('#eHint');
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
          store.put('gym_sets', { ...set, date: day, weight_lbs: v.weight, reps: v.reps, notes: cleanName(body.querySelector('#eN').value) || null, is_pr: false });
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
        <p class="hint err" id="aHint"></p>
        <button class="btn wide" id="aSave">Add exercise</button>`;
      const input = body.querySelector('#aName');
      const hint = body.querySelector('#aHint');
      let done = false;
      const btn = body.querySelector('#aSave');
      const save = () => {
        if (done) return;
        const problem = nameProblem(input.value);
        if (problem) { hint.textContent = problem; return; }
        done = true;
        busy(btn, Promise.resolve().then(() => {
          const row = store.put('gym_exercises', { name: cleanName(input.value), category: 'strength', created_at: nowIso() });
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
    title: 'Rename exercise',
    render(body, close) {
      body.innerHTML = `${field('rName', 'Name', `type="text" autocomplete="off" autocapitalize="words" maxlength="60" value="${esc(exercise.name)}"`)}
        <p class="hint err" id="rHint"></p>
        <button class="btn wide" id="rSave">Save</button>`;
      const input = body.querySelector('#rName');
      const hint = body.querySelector('#rHint');
      let done = false;
      const btn = body.querySelector('#rSave');
      const save = () => {
        if (done) return;
        const problem = nameProblem(input.value, exerciseId);
        if (problem) { hint.textContent = problem; return; }
        done = true;
        busy(btn, Promise.resolve().then(() => {
          store.put('gym_exercises', { ...exercise, name: cleanName(input.value) });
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
