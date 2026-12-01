# Physiq 2.0 — product spec (agreed with Ryan 2026-12-01)

One user (Ryan), iPhone home-screen web app. Look: black + lime ("Look A"). The approved
mockups are the visual source of truth: `design/v2-mockups/v2-a-*.png` and the HTML/CSS they
were rendered from, `design/v2-mockups/mock.html` (copy its tokens, spacing and components).

## The one rule
**Every action has exactly one place.** Do not add a second way to do something.

| Action | The only place |
|---|---|
| Add food | the **+** in the menu (from any page) |
| Log weight | Today page, weight card |
| Log a set / cardio | Gym page |
| Mark a gym day with no sets | tap a circle on the Today gym card |
| Change any target or goal | Settings (button top right of every page) |
| Fix/delete an entry | tap the entry where it is listed |

## Menu
Floating pill, icons only: Today · Food · **+** (centre, lime) · Gym · Progress.

## Today
- Date + "Today". Settings button top right.
- **Weight card**: latest weight, "Target 190–191" (from settings), button "Log weight" → sheet
  with a number field (decimal keypad) + date (defaults today, can pick a past day). Same date = replace.
- **Food card** (glance only; tap → Food page): calories eaten / target with bar, protein / target
  with bar, one line "Carbs X of Y g · Fat X of Y g".
- **Gym this week card**: N circles (N = weekly goal, default 3). A day counts when it has ≥1 set
  or cardio entry, or was marked by hand. Tapping the next empty circle marks **today** by hand;
  tapping a filled circle that was hand-marked today unmarks it (a small Undo toast). Circles
  filled by sets cannot be unmarked here. Past the goal: "3 of 3" then "+1". Week = Monday–Sunday.
  Text: "Fills in when you log a set, or tap a circle."
- **Fasting card** (manual): not fasting → "Start fast". Fasting → elapsed "14h 20m" (updates each
  minute), "End fast · Edit start". Saving food while a fast runs asks once "End your fast?".
- **Smoke-free card**: "Day N", "since Nov 28" (start date from settings; day 1 = start date).

## Food page
- Day header with ‹ › arrows (cannot go past today). Settings top right.
- **Panel**: calories eaten / target, "X left" (or "X over"), bar; then Protein / Carbs / Fat, each
  eaten / target, bar, "X g left".
- **Eaten today**: meals newest first; each shows names, time, amounts, calories, P · C · F.
  Tap a meal → sheet listing its items; each item: change grams, raw/cooked, delete; delete meal.
- No entry box here. Hint line: "Tap + to add food".

## The + (Add food sheet)
- Text box "Say, type or snap what you ate", camera button, mic button.
- **My foods** chips, most-used first. Tap one → small sheet: amount (prefilled with last used
  amount for that food, unit g/oz or servings), raw/cooked if the food has both → goes to the
  confirm sheet (no AI call).
- Typing/speaking a whole meal ("300 grams raw chicken breast, 200 grams cooked rice and a banana")
  → server parse → **Check before saving** sheet.
- Photo: one button; the server works out which kind it is:
  - **label** → reads the printed numbers → "Save to My foods" (name editable) and optionally log an amount now;
  - **food on a scale** → reads the weight + names the food → confirm sheet;
  - **plate** → estimate, every item tagged ESTIMATE → confirm sheet.
- **Check before saving** sheet: "Heard: …", one line per food: name, source tag (MY FOODS / USDA /
  LABEL / ESTIMATE), amount + raw/cooked with "change", calories and P · C · F; total; "After saving:
  X of Y cal · X of Y g protein"; Cancel / Save meal. "change" edits grams, raw/cooked, or swaps the
  matched food (search). Saving stores every new food in My foods (so next time is a tap) and
  remembers corrections (alias → food).
- Raw is the default when he doesn't say; each food remembers its own usual state (pork chop =
  cooked). The sheet always shows which was used.
- When the day shown on the Food page is a past day, + logs to that day (sheet says "Adding to Mon, Nov 30").

## Gym page
- Top line "N of G this week". Settings top right.
- **Today's session**: exercises with sets logged today, each set a chip ("120 × 10", "BW × 12"),
  "+ Same again" (repeats the last set), "Last time: …" (previous day's best set) or "First time since the reset".
  Tap a set chip → edit/delete.
- **Exercises list** (most recent first): tap → log sheet (weight, reps, date, note; a "Bodyweight"
  toggle sets weight 0 → shown as BW). "+ Add exercise". Long-press / edit icon → rename, delete.
- **Cardio**: "+ Cardio" → name, minutes, optional speed/incline, date, note. Listed under today's
  session; counts as a gym day.
- No voice here. Bests ("best since Dec 1") are computed only from data on/after 2026-12-01. For
  bodyweight sets the best is most reps. Never show or mention older records.

## Progress page
- "Since December 1". Weight card: range tabs 2W / 1M / All (3M, 6M, 1Y appear once the data spans them);
  chart: daily weigh-ins as dots, 7-day trend line (calendar days, computed over full history),
  30-day line only once ≥30 days of data, target band (weight target low–high), dashed markers where
  the calorie target changed, tap/drag to read a day. Tiles: Today, Trend, Since Dec 1 (or since range
  start), Per week. Pace line "On this pace you reach 190–191 around <date>" from the last 14 days of trend
  (hide when not moving toward the band). This week vs last week averages.
- Calories per day by week (bars) with the target; Gym sessions per week (bars).
- Weight log (list, tap to edit/delete). Weigh-in streak (consecutive calendar days, fixed).
- Per-exercise progress since Dec 1 (best set per day, small chart) — tap an exercise.

## Settings (sheet/page)
Calories, protein, carbs, fat targets (each change is recorded with its date for the chart markers);
weight target low/high; gym sessions per week (1–7); smoke-free start date; My foods manager (edit
numbers, rename, default raw/cooked, delete); Export data (CSV); app version + "Check for update";
"Not synced: N" + "Sync now"; Sign out.

## Behaviour that must hold everywhere
- Opens instantly from the phone's own copy; network only reconciles. Coming back to the app does
  not reload everything.
- Every save works with no signal: saved on the phone, small "not synced" mark, sent later.
- No login alerts. Stays signed in. The first save after hours asleep must work (refresh + retry).
- Buttons that save are disabled while saving (no double logs). Deletes ask or offer Undo.
- All dates are local calendar days (never UTC parsing). Times sort by real time.
- Numbers shown: calories whole; grams whole (protein/carbs/fat); weight 1 decimal.
- All text entered by him or returned by the AI is escaped before it goes into the page.
