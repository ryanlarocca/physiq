// Physiq 2.0 Gym page test: static server + headless Chrome at 393x852 + a throwaway Supabase user.
// Usage: node scripts/test-v2-gym.mjs      Screenshots go to /tmp/physiq-v2-shots/gym/
// The browser clock runs 3 days ahead of the real one so there are past days (after the 2026-12-01 reset) to log on.
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { PROJECT_URL, getApiKeys, sql } from './sb.mjs';

const require = createRequire('/opt/homebrew/lib/node_modules/');
const puppeteer = require('puppeteer');
const V2_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = '/tmp/physiq-v2-shots/gym';
const PORT = 8762;
const OFFSET_DAYS = 3;
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png' };
mkdirSync(SHOTS, { recursive: true });

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = join(V2_DIR, p);
  if (!f.startsWith(V2_DIR) || !existsSync(f)) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'text/plain', 'Cache-Control': 'no-store' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(PORT, r));
const URL = `http://localhost:${PORT}/`;

let pass = 0; let fail = 0;
const ck = (name, ok) => { if (ok) { pass++; console.log('  ✓', name); } else { fail++; console.error('  ✗', name); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch { /* keep trying */ }
    await sleep(300);
  }
  return null;
}

const { anon, serviceRole } = await getApiKeys();
const ts = Date.now();
const email = `physiq-v2-gym-${ts}@example.com`;
const password = `Test!${ts}`;
let uid;

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = localDay(new Date(Date.now() + OFFSET_DAYS * 86400000));
const PAST = localDay(new Date(Date.now() + (OFFSET_DAYS - 2) * 86400000));

const browser = await puppeteer.launch({
  headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'],
});
const errors = [];
const db = (q) => sql(q);
const q = (table, where = '') => db(`select * from ${table} where user_id='${uid}' ${where} order by created_at`);

