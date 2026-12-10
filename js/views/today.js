// Today: weight, food glance, gym circles, manual fast, smoke-free counter.
import { store } from '../store.js';
import { today, fmtDay, daysBetween, toLocalInput, fromLocalInput } from '../lib/dates.js';
import { gymWeek } from '../lib/week.js';
import { dayTotals } from '../lib/nutrition.js';
import { activeFast, startFast, endFast, elapsedText } from '../lib/fast.js';
import { esc, fmt, sheet, toast, busy } from '../ui.js';
import * as settings from './settings.js';
import { go } from '../main.js';
import * as checkin from './checkin.js';

const RELEVANT = ['weights', 'settings', 'food_log', 'gym_sets', 'gym_cardio', 'gym_days', 'fasts', ...checkin.CHECKIN_TABLES];
const GEAR = '<svg viewBox="0 0 24 24"><path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.4"/><circle cx="8" cy="16" r="2.4"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

let root = null;
let renderedDay = null;
const num = (n) => String(+Number(n).toFixed(1));
const pct = (v, goal) => (goal > 0 ? Math.max(0, Math.min(100, (v / goal) * 100)) : 0);

export function mount(el) {
  root = el;
  root.addEventListener('click', onClick);
  setInterval(tick, 30000);
  render();
}

export function show() {
  render();
}

export function refresh(changed) {
  if (RELEVANT.some((t) => changed.has(t))) render();
}

function tick() {
  if (!root || root.hidden) return;
  if (renderedDay !== today()) return render();
  const f = activeFast();
  const t = root.querySelector('[data-elapsed]');
  if (f && t) t.textContent = elapsedText(f.started_at);
}

function weightCard(s) {
  const rows = store.all('weights');
  let latest = null;
  for (const r of rows) if (!latest || r.date > latest.date) latest = r;
  const target = s.weight_target_low != null && s.weight_target_high != null
    ? `Target ${num(s.weight_target_low)}–${num(s.weight_target_high)}` : 'Set a target in Settings';
  return `<div class="card">
    <div class="lbl">Weight</div>
    <div class="row" style="align-items:flex-end;margin-top:4px">
      <div>
        <div class="big">${latest ? `${fmt.lb(latest.weight)}<small>lb</small>` : '—'}</div>
        <div class="sub">${latest ? esc(target) : 'No weigh-ins yet'}</div>
      </div>
      <button class="btn" data-act="weight">Log weight</button>
    </div>
  </div>`;
}

function foodCard(s, day) {
  const t = dayTotals(store.all('food_log'), day);
  return `<div class="card tap" data-act="food">
    <div class="lbl">Food</div>
    <div class="meter"><div class="row"><b>${fmt.cal(t.kcal)}</b><span>of ${fmt.cal(s.calories)} cal</span></div>
      <div class="bar"><div style="width:${pct(t.kcal, s.calories)}%"></div></div></div>
    <div class="meter"><div class="row"><b>${fmt.g(t.protein)} g</b><span>of ${fmt.g(s.protein)} g protein</span></div>
      <div class="bar"><div style="width:${pct(t.protein, s.protein)}%"></div></div></div>
    <div class="mini"><span>Carbs <b>${fmt.g(t.carbs)}</b> of ${fmt.g(s.carbs)} g</span><span>Fat <b>${fmt.g(t.fat)}</b> of ${fmt.g(s.fat)} g</span></div>
  </div>`;
}

function gymData(s, day) {
  const wk = gymWeek({ sets: store.all('gym_sets'), cardio: store.all('gym_cardio'), gymDays: store.all('gym_days'), day });
  const goal = Number(s.gym_goal) || 3;
  const todayEntry = wk.days.find((d) => d.day === day);
  return { wk, goal, todayEntry };
}

function gymCard(s, day) {
  const { wk, goal, todayEntry } = gymData(s, day);
  const over = Math.max(0, wk.count - goal);
  const dots = Array.from({ length: goal }, (_, i) => {
    const on = i < wk.count;
    return `<button class="dot ${on ? 'on' : ''}" data-act="dot" data-i="${i}" aria-label="Gym day ${i + 1} of ${goal}${on ? ', done' : ''}"><i>${on ? CHECK : ''}</i></button>`;
  }).join('');
  const right = todayEntry
    ? `<button class="btn done" ${todayEntry.source === 'manual' ? 'data-act="unmark"' : 'disabled style="opacity:1"'}>Logged today ✓</button>`
    : `<div class="cnt">${wk.count} of ${goal}<small>${over ? `+${over} ` : ''}this week</small></div>`;
  const caption = todayEntry
    ? `${wk.count} of ${goal}${over ? ` · +${over}` : ''} · <button class="link" data-act="settings" style="min-height:0;padding:0">Change goal</button>`
    : 'Fills in when you log a set, or tap a circle.';
  return `<div class="card gymrow">
    <div class="row" style="align-items:flex-start">
      <div><div class="lbl">Gym this week</div><div class="dots">${dots}</div></div>
      ${right}
    </div>
    <div class="sub" style="margin-top:12px;font-size:14px">${caption}</div>
  </div>`;
}

