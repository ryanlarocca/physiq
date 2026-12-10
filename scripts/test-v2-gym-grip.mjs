// Physiq Gym: pull-up grip buttons (2026-12-10). Static server + headless Chrome + a throwaway Supabase user.
// Usage: node scripts/test-v2-gym-grip.mjs      Screenshots go to /tmp/physiq-v2-shots/gym-grip/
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
const SHOTS = '/tmp/physiq-v2-shots/gym-grip';
const PORT = 8763;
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
const email = `physiq-v2-grip-${ts}@example.com`;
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

  console.log('[2] Pull-ups get grip buttons');
  await page.goto(`${URL}#gym`, { waitUntil: 'networkidle2' });
  await waitFor(() => page.$eval('#view-gym', (el) => !el.hidden && el.querySelector('h1')));
  const addEx = async (name) => {
    await page.$eval('[data-act="addex"]', (b) => b.click()); await page.waitForSelector('#aName'); await sleep(300); // the menu bar can cover it
    await page.type('#aName', name); await page.click('#aSave'); await sheetUp('#gSave'); await sleep(300);
  };
  await addEx('Pull-ups');
  const pu = await waitFor(async () => (await q('gym_exercises')).find((e) => e.name === 'Pull-ups'));
  const gripBtns = () => page.$$eval('.sheet-layer #gGrip [data-grip]', (els) => els.map((e) => `${e.textContent}${e.classList.contains('on') ? '*' : ''}`));
  ck('three grip buttons, none on yet', (await gripBtns()).join('|') === 'Biceps grip|Open grip|Open biceps grip');
  await page.click('#gBw');
  await pick('#gR', 7);
  await page.click('.sheet-layer #gGrip [data-grip="biceps"]');
  ck('tapping Biceps turns it on', (await gripBtns()).join('|') === 'Biceps grip*|Open grip|Open biceps grip');
  await shot('1-grip-picked');
  await advance(); await page.click('#gSave');
  ck('set 1 saved with grip biceps', !!(await waitFor(async () => { const s = (await dbSets()).filter((x) => x.exercise_id === pu.id); return s.length === 1 && s[0].grip === 'biceps' && +s[0].weight_lbs === 0 && +s[0].reps === 7; })));
  ck('grip stays on for the next set', (await gripBtns()).join('|') === 'Biceps grip*|Open grip|Open biceps grip');
  ck('set list shows "Biceps grip"', !!(await waitFor(async () => (await page.$$eval('.sheet-layer .aset .note', (els) => els.map((e) => e.textContent))).includes('Biceps grip'))));
  await sleep(700); // the Log button ignores a second tap within 600 ms
  await page.click('.sheet-layer #gGrip [data-grip="open"]');
  await pick('#gR', 6);
  await advance(); await page.click('#gSave');
  ck('set 2 saved with grip open', !!(await waitFor(async () => (await dbSets()).some((x) => x.exercise_id === pu.id && x.grip === 'open' && +x.reps === 6))));
  await page.click('.sheet-layer #gGrip [data-grip="open"]');
  ck('tapping the lit one turns it off', (await gripBtns()).join('|') === 'Biceps grip|Open grip|Open biceps grip');
  await pick('#gR', 5);
  await sleep(700);
  await advance(); await page.click('#gSave');
  ck('set 3 saved with no grip', !!(await waitFor(async () => (await dbSets()).some((x) => x.exercise_id === pu.id && x.grip === null && +x.reps === 5))));
  const best = await waitFor(async () => { const t = await text('.sheet-layer #gInfo'); return t.includes('Grip not set') ? t : null; });
  ck('best since Dec 1 is per grip', !!best && /Biceps grip\s*BW × 7/.test(best) && /Open grip\s*BW × 6/.test(best) && /Grip not set\s*BW × 5/.test(best));
  await shot('2-three-sets');

  console.log('[3] Edit a set\'s grip');
  await page.$eval('.sheet-layer .aset:nth-of-type(3)', (b) => b.click());
  await waitFor(() => page.$('.sheet-layer #eGrip'));
  await sleep(300);
  await page.click('.sheet-layer #eGrip [data-grip="open_biceps"]');
  await page.click('#eSave');
  ck('edited set now open_biceps', !!(await waitFor(async () => (await dbSets()).some((x) => x.exercise_id === pu.id && x.grip === 'open_biceps' && +x.reps === 5))));
  await sleep(500);
  await page.keyboard.press('Escape');
  await sheetGone();
  const chipText = await chips();
  ck('Gym page chips show the grip', chipText.includes('BW × 7 · Biceps') && chipText.includes('BW × 6 · Open') && chipText.includes('BW × 5 · Open biceps'));
  await shot('3-gym-page');

  console.log('[3b] Curls get Freestyle / Isolated');
  await addEx('Barbell Curl');
  const curlBtns = () => page.$$eval('.sheet-layer #gGrip [data-grip]', (els) => els.map((e) => `${e.textContent}${e.classList.contains('on') ? '*' : ''}`));
  ck('two style buttons', (await curlBtns()).join('|') === 'Freestyle|Isolated');
  ck('heading says Style', (await text('.sheet-layer .grip-lbl')) === 'Style');
  await pick('#gW', 50); await pick('#gR', 10);
  await page.click('.sheet-layer #gGrip [data-grip="isolated"]');
  await sleep(700);
  await advance(); await page.click('#gSave');
  ck('curl set saved 50 x 10 isolated', !!(await waitFor(async () => (await dbSets()).some((x) => x.grip === 'isolated' && +x.weight_lbs === 50 && +x.reps === 10))));
  ck('best line says Isolated', !!(await waitFor(async () => /Isolated\s*50 × 10/.test(await text('.sheet-layer #gInfo')))));
  await shot('4-curl-style');
  await page.keyboard.press('Escape');
  await sheetGone();

  console.log('[3c] A second set seconds after the last asks first');
  await addEx('Bench Press');
  await pick('#gW', 135); await pick('#gR', 8);
  await advance(); await page.click('#gSave');
  await waitFor(async () => (await dbSets()).some((x) => +x.weight_lbs === 135));
  await sleep(700);
  await page.click('#gSave');
  const ask = await waitFor(async () => { const t = await text('.sheet-layer:last-child'); return /You logged 135 × 8 \d+ seconds? ago\. Log another set\?/.test(t) ? t : null; });
  ck('double tap asks "Log another set?"', !!ask);
  await shot('5-double-tap');
  await page.$eval('.sheet-layer:last-child [data-no]', (b) => b.click());
  await sleep(500);
  ck('Cancel → still one bench set', (await dbSets()).filter((x) => +x.weight_lbs === 135).length === 1);
  await advance(); await page.click('#gSave'); // a real next set, 6 s later: no question
  ck('a set 6 s later logs without asking', !!(await waitFor(async () => (await dbSets()).filter((x) => +x.weight_lbs === 135).length === 2)));
  await sleep(700);
  await page.click('#gSave');
  await waitFor(() => page.$('.sheet-layer:last-child [data-ok]'));
  await page.$eval('.sheet-layer:last-child [data-ok]', (b) => b.click());
  ck('Log it → the extra set is saved', !!(await waitFor(async () => (await dbSets()).filter((x) => +x.weight_lbs === 135).length === 3)));
  await sleep(400);
  await page.keyboard.press('Escape');
  await sheetGone();

  console.log('[4] Other exercises have no grip buttons');
  await addEx('Dips');
  ck('no grip buttons on Dips', !(await page.$('.sheet-layer #gGrip')));
  await page.click('#gBw'); await pick('#gR', 10); await advance(); await page.click('#gSave');
  ck('Dips set saved with grip null', !!(await waitFor(async () => (await dbSets()).some((x) => x.grip === null && +x.reps === 10))));

  console.log('[5] Progress charts one grip at a time');
  await page.keyboard.press('Escape');
  await sheetGone();
  await page.$eval('[data-tab="progress"]', (b) => b.click());
  await waitFor(() => page.$(`.pg-row[data-ex="${pu.id}"]`));
  ck('Progress shows sets logged this session (no reload)', !!(await page.$(`.pg-row[data-ex="${pu.id}"]`)));
  await page.$eval(`.pg-row[data-ex="${pu.id}"]`, (b) => b.click());
  await waitFor(() => page.$('#exChart svg'));
  await sleep(450);
  const varBtns = await page.$$eval('#exVar [data-g]', (els) => els.map((e) => `${e.textContent}${e.classList.contains('on') ? '*' : ''}`));
  ck('picker lists the grips used; latest set\'s grip is picked', varBtns.join('|') === 'Biceps grip|Open grip|Open biceps grip*');
  await page.$eval('#exVar [data-g="0"]', (b) => b.click());
  await sleep(300);
  const bt = await page.$eval('.sheet', (el) => el.innerText);
  ck('Biceps grip view shows only biceps-grip sets', /Best since December 1 · Biceps grip/i.test(bt) && bt.includes('BW × 7 · Biceps') && !bt.includes('BW × 6 · Open'));
  await page.screenshot({ path: `${SHOTS}/7-progress-grip.png` });

  console.log('[6] Push / Pull / Legs tabs');
  await page.keyboard.press('Escape');
  await sheetGone();
  await page.$eval('[data-tab="gym"]', (b) => b.click());
  await waitFor(() => page.$('#view-gym .split-tabs'));
  const tabsNow = () => page.$$eval('#view-gym .split-tabs [data-split]', (els) => els.map((e) => `${e.textContent}${e.classList.contains('on') ? '*' : ''}`).join('|'));
  const listNames = () => page.$$eval('#view-gym .exrow .n', (els) => els.map((e) => e.textContent));
  // The last exercise added (Dips) picked the tab: Push. Tap Pull to check the filter.
  ck('tabs show; on Push after adding Dips', (await tabsNow()) === 'Push*|Pull|Legs');
  await page.$eval('#view-gym [data-split="pull"]', (b) => b.click());
  await sleep(200);
  let names = await listNames();
  ck('Pull tab lists pull exercises only', names.includes('Pull-ups') && names.includes('Barbell Curl') && !names.includes('Bench Press') && !names.includes('Dips'));
  await page.$eval('#view-gym [data-split="push"]', (b) => b.click());
  await sleep(200);
  names = await listNames();
  ck('Push tab: Bench Press + Dips', (await tabsNow()) === 'Push*|Pull|Legs' && names.includes('Bench Press') && names.includes('Dips') && !names.includes('Pull-ups'));
  await page.$eval('#view-gym [data-split="legs"]', (b) => b.click());
  await sleep(200);
  ck('empty Legs tab says so', (await text('#view-gym .exlist')).includes('No Legs exercises yet'));
  await page.$eval('#view-gym .split-tabs', (el) => el.scrollIntoView({ block: 'center' })); await sleep(300); await shot('8-ppl-tabs');
  await page.$eval('[data-act="addex"]', (b) => b.click()); await page.waitForSelector('#aName'); await sleep(300);
  await page.type('#aName', 'Farmer Walk');
  const aSplit = () => page.$$eval('#aSplit [data-split]', (els) => els.filter((e) => e.classList.contains('on')).map((e) => e.dataset.split).join(','));
  ck('unknown name → no group picked', (await aSplit()) === '');
  await page.click('#aSave');
  ck('asks "Pick Push, Pull or Legs"', !!(await waitFor(async () => (await text('#aHint')) === 'Pick Push, Pull or Legs')));
  await page.click('#aSplit [data-split="pull"]');
  await page.click('#aSave');
  ck('Farmer Walk saved with split pull', !!(await waitFor(async () => (await q('gym_exercises')).some((e) => e.name === 'Farmer Walk' && e.split === 'pull'))));
  await sheetUp('#gSave'); await sleep(300);
  await page.keyboard.press('Escape'); await sheetGone();
  ck('list switched to Pull and shows it', (await tabsNow()) === 'Push|Pull*|Legs' && (await listNames()).includes('Farmer Walk'));
  await page.$eval('[data-act="addex"]', (b) => b.click()); await page.waitForSelector('#aName'); await sleep(300);
  await page.type('#aName', 'Leg Extension');
  ck('typing "Leg Extension" lights Legs', (await aSplit()) === 'legs');
  await page.click('#aSave');
  ck('saved with split null (from the name)', !!(await waitFor(async () => (await q('gym_exercises')).some((e) => e.name === 'Leg Extension' && e.split === null))));
  await sheetUp('#gSave'); await sleep(300);
  await page.click('#gRename');
  await waitFor(() => page.$('#rSplit'));
  await sleep(300);
  ck('Edit exercise shows Legs picked', (await page.$$eval('#rSplit [data-split].on', (els) => els.map((e) => e.dataset.split).join(','))) === 'legs');
  await page.click('#rSplit [data-split="push"]');
  await page.click('#rSave');
  ck('moved to Push (split saved)', !!(await waitFor(async () => (await q('gym_exercises')).some((e) => e.name === 'Leg Extension' && e.split === 'push'))));
  await sheetGone();
  ck('list now on Push with it', (await tabsNow()) === 'Push*|Pull|Legs' && (await listNames()).includes('Leg Extension'));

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
  console.log(`\nGYM GRIP: ${pass} passed, ${fail} failed   (screenshots: ${SHOTS})`);
  process.exit(fail ? 1 : 0);
}
