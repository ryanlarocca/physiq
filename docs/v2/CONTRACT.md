# Physiq 2.0 — build contract (read with SPEC.md)

Lead: the main Claude session. Helpers each own a set of files and touch nothing else.
**Helpers never run git commands and never deploy**; the lead reviews, commits, pushes, deploys.

## Shape
- **Client**: static, no build step, plain ES modules, no framework, no CDN. Lives in
  `physiq-app/v2/` and is served at `https://ryanlarocca.github.io/physiq/v2/` (GitHub Pages,
  push to `main`). v1 at the repo root stays untouched and live until cut-over. Use **relative
  paths only** (`./js/…`, `../vendor/…`), so the folder can later move to the root.
- **Data**: Supabase project `msmlqdrfsieixudgsced`, straight from the browser with the user's
  JWT (RLS). URL + anon key: copy from the root `index.html` (`SUPABASE_URL`, `SUPABASE_ANON_KEY`).
  Auth storage key stays `sb-physiq-session` (he is already signed in on his phone).
- **AI server**: `~/Projects/PROJECTS/_archive/physiq-api` (Vercel, `https://physiq-api.vercel.app`).
  Only place that talks to Anthropic and USDA.

## Database (migration `docs/v2/migration-v2.sql`, already applied by the lead)
Existing, reused as they are: `weight_entries(id bigint, user_id, date text 'YYYY-MM-DD', weight float8)`
unique `(user_id,date)`; `gym_exercises(id uuid, user_id, name, category 'strength'|'cardio')` unique
`(user_id,name)`; `gym_sets(id uuid, user_id, exercise_id, date date, weight_lbs numeric, reps numeric,
notes, is_pr bool)` (**weight_lbs 0 = bodyweight**; `is_pr` is ignored in v2, write false);
`gym_cardio(id uuid, user_id, date, exercise_name, duration_minutes, speed_mph, incline_pct, notes)`;
`user_goals(user_id pk, calories, protein, carbs, fat, updated_at)`.

New:
```
user_goals  + weight_target_low numeric, weight_target_high numeric, gym_goal int (default 3),
            + smoke_free_start date
target_history(id uuid pk, user_id, effective_day date, calories, protein, carbs, fat, created_at)
foods(id uuid pk, user_id, name, brand, state 'raw'|'cooked'|'na', source 'usda'|'label'|'manual',
      fdc_id bigint, basis '100g'|'serving', kcal, protein, carbs, fat  -- per `basis`
      serving_g numeric, serving_label text, aliases text[], is_default_state bool,
      last_qty numeric, last_unit 'g'|'serving', use_count int, last_used_at timestamptz,
      archived bool, created_at, updated_at)
food_log(id uuid pk, user_id, day date, logged_at timestamptz, meal_id uuid, food_id uuid null,
      name, state, qty numeric, unit 'g'|'serving', grams numeric null,
      kcal, protein, carbs, fat           -- snapshot at save time, never recomputed
      source 'my_foods'|'usda'|'label'|'estimate'|'manual',
      input_kind 'text'|'voice'|'tap'|'label_photo'|'scale_photo'|'plate_photo'|'manual',
      heard text, created_at, updated_at)
gym_days(user_id, day date, created_at)  pk (user_id, day)        -- hand-marked gym days only
fasts(id uuid pk, user_id, started_at timestamptz, ended_at timestamptz null)
```
All ids for new rows are made on the phone with `crypto.randomUUID()` so a retried save can never
double-insert (use upserts: `Prefer: resolution=merge-duplicates`).

**Food math (code, never AI):** basis `100g` → `value × grams / 100`; unit `serving` on a `100g`
food → `grams = qty × serving_g`; basis `serving` → `value × qty` (unit must be `serving`).
Round only for display.