try {
  console.log('[1] Throwaway user');
  const c = await fetch(`${PROJECT_URL}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) });
  uid = (await c.json()).id;
  const tok = await (await fetch(`${PROJECT_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  const session = { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: Math.floor(Date.now() / 1000) + 30 * 86400, expires_in: tok.expires_in, token_type: 'bearer', user: tok.user };
  await db(`insert into user_goals(user_id,calories,protein,carbs,fat,weight_target_low,weight_target_high,gym_goal) values('${uid}',3250,195,415,90,190,191,3);`);

  const page = await browser.newPage();
  await page.setViewport({ width: 393, height: 852, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  let offline = false;
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (offline && req.url().includes('/rest/v1/')) return req.abort('internetdisconnected');
    return req.continue();
  });
  await page.evaluateOnNewDocument((k, v, off) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    const RD = Date;
    let shift = off * 86400000;
    // Tests log sets far faster than a person; each log moves the clock 6 s so the double-tap question stays out of the way.
    window.__advanceClock = (ms) => { shift += ms; };
    class D extends RD {
      constructor(...a) { if (a.length === 0) super(RD.now() + shift); else super(...a); }
      static now() { return RD.now() + shift; }
    }
    window.Date = D;
  }, 'sb-physiq-session', JSON.stringify(session), OFFSET_DAYS);

  const text = (sel) => page.$eval(sel, (el) => el.textContent);
  const advance = (ms = 6000) => page.evaluate((x) => window.__advanceClock(x), ms);
  const setVal = async (sel, v) => { await page.click(sel, { clickCount: 3 }); await page.keyboard.press('Backspace'); if (v) await page.type(sel, v); };
  const setDate = (sel, v) => page.$eval(sel, (el, x) => { el.value = x; el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const pick = (sel, v) => page.$eval(sel, (el, x) => { el.value = String(x); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const wheel = (sel) => page.$eval(sel, (el) => el.value);
  const sheetSets = () => page.$$eval('.sheet-layer .aset b', (els) => els.map((e) => e.textContent));
  const logLabel = () => page.$eval('#gSave', (e) => e.textContent);
  const sheetGone = () => waitFor(async () => (await page.$$('.sheet-layer')).length === 0);
  const sheetUp = (sel) => waitFor(() => page.$(`.sheet-layer ${sel}`));
  const chips = () => page.$$eval('#view-gym .session-chip, #view-gym .ex .set:not(.add)', (els) => els.map((e) => e.textContent));
  const toastUndo = async () => { await page.waitForSelector('.toast-undo'); await page.click('.toast-undo'); };
  const dbSets = () => q('gym_sets');
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
  const quiet = async () => { await page.evaluate(() => document.getElementById('toasts')?.replaceChildren()); await sleep(350); };

  console.log('[2] Empty state');
  await page.goto(`${URL}#gym`, { waitUntil: 'networkidle2' });
  ck('Gym view visible', !!(await waitFor(() => page.$eval('#view-gym', (el) => !el.hidden && el.querySelector('h1')))));
  ck('header "0 of 3 this week"', (await text('#view-gym .eyebrow')) === '0 of 3 this week');
  ck('empty session text', (await text('#view-gym')).includes('Nothing logged yet today'));
  ck('empty exercise text', (await text('#view-gym')).includes('No exercises yet'));
  ck('settings button opens Settings', await (async () => { await page.click('#view-gym .gear'); const ok = await waitFor(() => page.$('#sGym')); await page.keyboard.press('Escape'); await sheetGone(); return !!ok; })());

  console.log('[3] Add exercise, duplicate refused');
  await page.click('[data-act="addex"]');
  await page.waitForSelector('#aName');
  await sleep(300);
  await page.type('#aName', 'Lat Pulldown');
  await page.click('#aSave');
  ck('log sheet opens for the new exercise', !!(await sheetUp('#gSave')));
  const ex1 = await waitFor(async () => (await q('gym_exercises'))[0]);
  ck('gym_exercises row (strength)', ex1 && ex1.name === 'Lat Pulldown' && ex1.category === 'strength');
  ck('new exercise listed', (await text('#view-gym .exlist')).includes('Lat Pulldown') && (await text('#view-gym .exlist')).includes('No sets yet'));

  ck('new exercise: nothing picked yet', (await wheel('#gW')) === '' && (await wheel('#gR')) === '');
  ck('button says "Log set 1"', (await logLabel()) === 'Log set 1');
  await advance(); await page.click('#gSave');
  ck('nothing picked → asks for reps', !!(await waitFor(async () => (await text('#gHint')) === 'Pick the reps')));
  await pick('#gR', 10);
  await advance(); await page.click('#gSave');
  ck('no weight → asks for weight', !!(await waitFor(async () => (await text('#gHint')).startsWith('Pick the weight'))));
  ck('nothing saved yet', (await dbSets()).length === 0);
  await pick('#gW', 115);
  ck('weight wheel steps by 5', await page.$eval('#gW', (el) => [...el.options].slice(0, 3).map((o) => o.value).join(',') === '5,10,15'));
  ck('day + note hidden at first', await page.$eval('#gMoreBox', (e) => e.hidden));
  await page.click('#gMore');
  await setDate('#gD', PAST);
  await advance(); await page.click('#gSave');

  console.log('[4] Past-day set');
  ck('past-day set row (115 x 10)', !!(await waitFor(async () => { const s = (await dbSets())[0]; return s && s.date === PAST && +s.weight_lbs === 115 && +s.reps === 10 && s.is_pr === false && s.exercise_id === ex1.id; })));
  ck('sheet stays open after logging', !!(await page.$('.sheet-layer #gSave')));
  ck('sheet lists the set under that day', !!(await waitFor(async () => (await sheetSets()).join('|') === '115 × 10')));
  ck('button moves on to "Log set 2"', (await logLabel()) === 'Log set 2');
  await page.click('#gDone');
  await sheetGone();
  ck('header counts the past day this week', !!(await waitFor(async () => (await text('#view-gym .eyebrow')) === '1 of 3 this week')));
  ck('past day is not in today\'s session', (await text('#view-gym')).includes('Nothing logged yet today'));
  await page.click('[data-act="addex"]');
  await page.waitForSelector('#aName');
  await sleep(300);
  await page.type('#aName', '  lat   PULLDOWN ');
  await page.click('#aSave');
  ck('duplicate name refused', !!(await waitFor(async () => (await text('#aHint')).includes('already have'))));
  await sleep(400);
  ck('no second exercise row', (await q('gym_exercises')).length === 1);
  await page.keyboard.press('Escape'); await sheetGone();

  console.log('[5] Weighted set today, last time');
  await page.click(`[data-act="log"][data-ex="${ex1.id}"]`);
  await sheetUp('#gSave'); await sleep(350);
  ck('prefilled from the last set', (await wheel('#gW')) === '115' && (await wheel('#gR')) === '10');
  ck('"Last time: 115 × 10" in the sheet', (await text('#gLast')) === 'Last time: 115 × 10');
  ck('no sets listed for today yet', (await sheetSets()).length === 0);
  ck('date defaults to today', (await page.$eval('#gD', (e) => e.value)) === TODAY);
  ck('shows best since Dec 1', (await text('.sheet-layer')).includes('Best since Dec 1') && (await text('.sheet-layer')).includes('115 × 10'));
  ck('shows recent history', (await text('.sheet-layer')).includes('Recent days'));
  await quiet();
  await shot('log-sheet');
  await page.$eval('.sheet-body', (el) => { el.scrollTop = el.scrollHeight; });
  await sleep(200);
  await shot('exercise-sheet-history');
  await page.$eval('.sheet-body', (el) => { el.scrollTop = 0; });
  await page.click('[data-step="5"]');
  ck('+5 → 120', (await wheel('#gW')) === '120');
  await advance(); await page.click('#gSave');
  ck('set today in the database', !!(await waitFor(async () => (await dbSets()).some((s) => s.date === TODAY && +s.weight_lbs === 120 && +s.reps === 10))));
  ck('next set filled in from the one just logged', (await wheel('#gW')) === '120' && (await wheel('#gR')) === '10');
  await page.click('[data-step="5"]'); await page.click('[data-step="5"]'); await page.click('[data-step="-5"]');
  await page.click('[data-rstep="-1"]'); await page.click('[data-rstep="-1"]');
  ck('+5 +5 −5 and −1 −1 → 125 × 8', (await wheel('#gW')) === '125' && (await wheel('#gR')) === '8');
  await sleep(650);
  await advance(); await page.click('#gSave');
  ck('second set in the database (125 × 8)', !!(await waitFor(async () => (await dbSets()).some((s) => s.date === TODAY && +s.weight_lbs === 125 && +s.reps === 8))));
  ck('sheet lists both sets in order', (await sheetSets()).join('|') === '120 × 10|125 × 8');
  ck('"Log set 3"', (await logLabel()) === 'Log set 3');
  await pick('#gW', 185);
  ck('wheel jump to 185', (await wheel('#gW')) === '185');
  await quiet();
  await shot('open-sheet');
  await page.$$eval('.sheet-layer .aset', (els) => els[1].click());
  await sheetUp('#eDel'); await sleep(300);
  ck('tapping a set opens it for editing', (await page.$eval('#eW', (e) => e.value)) === '125');
  await page.click('#eDel');
  ck('deleted from inside the sheet', !!(await waitFor(async () => !(await dbSets()).some((s) => +s.weight_lbs === 125))));
  ck('list updates (one set left)', !!(await waitFor(async () => (await sheetSets()).join('|') === '120 × 10')));
  ck('open sheet still there', !!(await page.$('.sheet-layer #gSave')));
  // 12-7: the small type box for weights the 5 lb wheel cannot reach (57.2).
  ck('small type box under the weight wheel', !!(await page.$('.sheet-layer #gWT')));
  await page.click('#gWT');
  await page.type('#gWT', '57.2');
  ck('typing 57.2 puts 57.2 on the wheel', (await wheel('#gW')) === '57.2');
  await shot('typed-weight');
  await sleep(650);
  await advance(); await page.click('#gSave');
  ck('typed set in the database (57.2 × 8)', !!(await waitFor(async () => (await dbSets()).some((s) => +s.weight_lbs === 57.2 && +s.reps === 8))));
  ck('type box cleared, wheel keeps 57.2', (await page.$eval('#gWT', (e) => e.value)) === '' && (await wheel('#gW')) === '57.2');
  await page.click('[data-step="5"]');
  ck('+5 from 57.2 → 62.2', (await wheel('#gW')) === '62.2');
  await page.$$eval('.sheet-layer .aset', (els) => els[1].click());
  await sheetUp('#eDel'); await sleep(300);
  await page.click('#eDel');
  ck('typed set deleted again', !!(await waitFor(async () => !(await dbSets()).some((s) => +s.weight_lbs === 57.2))));
  ck('back to one set', !!(await waitFor(async () => (await sheetSets()).join('|') === '120 × 10')));
  await page.click('#gDone');
  await sheetGone();
  ck('session chip "120 × 10"', (await chips()).includes('120 × 10'));
  ck('"Last time: 115 × 10"', (await text('#view-gym')).includes('Last time: 115 × 10'));
  ck('header "2 of 3 this week"', (await text('#view-gym .eyebrow')) === '2 of 3 this week');

  console.log('[6] Bodyweight sets, log again, double tap');
  await page.click('[data-act="addex"]');
  await page.waitForSelector('#aName'); await sleep(300);
  await page.type('#aName', 'Dips');
  await page.click('#aSave');
  await sheetUp('#gSave'); await sleep(300);
  await page.click('#gBw');
  ck('weight field hides on Bodyweight', await page.$eval('#gWRow', (e) => e.hidden));
  await pick('#gR', 12);
  await advance(); await page.click('#gSave');
  const dips = (await waitFor(async () => (await q('gym_exercises')).find((e) => e.name === 'Dips')));
  ck('bodyweight set stored with weight 0', !!(await waitFor(async () => (await dbSets()).some((s) => s.exercise_id === dips.id && +s.weight_lbs === 0 && +s.reps === 12 && s.date === TODAY))));
  ck('sheet shows "BW × 12"', !!(await waitFor(async () => (await sheetSets()).join('|') === 'BW × 12')));
  await sleep(650);
  await advance(); await page.click('#gSave');
  ck('Log again = same set (BW × 12 twice)', !!(await waitFor(async () => (await dbSets()).filter((s) => s.exercise_id === dips.id).length === 2)));
  await sleep(650);
  await advance(); await page.$eval('#gSave', (b) => { b.click(); b.click(); });
  await sleep(1200);
  ck('two instant taps on Log make one set', (await dbSets()).filter((s) => s.exercise_id === dips.id).length === 3);
  await page.$$eval('.sheet-layer .aset', (els) => els[2].click());
  await sheetUp('#eDel'); await sleep(300);
  await page.click('#eDel');
  ck('third one deleted', !!(await waitFor(async () => (await dbSets()).filter((s) => s.exercise_id === dips.id).length === 2)));
  await page.click('#gDone');
  await sheetGone();
  ck('two "BW × 12" chips on the page', (await chips()).filter((t) => t === 'BW × 12').length === 2);
  ck('"First time since the reset"', (await text('#view-gym')).includes('First time since the reset'));
  ck('no "Same again" button any more', !(await text('#view-gym')).includes('Same again'));
  await page.click(`[data-act="log"][data-ex="${dips.id}"].add`);
  ck('"+ Add set" opens the sheet', !!(await sheetUp('#gSave')));
  await sleep(350);
  await page.click('#gDone'); await sheetGone();

  console.log('[7] Edit and delete a set');
  await quiet();
  await shot('gym-session');
  await page.$$eval('#view-gym .set:not(.add)', (els) => els.find((e) => e.textContent === '120 × 10').click());
  await sheetUp('#eSave'); await sleep(300);
  ck('edit sheet shows the set', (await page.$eval('#eW', (e) => e.value)) === '120');
  await setVal('#eR', '8.5');
  await page.click('#eSave');
  ck('edited set saved (8.5 reps)', !!(await waitFor(async () => (await dbSets()).some((s) => +s.weight_lbs === 120 && +s.reps === 8.5))));
  await sheetGone();
  ck('chip shows "120 × 8.5"', (await chips()).includes('120 × 8.5'));
  await page.$$eval('#view-gym .set:not(.add)', (els) => els.find((e) => e.textContent === '120 × 8.5').click());
  await sheetUp('#eDel'); await sleep(300);
  await page.click('#eDel');
  ck('deleted set gone from the database', !!(await waitFor(async () => !(await dbSets()).some((s) => +s.weight_lbs === 120))));
  ck('deleted chip gone', !(await chips()).includes('120 × 8.5'));
  await sheetGone();
  await toastUndo();
  ck('undo brings the set back', !!(await waitFor(async () => (await dbSets()).some((s) => +s.weight_lbs === 120 && +s.reps === 8.5))));

  console.log('[8] Cardio');
  await quiet();
  await page.click('[data-act="addcardio"]');
  await page.waitForSelector('#cName'); await sleep(300);
  await shot('cardio-sheet');
  await setVal('#cName', 'Treadmill'); await page.type('#cMin', '20'); await page.type('#cSpeed', '3.5'); await page.type('#cInc', '5');
  await page.click('#cSave');
  ck('cardio row', !!(await waitFor(async () => { const r = (await q('gym_cardio'))[0]; return r && r.exercise_name === 'Treadmill' && +r.duration_minutes === 20 && +r.speed_mph === 3.5 && +r.incline_pct === 5 && r.date === TODAY; })));
  await sheetGone();
  ck('cardio listed in today\'s session', (await text('#view-gym')).includes('Treadmill · 20 min · 3.5 mph · 5% incline'));
  await page.click('[data-act="editcardio"]');
  await page.waitForSelector('#cMin'); await sleep(300);
  await setVal('#cMin', '25');
  await page.click('#cSave');
  ck('cardio edit saved', !!(await waitFor(async () => +(await q('gym_cardio'))[0]?.duration_minutes === 25)));
  await sheetGone();
  await page.click('[data-act="editcardio"]');
  await page.waitForSelector('#cDel'); await sleep(300);
  await page.click('#cDel');
  ck('cardio deleted', !!(await waitFor(async () => (await q('gym_cardio')).length === 0)));
  await sheetGone();

  console.log('[9] Today page counts the day');
  await quiet();
  await page.click('#menu [data-tab="today"]');
  ck('Today gym card shows today counted', !!(await waitFor(() => page.$eval('#view-today', (el) => el.textContent.includes('Logged today') && el.querySelectorAll('.dot.on').length === 2))));
  ck('gym_days not written', (await q('gym_days')).length === 0);
  await page.click('#menu [data-tab="gym"]');

  console.log('[10] Double tap Save');
  await quiet();
  await page.click(`[data-act="log"][data-ex="${ex1.id}"]`);
  await sheetUp('#gSave'); await sleep(300);
  await pick('#gW', 130); await pick('#gR', 5);
  await advance(); await page.$eval('#gSave', (b) => { b.click(); b.click(); });
  await sleep(300);
  await page.click('#gDone');
  await sheetGone();
  await sleep(1500);
  ck('double tap makes one set', (await dbSets()).filter((s) => +s.weight_lbs === 130).length === 1);

  console.log('[11] Offline save, then sync');
  await quiet();
  offline = true;
  await page.click(`[data-act="log"][data-ex="${ex1.id}"]`);
  await sheetUp('#gSave'); await sleep(300);
  await pick('#gW', 135); await pick('#gR', 3);
  await advance(); await page.click('#gSave');
  ck('offline: listed in the sheet at once', !!(await waitFor(async () => (await sheetSets()).includes('135 × 3'))));
  await page.click('#gDone');
  await sheetGone();
  ck('chip appears at once', (await chips()).includes('135 × 3'));
  ck('"Not synced" mark', !!(await waitFor(() => page.$eval('#syncMark', (el) => !el.hidden))));
  await sleep(600);
  ck('database does not have it yet', !(await dbSets()).some((s) => +s.weight_lbs === 135));
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  ck('it reaches the database after reconnecting', !!(await waitFor(async () => (await dbSets()).some((s) => +s.weight_lbs === 135 && +s.reps === 3))));
  ck('"Not synced" clears', !!(await waitFor(() => page.$eval('#syncMark', (el) => el.hidden))));

  console.log('[12] Rename and delete an exercise');
  await quiet();
  await page.click(`[data-act="log"][data-ex="${dips.id}"]`);
  await sheetUp('#gRename'); await sleep(300);
  await page.click('#gRename');
  await sheetUp('#rName'); await sleep(300);
  await setVal('#rName', 'lat pulldown');
  await page.click('#rSave');
  ck('rename to an existing name refused', !!(await waitFor(async () => (await text('#rHint')).includes('already have'))));
  await setVal('#rName', 'Parallel Dips');
  await page.click('#rSave');
  ck('renamed in the database', !!(await waitFor(async () => (await q('gym_exercises')).some((e) => e.id === dips.id && e.name === 'Parallel Dips'))));
  await sheetGone();
  ck('renamed in the list', (await text('#view-gym')).includes('Parallel Dips'));
  await page.click(`[data-act="log"][data-ex="${dips.id}"]`);
  await sheetUp('#gDelete'); await sleep(300);
  await page.click('#gDelete');
  ck('delete asks first', !!(await waitFor(async () => (await text('.sheet-layer:last-child')).includes('Delete “Parallel Dips” and its 2 logged sets'))));
  await page.$eval('.sheet-layer:last-child [data-no]', (b) => b.click());
  await sleep(400);
  ck('cancelling keeps it', (await q('gym_exercises')).some((e) => e.id === dips.id));
  await page.$eval('#gDelete', (b) => b.click());
  await sleep(400);
  await page.$eval('.sheet-layer:last-child [data-ok]', (b) => b.click());
  ck('exercise and its sets gone from the database', !!(await waitFor(async () => !(await q('gym_exercises')).some((e) => e.id === dips.id) && !(await dbSets()).some((s) => s.exercise_id === dips.id))));
  await sheetGone();
  ck('gone from the page', !(await text('#view-gym')).includes('Parallel Dips'));
  ck('other exercise untouched', (await dbSets()).filter((s) => s.exercise_id === ex1.id).length >= 3);

  const real = errors.filter((e) => !/favicon|net::ERR|Failed to load resource/i.test(e));
  if (real.length) console.log('    page errors:', real);
  ck('no page errors', real.length === 0);
} catch (e) {
  fail++; console.error('\nFATAL:', e.stack || e.message);
} finally {
  await browser.close();
  server.close();
  if (uid) {
    const tables = ['weight_entries', 'food_log', 'gym_days', 'fasts', 'target_history', 'foods', 'gym_sets', 'gym_cardio', 'gym_exercises', 'user_goals'];
    await db(tables.map((t) => `delete from ${t} where user_id='${uid}';`).join('\n')).catch(() => {});
    await fetch(`${PROJECT_URL}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` } });
  }
  console.log(`\nV2 GYM: ${pass} passed, ${fail} failed   (screenshots: ${SHOTS})`);
  process.exit(fail ? 1 : 0);
}
