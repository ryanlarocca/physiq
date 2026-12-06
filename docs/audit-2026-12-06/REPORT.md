# Physiq food audit — 2026-12-06

Fable helper audit; reviewed and shipped by Claude Code the same day.

- **Shipped:** phone 2.0.13 (`main` 8f4134a, GitHub Pages) + physiq-api `daf3dfb` (Vercel prod).
- **Server git:** the 12-4 deployed-but-uncommitted state was committed first as its own commit.
- **Tests:**
  - unit 104/0 · food 115/0 · food-audit 32/0 · ui 46/0 · progress 52/0 · gym 82/0 · server 81/0
  - accuracy: 49/50. #15, "some blueberries…", fails both before and after the patch: the 12-4 typical-serving rule gives a cup when no amount is said, and the test still expects none.
- **Live check on prod:** a throwaway user, peanut butter → my_food 32 g, wine → 147 g; the user was removed afterwards.

## Egg-white root cause
Server `lib/food.js` `parsePhoto` (scale + label in one photo). The model read the label (3 Tbsp (46g), 25 cal, 5 P). Then a name match against My foods returned `{kind:'my_food'}` and the label was dropped. His saved "Egg white" was USDA 172183, serving 33 g "1 large white", so 4 servings came out at 69 cal / 14 P instead of 100 cal / 20 P.

Fix:
- The server always answers `kind:'label'`, plus `food_id` of the saved food with the same name.
- The phone rewrites that saved food in place: same chip, his name kept, the label's name added as an alias, the label's numbers, serving and brand.
- This shows on the sheet before saving. Meals already logged keep their numbers.

## Bugs fixed (16)

| # | Sev | What Ryan sees | Fix |
|---|---|---|---|
| 1 | Critical | Foods show twice after a refresh, the day's calories run too high, and deleting the "extra" deletes the real row. Cause: `store.js` reconcile compared the row id to a date, so ids starting with 0 or 1 were kept twice. | eaf829a |
| 2 | Critical | Any plate photo on its own: "I could not tell what that photo shows" (since 2.0.9). Cause: `addfood.js` emptied the same array it then read. | 81a3342 |
| 3 | High | The label is ignored (egg whites, peanut butter 12-4). | 81a3342, f636281, server |
| 4 | High | A scale photo and a label photo of the same food sent together are logged twice. | d2b1460 |
| 5 | High | "2 scoops" logs 4 scoops; "16 chips" logs 16 servings (server). | server |
| 6 | High | My foods editor: Per 100 g + Save corrupts the numbers. | 81a3342 |
| 7 | High | Offline, a new food tapped twice: the meal is refused and disappears. Cause: outbox order. | 7d6c213 |
| 8 | Medium | g → servings → g drifts (81.7 becomes 82.8); tapping Done rounds the amount. | 81a3342 |
| 9 | Medium | Old meals re-priced or relabelled after their saved food changes. | 81a3342 |
| 10 | Medium | A scale reading of 0.0 logs "0 g · 0 cal" instead of asking How much? | 81a3342 |
| 11 | Medium | The same product saved twice under two names. | f636281 |
| 12 | Medium | Per-serving foods with no gram weight: cups and mL are ignored (server). | server |
| 13 | Low | No upper limit on amounts. Now 5,000 g / 50 servings. | 81a3342 |
| 14 | Low | A double tap on "Log it" counts twice. | 81a3342 |
| 15 | Low | A swapped best guess still says ESTIMATE. | 81a3342 |
| 16 | Low | The food test suite stopped early, so 47 checks hadn't run since 12-2. | 81a3342 |

## Open / suspected (not fixed)
1. **A stale phone copy can undo a database patch.** Foods are written as whole rows. The egg-white row was re-checked after ship and is still Bob Evans.
2. **A change the server refuses (4xx) is dropped silently.**
3. **Plate-photo serving sizes get saved onto My foods.** "Beer" = 1 pint glass, 440 g.
4. **"16 sun chips" against a branded food with a "1 oz" serving still logs 16 servings.** Fixing it needs a splitter prompt change plus an accuracy re-run.
5. **An add sheet left open across midnight logs to the earlier day.**
6. **Meal lines can add up to 1–2 g off the shown total.**
7. **A label photo's caption ("I had 2") is not used for the amount.**
8. **Swap alias:** "ground beef with peppers and onions" now maps to "Turkey, Ground, cooked".

## Decisions to confirm with Ryan
- **Label vs plain saved food:** a label rewrites the plain saved food of the same name (current behaviour), rather than saving a branded food beside it.
- **Duplicate foods to clean up, with his OK:**
  - "Shredded Mexican Style Cheese Blend" ×2 (`fb753000`, `2f38c50b`);
  - "Popped Rice Chips" (`79c434bc`) and "Quaker Rice Chips" (`a676d49f`).
- **The "Beer" serving.**

The server patch file is `physiq-api-audit.diff`. Scratch copies are in `/tmp/physiq-audit-1206/`.