## Client files and owners
```
v2/index.html, v2/css/app.css, v2/manifest.json, v2/sw.js, v2/icons     shell
v2/js/main.js      boot, tab router, view registry, + button             shell
v2/js/auth.js      supabase client (auth only), session, OTP sign-in      shell
v2/js/store.js     phone-first data layer (below)                         shell
v2/js/ui.js        sheets, toast, escape, formatters, busy()              shell
v2/js/lib/dates.js local-day helpers                                      shell
v2/js/lib/week.js  gym-days-this-week maths (used by Today and Gym)        shell
v2/vendor/supabase.js (copy of ../vendor/supabase-2.120.0.js, UMD global)  shell
v2/js/views/today.js, v2/js/views/settings.js                             shell
v2/js/views/food.js, v2/js/views/addfood.js, v2/js/lib/nutrition.js, v2/js/api.js   food
v2/js/views/gym.js, v2/js/lib/gym.js                                      gym
v2/js/views/progress.js, v2/js/lib/trend.js, v2/js/lib/chart.js           progress
v2/tests/*.test.mjs (one file per lib, owner = the lib's owner), scripts/test-v2-ui.mjs  shell
```
The shell helper ships **stub** versions of every file it does not own (a view that renders its
title + "Coming next"; libs exporting the agreed functions with TODO bodies only where no caller
exists yet), so the app runs end to end from day one and later helpers replace whole files.