function fastCard() {
  const f = activeFast();
  if (!f) {
    return `<div class="card"><div class="lbl">Fasting</div>
      <div class="mid">Not fasting</div>
      <button class="link" data-act="startfast">Start fast</button></div>`;
  }
  return `<div class="card"><div class="lbl">Fasting</div>
    <div class="mid" data-elapsed>${elapsedText(f.started_at)}</div>
    <div><button class="link" data-act="endfast">End fast</button><button class="link" data-act="editfast">Edit start</button></div></div>`;
}

function smokeCard(s, day) {
  const start = s.smoke_free_start;
  let main; let sub;
  if (!start) { main = 'Day —'; sub = '<button class="link" data-act="settings" style="min-height:0;padding:0">Set start date</button>'; }
  else if (start > day) { main = 'Not yet'; sub = `starts ${esc(fmtDay(start, 'md'))}`; }
  else { main = `Day ${daysBetween(start, day) + 1}`; sub = `since ${esc(fmtDay(start, 'md'))}`; }
  return `<div class="card"><div class="lbl">Smoke-free</div><div class="mid">${main}</div><div class="sub" style="margin-top:6px;font-size:14px">${sub}</div></div>`;
}

function render() {
  if (!root) return;
  const s = store.one('settings');
  const day = today();
  renderedDay = day;
  root.innerHTML = `
    <div class="view-head">
      <div><div class="eyebrow">${esc(fmtDay(day, 'long'))}</div><h1>Today</h1></div>
      <button class="gear" data-act="settings" aria-label="Settings">${GEAR}</button>
    </div>
    ${weightCard(s)}${checkin.todayCard(day)}${foodCard(s, day)}${gymCard(s, day)}
    <div class="two">${fastCard()}${smokeCard(s, day)}</div>`;
}

function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  if (act.startsWith('ci-') && checkin.handle(b)) return;
  if (act === 'settings') return settings.open();
  if (act === 'food') return go('food');
  if (act === 'weight') return openWeightSheet();
  if (act === 'dot') return tapDot(Number(b.dataset.i));
  if (act === 'unmark') return unmarkToday();
  if (act === 'startfast') { startFast(); return; }
  if (act === 'endfast') { endFast(); return; }
  if (act === 'editfast') return openEditStart();
}

function tapDot(i) {
  const s = store.one('settings');
  const day = today();
  const { wk, goal, todayEntry } = gymData(s, day);
  if (todayEntry && todayEntry.source === 'manual' && wk.days[i] && wk.days[i].day === day) return unmarkToday();
  if (i !== wk.count || i >= goal) return;
  if (todayEntry) { toast("Today is already counted"); return; }
  store.put('gym_days', { day });
  toast('Gym session logged', { undo: () => store.remove('gym_days', day) });
}

function unmarkToday() {
  const day = today();
  store.remove('gym_days', day);
  toast('Gym day removed', { undo: () => store.put('gym_days', { day }) });
}

function openEditStart() {
  const f = activeFast();
  if (!f) return;
  sheet({
    title: 'Fast started',
    render(body, close) {
      body.innerHTML = `<div class="field-row"><label for="fStart">Started</label>
        <input id="fStart" class="field" type="datetime-local" value="${toLocalInput(f.started_at)}" max="${toLocalInput(new Date())}"></div>
        <button class="btn wide" id="fSave">Save</button>`;
      const btn = body.querySelector('#fSave');
      btn.onclick = () => busy(btn, Promise.resolve().then(() => {
        const d = fromLocalInput(body.querySelector('#fStart').value);
        if (!d || d.getTime() > Date.now()) { toast('Pick a time in the past'); return; }
        store.put('fasts', { ...f, started_at: d.toISOString() });
        close();
      }));
    },
  });
}

function openWeightSheet() {
  sheet({
    title: 'Log weight',
    render(body, close) {
      const day = today();
      body.innerHTML = `<div class="field-row"><label for="wIn">Weight (lb)</label>
          <input id="wIn" class="field" type="text" inputmode="decimal" autocomplete="off" placeholder="0.0"></div>
        <div class="field-row"><label for="wDate">Date</label>
          <input id="wDate" class="field" type="date" value="${day}" max="${day}"></div>
        <p class="hint" id="wHint"></p>
        <button class="btn wide" id="wSave">Save</button>`;
      const input = body.querySelector('#wIn');
      const date = body.querySelector('#wDate');
      const hint = body.querySelector('#wHint');
      const existing = () => store.all('weights').find((w) => w.date === date.value);
      const showHint = () => {
        const w = existing();
        hint.textContent = w ? `Replaces ${fmt.lb(w.weight)} lb logged that day.` : '';
      };
      date.addEventListener('change', showHint);
      showHint();
      const btn = body.querySelector('#wSave');
      btn.onclick = () => busy(btn, Promise.resolve().then(() => {
        const v = parseFloat(input.value.replace(',', '.'));
        if (!(v >= 50 && v <= 700)) { hint.textContent = 'Enter your weight, like 196.4'; return; }
        if (!date.value || date.value > today()) { hint.textContent = 'Pick today or an earlier day'; return; }
        const weight = Math.round(v * 10) / 10;
        store.put('weights', { date: date.value, weight });
        close();
        toast(`Weight logged · ${fmt.lb(weight)} lb`);
      }));
      setTimeout(() => input.focus(), 250);
    },
  });
}
