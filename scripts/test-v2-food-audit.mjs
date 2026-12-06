// Food audit 2026-12-06: browser repros for the bugs found in the audit (docs/audit-2026-12-06/REPORT.md).
// Same set-up as test-v2-food.mjs: static server + headless Chrome at 393x852 + a throwaway Supabase user,
// with the AI server answered by canned responses in the shapes physiq-api sends (after the audit's server patch).
// Usage: node scripts/test-v2-food-audit.mjs      Screenshots go to /tmp/physiq-v2-shots/food-audit/
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { PROJECT_URL, getApiKeys, sql } from './sb.mjs';

const require = createRequire('/opt/homebrew/lib/node_modules/');
const puppeteer = require('puppeteer');
const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = '/tmp/physiq-v2-shots/food-audit';
const PORT = 8766;
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png' };
mkdirSync(SHOTS, { recursive: true });

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = join(APP_DIR, p);
  if (!f.startsWith(APP_DIR) || !existsSync(f)) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'text/plain', 'Cache-Control': 'no-store' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(PORT, r));
const URL = `http://localhost:${PORT}/`;

let pass = 0; let fail = 0;
const ck = (name, ok, detail) => { if (ok) { pass++; console.log('  ✓', name); } else { fail++; console.error('  ✗', name, detail === undefined ? '' : `\n      got: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 12000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch { /* keep trying */ }
    await sleep(250);
  }
  return null;
}
const near = (a, b, t = 0.05) => Math.abs(Number(a) - b) <= t;

const { anon, serviceRole } = await getApiKeys();
const ts = Date.now();
const email = `physiq-v2-audit-${ts}@example.com`;
const password = `Test!${ts}`;
let uid;
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = localDay();
const db = (q) => sql(q);

// ---------- foods ----------
const EGG_ID = '11111111-1111-4111-8111-111111111111'; // saved USDA generic, as Ryan's was on the morning of 12-6
const OLD_ID = '22222222-2222-4222-8222-222222222222'; // a food whose numbers changed after a meal was logged with it
const MILK_ID = '33333333-3333-4333-8333-333333333333';
const BOB = { name: 'Liquid egg whites', brand: 'Bob Evans', state: 'na', source: 'label', fdc_id: null, basis: '100g', kcal: (25 * 100) / 46, protein: (5 * 100) / 46, carbs: 0, fat: 0, serving_g: 46, serving_label: '3 Tbsp (46g)' };
const F = {
  chicken: { name: 'Chicken breast', brand: null, state: 'cooked', source: 'usda', fdc_id: 171534, basis: '100g', kcal: 165, protein: 31, carbs: 0, fat: 3.6, serving_g: null, serving_label: null },
  rice: { name: 'White rice', brand: null, state: 'cooked', source: 'usda', fdc_id: 168878, basis: '100g', kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, serving_g: null, serving_label: null },
  milkLabel: { name: '1% Lowfat Milk', brand: 'Lucerne', state: 'na', source: 'label', fdc_id: null, basis: '100g', kcal: (110 * 100) / 240, protein: (8 * 100) / 240, carbs: (13 * 100) / 240, fat: (2.5 * 100) / 240, serving_g: 240, serving_label: '1 cup (240mL)' },
};
F.chickenLabel = { name: 'Chicken Breast', brand: 'Foster Farms', state: 'na', source: 'label', fdc_id: null, basis: '100g', kcal: (110 * 100) / 112, protein: (25 * 100) / 112, carbs: 0, fat: (1 * 100) / 112, serving_g: 112, serving_label: '4 oz (112g)' };
let pairs = 0;
const usdaItem =(name, food, qty, o = {}) => ({ name, state: food.state, assumed_state: false, qty, unit: 'g', grams: qty, estimate: false, match: { kind: 'usda', fdc_id: food.fdc_id, description: food.name, food }, ...o });

function canned(req, body) {
  const u = new globalThis.URL(req.url());
  if (u.pathname === '/api/health') return { ok: true, version: 'test' };
  if (u.pathname === '/api/food/photo') {
    const c = body.caption;
    if (c === 'plate') return { kind: 'plate', heard: 'A plate of chicken and rice', items: [usdaItem('Chicken breast', F.chicken, 150, { estimate: true }), usdaItem('White rice', F.rice, 180, { estimate: true })] };
    // 12-6: carton of Bob Evans egg whites on the scale, label in view, display -81.7 g. The label wins; food_id names the saved food it replaces.
    if (c === 'eggs') return { kind: 'scale', heard: 'Scale shows -81.7 g; label: 3 Tbsp (46g), 25 cal, 5 g protein', items: [{ name: 'egg whites', state: 'na', assumed_state: false, estimate: false, qty: 81.7, unit: 'g', grams: 81.7, match: { kind: 'label', food: BOB, food_id: EGG_ID } }] };
    if (c === 'zero') return { kind: 'scale', heard: 'Scale shows 0.0 g', items: [usdaItem('Chicken breast', F.chicken, 0)] };
    if (c === 'milk label') return { kind: 'label', heard: 'Milk label', label: { food: F.milkLabel, servings_per_container: 8, food_id: MILK_ID } };
    if (c === 'pair') { // two photos in one go: the chicken on the scale, and the label of its pack
      pairs += 1;
      return pairs % 2 ? { kind: 'scale', heard: 'Scale shows 200 g', items: [usdaItem('Chicken breast', F.chicken, 200)] }
        : { kind: 'label', heard: 'Chicken label', label: { food: F.chickenLabel, servings_per_container: 4 } };
    }
    return { kind: 'unknown' };
  }
  return null;
}

const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
const VIEWPORT = { width: 393, height: 852, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const errors = [];

try {
  console.log('[1] Throwaway user with three saved foods and one older meal');
  const c = await fetch(`${PROJECT_URL}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) });
  uid = (await c.json()).id;
  const tok = await (await fetch(`${PROJECT_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  const session = { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: tok.expires_at, expires_in: tok.expires_in, token_type: 'bearer', user: tok.user };
  await db(`insert into user_goals(user_id,calories,protein,carbs,fat,gym_goal) values('${uid}',3250,195,415,90,3);
    insert into foods(id,user_id,name,state,source,fdc_id,basis,kcal,protein,carbs,fat,serving_g,serving_label,use_count,last_qty,last_unit,last_used_at) values
      ('${EGG_ID}','${uid}','Egg white','na','usda',172183,'100g',52,10.9,0.73,0.17,33,'1 large white',3,5,'serving',now()),
      ('${OLD_ID}','${uid}','Granola','na','label',null,'100g',500,10,60,20,50,'1/2 cup (50g)',1,2,'serving',now() - interval '1 day'),
      ('${MILK_ID}','${uid}','1% milk','na','usda',746772,'100g',43,3.4,5.2,1,null,null,0,null,null,null);
    -- logged when Granola was 400 cal / 100 g with a 30 g serving: 2 servings = 60 g = 240 cal, 6 P
    insert into food_log(user_id,day,logged_at,meal_id,food_id,name,state,qty,unit,grams,kcal,protein,carbs,fat,source,input_kind) values
      ('${uid}','${TODAY}',now() - interval '1 minute',gen_random_uuid(),'${OLD_ID}','Granola','na',2,'serving',60,240,6,36,9,'my_foods','tap');`);

  const page = await browser.newPage();
  await page.setViewport(VIEWPORT);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const cdp = await page.createCDPSession();
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await page.setRequestInterception(true);
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith('https://physiq-api.vercel.app')) {
      if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS });
      let body = {};
      try { body = req.postData() ? JSON.parse(req.postData()) : {}; } catch { /* none */ }
      const out = canned(req, body);
      return req.respond({ status: out ? 200 : 404, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(out || { error: 'not found' }) });
    }
    return req.continue();
  });
  await page.evaluateOnNewDocument((k, v) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, 'sb-physiq-session', JSON.stringify(session));

  const click = (sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error(`no ${s}`); el.click(); }, sel);
  const clickText = (sel, t) => page.evaluate((s, tx) => { const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim().includes(tx)); if (!el) throw new Error(`no ${s} with ${tx}`); el.click(); }, sel, t);
  const setVal = (sel, v) => page.evaluate((s, val) => { const el = document.querySelector(s); el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, sel, v);
  const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => '');
  const val = (sel) => page.$eval(sel, (e) => e.value).catch(() => null);
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
  const openPlus = async () => { await click('#plusBtn'); await page.waitForSelector('#fdText'); await sleep(350); };
  const confirmOpen = () => waitFor(() => page.$('#fdSave'));
  const closeAllSheets = async () => { for (let i = 0; i < 4; i++) { await page.keyboard.press('Escape'); await sleep(300); } };
  const dbFood = (where = '') => db(`select * from food_log where user_id='${uid}' ${where} order by created_at, name`);
  const dbFoods = (where = '') => db(`select * from foods where user_id='${uid}' ${where} order by created_at, name`);
  const bigPng = join('/tmp', `physiq-food-audit-${ts}.png`);
  await page.goto(`${URL}#food`, { waitUntil: 'networkidle2' });
  await waitFor(() => page.$('#view-food .fd-panel'));
  await waitFor(async () => (await text('#view-food')).includes('Granola'));
  const dataUrl = await page.evaluate(() => { const cv = document.createElement('canvas'); cv.width = 800; cv.height = 600; const x = cv.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 800, 600); return cv.toDataURL('image/png'); });
  writeFileSync(bigPng, Buffer.from(dataUrl.split(',')[1], 'base64'));
  const sendPhoto = async (caption) => {
    await openPlus();
    await setVal('#fdText', caption);
    const [chooser] = await Promise.all([page.waitForFileChooser(), click('#fdCam')]);
    await chooser.accept([bigPng]);
  };

  console.log('[2] A plate photo on its own reaches the Check sheet');
  await sendPhoto('plate');
  await confirmOpen();
  ck('plate photo: two ESTIMATE lines, not "I could not tell what that photo shows"', (await text('.fd-items')).match(/ESTIMATE/g)?.length === 2, await text('.sheet-body'));
  await closeAllSheets();

  console.log('[3] 12-6: egg whites on the scale with the carton label in view');
  await sendPhoto('eggs');
  await confirmOpen();
  let line = await text('.fd-items');
  ck('line is tagged LABEL at 81.7 g (44 cal · 9 P)', line.includes('LABEL') && line.includes('81.7 g') && line.includes('44 cal') && line.includes('9 P'), line);
  ck('line says it updates the saved food', /updates your saved egg white/i.test(line), line);
  await click('[data-change="0"]');
  await page.waitForSelector('#fdQty');
  await sleep(300);
  ck('amount sheet: 1 serving = 3 Tbsp (46g) · 25 cal · 5 P', (await text('.sheet-layer:last-child .hint')).includes('1 serving = 3 Tbsp (46g) · 25 cal · 5 P'), await text('.sheet-layer:last-child .hint'));
  await click('#fdUnit [data-u="serving"]');
  ck('switch to servings: 81.7 g shows as 1.78 servings', (await val('#fdQty')) === '1.78', await val('#fdQty'));
  await click('#fdUnit [data-u="g"]');
  ck('switch back to grams: still 81.7 (not 81.9 or 82.8)', (await val('#fdQty')) === '81.7', await val('#fdQty'));
  await click('#fdUnit [data-u="serving"]');
  await setVal('#fdQty', '4');
  ck('4 servings = 100 cal · 20 P (4 x the label, not 69 cal · 14 P)', (await text('#fdPrev')).includes('100 cal') && (await text('#fdPrev')).includes('20 P'), await text('#fdPrev'));
  await shot('01-egg-whites-4-servings');
  // a minus sign, a blank and a slipped decimal are never an amount
  await setVal('#fdQty', '-81.7');
  ck('"-81.7" typed: nothing to save', await page.$eval('#fdEdSave', (b) => b.disabled));
  await setVal('#fdQty', '81700');
  ck('an impossible amount (81,700 servings) is refused', await page.$eval('#fdEdSave', (b) => b.disabled) && /too much|check/i.test(await text('#fdPrev')), await text('#fdPrev'));
  await setVal('#fdQty', '4');
  await click('#fdEdSave');
  await sleep(350);
  await click('#fdSave');
  const eggLog = await waitFor(async () => { const r = await dbFood(`and input_kind='scale_photo'`); return r.length ? r : null; });
  ck('logged: 4 servings, 184 g, 100 cal, 20 P, source label', eggLog && eggLog.length === 1 && near(eggLog[0].qty, 4) && near(eggLog[0].grams, 184) && near(eggLog[0].kcal, 100) && near(eggLog[0].protein, 20) && eggLog[0].source === 'label', eggLog);
  const eggFood = await waitFor(async () => { const r = await dbFoods(`and id='${EGG_ID}'`); return r[0] && r[0].source === 'label' ? r[0] : null; });
  ck('saved food updated in place to the label (Bob Evans, 3 Tbsp (46g), 54.3 cal / 100 g)', eggFood && eggFood.brand === 'Bob Evans' && near(eggFood.serving_g, 46) && eggFood.serving_label === '3 Tbsp (46g)' && near(eggFood.kcal, 54.35) && eggFood.fdc_id === null && eggFood.name === 'Egg white', eggFood);
  ck('logged row points at that saved food', eggLog && eggLog[0].food_id === EGG_ID);
  ck('no second egg-white food was made', (await dbFoods(`and name ilike '%egg%'`)).length === 1, (await dbFoods(`and name ilike '%egg%'`)).map((f) => f.name));
  await sleep(600);
  await closeAllSheets();
  // next tap on the chip: the label serving
  await openPlus();
  await clickText('.fd-chip', 'Egg white');
  await page.waitForSelector('#fdQty');
  await sleep(300);
  ck('next tap on the chip opens at the label serving (4 servings · 100 cal · 20 P)', (await val('#fdQty')) === '4' && (await text('#fdPrev')).includes('100 cal') && (await text('#fdPrev')).includes('20 P'), [await val('#fdQty'), await text('#fdPrev')]);

  console.log('[4] Log it tapped twice');
  const before = (await dbFoods(`and id='${EGG_ID}'`))[0].use_count;
  await page.evaluate(() => { const b = document.getElementById('fdEdSave'); b.click(); b.click(); });
  await waitFor(async () => (await dbFood(`and input_kind='tap' and name='Egg white'`)).length >= 1);
  await sleep(1500);
  const taps = await dbFood(`and input_kind='tap' and name='Egg white'`);
  ck('double tap on Log it: one row, counted once', taps.length === 1 && (await dbFoods(`and id='${EGG_ID}'`))[0].use_count === before + 1, [taps.length, before, (await dbFoods(`and id='${EGG_ID}'`))[0].use_count]);
  await closeAllSheets();

  console.log('[5] A scale that reads 0');
  await sendPhoto('zero');
  await confirmOpen();
  ck('0 g asks "How much?"', (await text('.fd-items')).includes('How much?'), await text('.fd-items'));
  await click('#fdSave');
  await sleep(500);
  ck('Save is blocked until he says how much', !!(await page.$('#fdSave')) && /how much/i.test(await text('#toasts')), await text('#toasts'));
  await closeAllSheets();

  console.log('[6] A label photo of a food he already has saved from the plain list');
  await sendPhoto('milk label');
  await page.waitForSelector('#lbName', { timeout: 10000 });
  await sleep(300);
  ck('label sheet keeps his own name for it and says it updates the saved food', (await val('#lbName')) === '1% milk' && /updates your saved/i.test(await text('.sheet-layer:last-child .sheet-body')), [await val('#lbName'), await text('#lbHint')]);
  await click('#lbSave');
  const milk = await waitFor(async () => { const r = await dbFoods(`and id='${MILK_ID}'`); return r[0] && r[0].source === 'label' ? r[0] : null; });
  ck('saved 1% milk now carries the label (1 cup (240mL), 110 cal a cup)', milk && milk.serving_label === '1 cup (240mL)' && near((milk.kcal * 240) / 100, 110) && milk.brand === 'Lucerne', milk);
  ck('still one milk in My foods', (await dbFoods(`and name ilike '%milk%'`)).length === 1, (await dbFoods(`and name ilike '%milk%'`)).map((f) => f.name));
  await sleep(600);
  await closeAllSheets();

  console.log('[7] A meal logged before its saved food changed');
  await page.evaluate(() => window.scrollTo(0, 0));
  const card = await page.evaluate(() => [...document.querySelectorAll('.fd-meal')].find((e) => e.textContent.includes('Granola')).innerText);
  ck('meal card shows what was logged: 2 servings (60 g), 240 cal', card.includes('2 servings (60 g)') && card.includes('240 cal'), card);
  await clickText('.fd-meal', 'Granola');
  await page.waitForSelector('[data-edit]');
  await sleep(350);
  await clickText('[data-edit]', 'Granola');
  await page.waitForSelector('#fdQty');
  await sleep(350);
  ck('editing it starts from its own numbers (240 cal, not 500)', (await text('#fdPrev')).includes('240 cal'), await text('#fdPrev'));
  await setVal('#fdQty', '3');
  await click('#fdEdSave');
  const gr = await waitFor(async () => { const r = await dbFood(`and name='Granola'`); return r[0] && Number(r[0].qty) === 3 ? r[0] : null; });
  ck('3 servings of the same granola = 360 cal, 90 g', gr && near(gr.kcal, 360) && near(gr.grams, 90) && near(gr.protein, 9), gr);
  await closeAllSheets();

  console.log('[8] My foods editor: "Per 100 g / Per serving" switch');
  await click('[data-act="settings"]');
  await page.waitForSelector('#sFoods .fd-mf');
  await clickText('#sFoods .fd-mf', 'Egg white');
  await page.waitForSelector('#efKcal');
  await sleep(350);
  ck('opens per serving, as printed (25 cal, 5 P)', (await val('#efKcal')) === '25' && (await val('#efPro')) === '5', [await val('#efKcal'), await val('#efPro')]);
  await clickText('#efBasis button', 'Per 100 g');
  ck('switching to per 100 g converts the boxes (54.35 cal, 10.87 P)', (await val('#efKcal')) === '54.35' && (await val('#efPro')) === '10.87', [await val('#efKcal'), await val('#efPro')]);
  await click('#efSave');
  await sleep(1500);
  const after = (await dbFoods(`and id='${EGG_ID}'`))[0];
  ck('saving after the switch leaves the food as it was (54.3 cal / 100 g, not 25)', near(after.kcal, 54.35, 0.01) && near(after.protein, 10.87, 0.01) && near(after.serving_g, 46), after);
  await closeAllSheets();

  console.log('[9] A refresh from the server does not double a row (ids that start with 0 or 1)');
  await db(`insert into food_log(id,user_id,day,logged_at,meal_id,name,state,qty,unit,grams,kcal,protein,carbs,fat,source,input_kind) values
    ('0fc9e918-0000-4000-8000-000000000001','${uid}','${TODAY}',now(),gen_random_uuid(),'Zero-id toast','na',1,'serving',30,111,3,20,1,'manual','manual'),
    ('1c360ccc-0000-4000-8000-000000000002','${uid}','${TODAY}',now(),gen_random_uuid(),'One-id jam','na',1,'serving',20,50,0,13,0,'manual','manual');`);
  for (let i = 0; i < 3; i++) { await page.evaluate(async () => (await import('./js/store.js')).store.reconcile()); await sleep(300); }
  const sum = Math.round((await db(`select coalesce(sum(kcal),0) s from food_log where user_id='${uid}' and day='${TODAY}'`))[0].s);
  const shown = Number((await text('#view-food .fd-cal')).replace(/of.*$/, '').replace(/[^0-9]/g, ''));
  const local = await page.evaluate(async () => (await import('./js/store.js')).store.all('food_log').filter((r) => r.name === 'Zero-id toast' || r.name === 'One-id jam').length);
  ck(`after three refreshes the panel equals the sum of the entries (${sum} cal)`, shown === sum, shown);
  ck('each of the two rows is on the phone once', local === 2, local);
  await page.evaluate(() => window.scrollTo(0, 0));
  await clickText('.fd-meal', 'Zero-id toast');
  await page.waitForSelector('[data-del]');
  await sleep(300);
  ck('its meal sheet lists it once', (await page.$$('.sheet-layer:last-child [data-del]')).length === 1, (await page.$$('.sheet-layer:last-child [data-del]')).length);
  await closeAllSheets();

  console.log('[10] Two photos in one go: the food on the scale and its label');
  await openPlus();
  await setVal('#fdText', 'pair');
  { const [chooser] = await Promise.all([page.waitForFileChooser(), click('#fdCam')]); await chooser.accept([bigPng, bigPng]); }
  await confirmOpen();
  line = await text('.fd-items');
  ck('one line, not two: 200 g at the label numbers (196 cal · 45 P), tagged LABEL', (await page.$$('.fd-items .fd-item')).length === 1 && line.includes('LABEL') && line.includes('200 g') && line.includes('196 cal') && line.includes('45 P'), line);
  await click('#fdSave');
  const pair = await waitFor(async () => { const r = await dbFood(`and name ilike 'chicken%'`); return r.length ? r : null; });
  await sleep(1200);
  ck('one row logged (196 cal), not the weighed chicken plus "1 serving" of the label', pair && (await dbFood(`and name ilike 'chicken%'`)).length === 1 && near(pair[0].kcal, 196.4, 0.1), pair && pair.map((r) => [r.name, r.qty, r.unit, r.kcal]));
  await closeAllSheets();

  const real = errors.filter((e) => !/favicon|net::ERR|Failed to load resource/i.test(e));
  if (real.length) console.log('    page errors:', real);
  ck('no page errors', real.length === 0);
} catch (e) {
  fail++; console.error('\nFATAL:', e.stack || e.message);
} finally {
  await browser.close();
  server.close();
  if (uid) {
    const tables = ['food_log', 'foods', 'fasts', 'target_history', 'weight_entries', 'user_goals', 'app_errors'];
    for (const t of tables) await db(`delete from ${t} where user_id='${uid}';`).catch(() => {});
    await fetch(`${PROJECT_URL}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` } });
  }
  console.log(`\nV2 FOOD AUDIT: ${pass} passed, ${fail} failed   (screenshots: ${SHOTS})`);
  process.exit(fail ? 1 : 0);
}