### View interface (every `views/*.js`)
```js
export function mount(el) {}   // once; el is the view's container
export function show() {}      // each time the tab becomes visible
export function refresh(changed) {} // store changed; `changed` = Set of table names; re-render only if relevant and visible
```
`views/addfood.js` exports `open({ day })` (the + calls it with the Food page's shown day, else today).
`views/settings.js` exports `open()`.

### `store.js` (the only code that talks to Supabase data)
```js
import { store } from './store.js'
await store.init(user)                 // paint from the phone copy at once, then reconcile in background
store.all(table)                       // cached rows (array; treat as read-only)
store.one('settings')                  // the single user_goals row (with defaults filled in)
store.put(table, row)                  // local upsert + queue; fills id/user_id/updated_at; returns the row
store.remove(table, key)               // local delete + queue
store.on('change', fn(Set<table>))     // after any local or remote change
store.on('sync', fn({ pending, lastError, online }))
store.pending(); store.syncNow(); store.reset() // reset = sign-out wipe
```
Tables: `weights` (key = `date`; `{date, weight}`), `settings`, `target_history`, `foods`, `food_log`,
`gym_exercises`, `gym_sets`, `gym_cardio`, `gym_days` (key = `day`), `fasts`.
Rules: writes apply to the cache first and are queued in an outbox kept in localStorage/IndexedDB;
the queue flushes in order with upserts; a failed flush keeps the op and retries on `online`,
on becoming visible, and every 30 s while pending; a 401 triggers one session refresh + retry.
Reconcile = one fetch per table (bounded: last 400 days for `food_log`, `gym_sets`, `gym_cardio`,
`weights`; everything for small tables), at most once per 5 minutes on becoming visible, never while
ops are pending for that table, and it must not re-render when nothing changed. `settings` writes
that change calories/protein/carbs/fat also append a `target_history` row for today (replace
today's row if one exists).

### `lib/week.js`
`gymWeek({ sets, cardio, gymDays, day })` → `{ start, days:[{ day, source:'sets'|'cardio'|'manual' }], count }`
for the Monday–Sunday week containing `day`. A day is counted once; `source` is 'manual' only when
nothing was logged that day.

### `lib/nutrition.js` (owner: food; the shell ships the first version)
Must always export `dayTotals(foodLogRows, day)` → `{ kcal, protein, carbs, fat }` (sums the saved
snapshot columns) and `macrosFor(food, qty, unit)` → `{ grams, kcal, protein, carbs, fat }` per the
food-math rule above.

### `ui.js`
`sheet({ title, render(bodyEl, close) })`, `toast(text, { undo })`, `esc(s)`, `fmt.cal(n)`,
`fmt.g(n)`, `fmt.lb(n)`, `fmt.time(date)`, `busy(button, promise)` (disables while pending),
`confirmSheet(text, okLabel)`.

### `lib/dates.js`
`today()` → 'YYYY-MM-DD' local; `addDays(day, n)`; `parseDay(day)` → local Date at noon;
`weekStart(day)` (Monday); `daysBetween(a, b)`; `fmtDay(day, style)`. Nothing else may do date math.

## AI server API (owner: engine). All POST/GET need `Authorization: Bearer <supabase jwt>` (existing `api/_auth.js`).
```
POST /api/food/parse   { text, myFoods:[{id,name,brand,state,aliases,basis,serving_g,serving_label,is_default_state}] }
  → { heard, items:[ Item ] }
POST /api/food/photo   { imageBase64, mimeType, caption?, myFoods }
  → { kind:'label'|'scale'|'plate'|'unknown', heard?, label?:{ food: Food, servings_per_container?, food_id? }, items?:[ Item ] }
     (audit 2026-12-06) A label read from a photo always wins: a scale photo with the label in view answers
     match { kind:'label', food, food_id? }, never 'my_food'. `food_id` (here and in `label`) names the saved food
     of the same name; the phone rewrites that saved food as the labelled product when the line is saved.
GET  /api/food/search?q=…&state=raw|cooked|na     → { results:[ { fdc_id, description, food: Food } ] }
GET  /api/health                                   → { ok:true, version }
Item = { name, state:'raw'|'cooked'|'na', assumed_state:boolean, qty:number, unit:'g'|'serving', grams:number|null,
         estimate:boolean,
         match: { kind:'my_food', food_id } | { kind:'usda', fdc_id, description, food: Food } | { kind:'none' } }
Food = { name, brand|null, state, source:'usda'|'label', fdc_id|null, basis:'100g'|'serving',
         kcal, protein, carbs, fat, serving_g|null, serving_label|null }
```
**The AI never produces nutrition numbers** for parse/scale/plate: it only splits the words into
foods, amounts and raw/cooked (and, for plates, estimates grams). Numbers come from the user's
My foods (resolved on the phone from `food_id`) or from USDA FoodData Central data returned in
`Food`. For labels the AI transcribes the printed numbers; nothing else is guessed. Same input →
same output (temperature 0, deterministic matching order: My foods → built-in staples table →
USDA). **USDA data is bundled, not fetched per request:** the engine builds `data/usda-core.json` once
from the USDA FoodData Central bulk downloads (Foundation Foods + SR Legacy; no API key) with
fdc_id, description, per-100 g kcal/protein/carbs/fat and household portions; search runs over that
file. The live USDA API (needs a key; not available yet) is only for branded products and must be
optional: without `USDA_API_KEY` branded lookups return `match.kind:'none'` and the label photo is
the route. Raw is assumed when not stated, unless the matched My food has a default state
(`assumed_state:true` tells the phone to show it).
Remove the old endpoints: `gemini`, `debug`, `test-email-debug`, `notify-login`, `submit-bug`,
`bug-webhook`, and the old `parse-meal*` once v1 is retired (keep `parse-meal*` working until cut-over).

## Tests
- Pure libs: `node --test v2/tests/` (no browser).
- UI smoke: `node scripts/test-v2-ui.mjs` — static server + headless Chrome at 393×852, a throwaway
  Supabase user (pattern in `scripts/test-ui.mjs`), deletes its rows and user at the end.
- Server: `node --test` in physiq-api + `scripts/accuracy.mjs` running `test/meals.json` (≥30 meals
  with USDA-derived expected totals; pass = each within 5% on calories and protein).

## House rules for helpers
Escape every dynamic string (`esc`). No `console.log` chatter. No new dependencies without asking the
lead. Keep files focused; no dead code, no speculative options. Do not edit files you do not own;
if a contract function is missing or wrong, stop and tell the lead instead of working around it.
Finish by running your tests and reporting: what you built, what you ran and the result, what is
unproven, and anything in the contract you had to interpret.
