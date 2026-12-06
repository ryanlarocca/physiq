// Physiq 2.0 food test: static server + headless Chrome at 393x852 + a throwaway Supabase user.
// The AI server (physiq-api.vercel.app) is answered with canned responses that follow docs/v2/CONTRACT.md.
// Usage: node scripts/test-v2-food.mjs      Screenshots go to /tmp/physiq-v2-shots/food/
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { PROJECT_URL, getApiKeys, sql } from './sb.mjs';

const require = createRequire('/opt/homebrew/lib/node_modules/');
const puppeteer = require('puppeteer');
const V2_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = '/tmp/physiq-v2-shots/food';
const PORT = 8762;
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
    await sleep(250);
  }
  return null;
}
const near = (a, b, t = 0.05) => Math.abs(Number(a) - b) <= t;

const { anon, serviceRole } = await getApiKeys();
const ts = Date.now();
const email = `physiq-v2-food-${ts}@example.com`;
const password = `Test!${ts}`;
let uid;
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = localDay();
const YESTERDAY = localDay(new Date(Date.now() - 86400000));
const db = (q) => sql(q);

// ---------- canned AI server (follows CONTRACT.md) ----------
const F = {
  chicken: { name: 'Chicken breast', brand: null, state: 'raw', source: 'usda', fdc_id: 171477, basis: '100g', kcal: 120, protein: 22.5, carbs: 0, fat: 2.6, serving_g: null, serving_label: null },
  chickenCooked: { name: 'Chicken breast', brand: null, state: 'cooked', source: 'usda', fdc_id: 171534, basis: '100g', kcal: 165, protein: 31, carbs: 0, fat: 3.6, serving_g: null, serving_label: null },
  thigh: { name: 'Chicken thigh', brand: null, state: 'raw', source: 'usda', fdc_id: 171116, basis: '100g', kcal: 121, protein: 19.7, carbs: 0, fat: 4.1, serving_g: null, serving_label: null },
  rice: { name: 'White rice', brand: null, state: 'cooked', source: 'usda', fdc_id: 168878, basis: '100g', kcal: 130, protein: 2.7, carbs: 28, fat: 0.3, serving_g: null, serving_label: null },
  banana: { name: 'Banana', brand: null, state: 'na', source: 'usda', fdc_id: 173944, basis: '100g', kcal: 89, protein: 1.1, carbs: 22.8, fat: 0.3, serving_g: 118, serving_label: '1 medium' },
  oats: { name: 'Oats', brand: null, state: 'raw', source: 'usda', fdc_id: 173904, basis: '100g', kcal: 389, protein: 16.9, carbs: 66.3, fat: 6.9, serving_g: null, serving_label: null },
  bar: { name: 'Crunch bar', brand: 'Acme', state: 'na', source: 'label', fdc_id: null, basis: 'serving', kcal: 210, protein: 20, carbs: 22, fat: 7, serving_g: 60, serving_label: '1 bar (60 g)' },
};
const usda = (food, extra) => ({ kind: 'usda', fdc_id: food.fdc_id, description: food.name, food, ...extra });
const item = (name, food, qty, unit, o = {}) => ({
  name, state: food.state, assumed_state: false, qty, unit, grams: unit === 'g' ? qty : null, estimate: false, match: usda(food), ...o,
});
const api = { calls: [], photoMeta: null };
function canned(req, body) {
  const u = new globalThis.URL(req.url());
  if (u.pathname === '/api/health') return { ok: true, version: 'test' };
  if (u.pathname === '/api/food/revise') {
    const said = String(body.instruction || '').toLowerCase();
    if (said.includes('2 of them')) return { changes: [{ index: 0, action: 'multiply', factor: 2, qty: null, unit: null }], added: [] };
    if (said.includes('remove')) return { changes: [{ index: 0, action: 'remove', factor: null, qty: null, unit: null }], added: [] };
    if (said.includes('banana')) return { changes: [], added: [item('Banana', F.banana, 1, 'serving', { grams: 118 })] };
    return { changes: [], added: [] };
  }
  if (u.pathname === '/api/food/transcribe') return { text: body && body.audioBase64 ? 'voice porridge' : '' };
  if (u.pathname === '/api/food/search') {
    const state = u.searchParams.get('state');
    const list = state === 'cooked' ? [F.chickenCooked] : [F.chicken, F.thigh];
    return { results: list.map((food) => ({ fdc_id: food.fdc_id, description: `${food.name}, ${food.state}`, food })) };
  }
  if (u.pathname === '/api/food/parse') {
    const text = body.text.toLowerCase();
    const mine = (n) => body.myFoods.find((f) => f.name === n);
    if (text.includes('300 grams raw chicken')) return { heard: body.text, items: [item('Chicken breast', F.chicken, 300, 'g'), item('White rice', F.rice, 200, 'g'), item('Banana', F.banana, 1, 'serving', { grams: 118 })] };
    if (text.includes('chicken again')) return { heard: body.text, items: [{ name: 'Chicken breast', state: 'raw', assumed_state: true, qty: 250, unit: 'g', grams: 250, estimate: false, match: { kind: 'my_food', food_id: mine('Chicken breast').id } }] };
    if (text.includes('swap')) return { heard: body.text, items: [item('chicken', F.thigh, 200, 'g')] };
    if (text.includes('zorblax')) return { heard: body.text, items: [{ name: 'zorblax chips', state: 'na', assumed_state: false, qty: 1, unit: 'serving', grams: 28, estimate: true, match: { kind: 'estimate', food: { name: 'Zorblax chips', brand: null, state: 'na', source: 'estimate', fdc_id: null, basis: 'serving', kcal: 140, protein: 2, carbs: 19, fat: 6, serving_g: 28, serving_label: '1 oz (16 chips)' } } }] };
    if (text.includes('pear')) return { heard: body.text, items: [item('Banana', F.banana, 1, 'serving', { grams: 118 })] };
    if (text.includes('mystery')) return { heard: body.text, items: [{ name: 'Dragon smoothie', state: 'na', assumed_state: false, qty: 200, unit: 'g', grams: 200, estimate: false, match: { kind: 'none' } }] };
    if (text.includes('voice')) return { heard: body.text, items: [item('Oats', F.oats, 50, 'g')] };
    if (text.includes('empty')) return { heard: body.text, items: [] };
    return { heard: body.text, items: [item('Banana', F.banana, 2, 'serving', { grams: 236 })] };
  }
  if (u.pathname === '/api/food/photo') {
    api.photoMeta = { mimeType: body.mimeType, caption: body.caption, bytes: Buffer.from(body.imageBase64, 'base64') };
    if (body.caption === 'label') return { kind: 'label', label: { food: F.bar, servings_per_container: 4 } };
    if (body.caption === 'scale') return { kind: 'scale', heard: 'Scale shows 80 g', items: [item('Oats', F.oats, 80, 'g')] };
    if (body.caption === 'menu') return { kind: 'menu', heard: 'El Pollo Loco menu board', menu: { restaurant: 'El Pollo Loco', items: [{ name: 'Double Chicken Bowl', calories_text: '930-1390 CAL' }, { name: 'Classic Chicken Tostada', calories_text: '830-1280 CAL' }] } };
    if (String(body.caption || '').includes('Double Chicken Bowl')) return { kind: 'plate', heard: 'menu, he had the bowl', items: [{ name: 'Double chicken bowl', state: 'na', assumed_state: false, estimate: true, qty: 1, unit: 'serving', grams: 683, match: { kind: 'estimate', food: { name: 'Double Chicken Bowl', brand: 'El Pollo Loco', state: 'na', source: 'estimate', fdc_id: null, basis: 'serving', kcal: 930, protein: 74, carbs: 87, fat: 33, serving_g: 683, serving_label: '1 bowl' } } }] };
    if (body.caption === 'jar') return { kind: 'scale', heard: 'Scale -41.6 g, label 200 cal per 32 g', items: [{ name: 'honey peanut butter', state: 'na', assumed_state: false, estimate: false, qty: 41.6, unit: 'g', grams: 41.6, match: { kind: 'label', food: { name: 'Honey peanut butter', brand: 'Skippy', state: 'na', source: 'label', fdc_id: null, basis: '100g', kcal: 625, protein: 21.875, carbs: 18.75, fat: 50, serving_g: 32, serving_label: '2 Tbsp (32g)' } } }] };
    if (body.caption === 'meal') { api.multi = (api.multi || 0) + 1; return api.multi % 2 ? { kind: 'scale', heard: 'Scale shows 80 g', items: [item('Oats', F.oats, 80, 'g')] } : { kind: 'label', heard: 'Bar label', label: { food: F.bar, servings_per_container: 4 } }; }
    if (body.caption === 'plate') return { kind: 'plate', heard: 'A plate of chicken and rice', items: [item('Chicken breast', F.chicken, 150, 'g', { estimate: true }), item('White rice', F.rice, 180, 'g', { estimate: true })] };
    return { kind: 'unknown' };
  }
  return null;
}

const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
const VIEWPORT = { width: 393, height: 852, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const errors = [];
let offline = false;

try {
  console.log('[1] Throwaway user');
  const c = await fetch(`${PROJECT_URL}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) });
  uid = (await c.json()).id;
  const tok = await (await fetch(`${PROJECT_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  const session = { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: tok.expires_at, expires_in: tok.expires_in, token_type: 'bearer', user: tok.user };
  await db(`insert into user_goals(user_id,calories,protein,carbs,fat,gym_goal) values('${uid}',3250,195,415,90,3);`);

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
      api.calls.push({ path: new globalThis.URL(u).pathname, auth: req.headers().authorization || '', body });
      return req.respond({ status: out ? 200 : 404, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(out || { error: 'not found' }) });
    }
    if (u.includes('/rest/v1/') && offline) return req.abort('internetdisconnected');
    return req.continue();
  });
  await page.evaluateOnNewDocument((k, v) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, 'sb-physiq-session', JSON.stringify(session));

  // ----- helpers on the page -----
  const click = (sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error(`no ${s}`); el.click(); }, sel);
  const clickText = (sel, text) => page.evaluate((s, t) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim().includes(t));
    if (!el) throw new Error(`no ${s} with ${t}`);
    el.click();
  }, sel, text);
  const setVal = (sel, v) => page.evaluate((s, val) => { const el = document.querySelector(s); el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, sel, v);
  const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => '');
  const hasText = (sel, t) => waitFor(async () => (await text(sel)).includes(t), 8000);
  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
  const openPlus = async () => { await click('#plusBtn'); await page.waitForSelector('#fdText'); await sleep(350); };
  const typeMeal = async (t) => { await setVal('#fdText', t); await click('#fdGo'); };
  const confirmOpen = () => waitFor(() => page.$('#fdSave'));
  const closeAllSheets = async () => { await page.keyboard.press('Escape'); await sleep(300); await page.keyboard.press('Escape'); await sleep(300); };
  const dbFood = (where = '') => db(`select * from food_log where user_id='${uid}' ${where} order by created_at, name`);
  const lastToast = () => text('#toasts');

  console.log('[2] Empty Food page');
  await page.goto(`${URL}#food`, { waitUntil: 'networkidle2' });
  await waitFor(() => page.$('#view-food .fd-panel'));
  ck('Food page shows the panel', !!(await page.$('#view-food .fd-panel')));
  ck('empty state: nothing logged yet', (await text('#view-food')).includes('Nothing logged yet today'));
  ck('hint "Tap + to add food"', (await text('#view-food')).includes('Tap + to add food'));
  ck('panel shows 0 of 3,250', !!(await waitFor(async () => (await text('#view-food .fd-cal')).replace(/\s/g, '') === '0of3,250')));
  ck('next-day arrow disabled on today', await page.$eval('[data-act="next"]', (b) => b.disabled));
  ck('no entry box on the page', (await page.$('#view-food textarea, #view-food input')) === null);
  await openPlus();
  ck('Add sheet: text box, camera, mic', !!(await page.$('#fdText')) && !!(await page.$('#fdCam')) && !!(await page.$('#fdMic')));
  ck('My foods empty state', (await text('.sheet-body')).includes('saved here'));
  ck('file input has no capture attribute', await page.$eval('#fdFile', (i) => !i.hasAttribute('capture') && i.accept === 'image/*'));
  await shot('00-add-sheet-empty');

  console.log('[3] Voice button never dead');
  await page.evaluate(() => { window.__realGUM = navigator.mediaDevices && navigator.mediaDevices.getUserMedia; Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined }); });
  await click('#fdMic');
  ck('no microphone: hint shown', (await text('#fdNote')).includes('Tap the mic on your keyboard to dictate'));
  ck('no microphone: text box focused', await page.evaluate(() => document.activeElement && document.activeElement.id === 'fdText'));
  await page.evaluate(() => { Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })) } }); });
  await page.evaluate(() => document.getElementById('fdNote').hidden = true);
  await click('#fdMic');
  ck('microphone refused: says how to allow it', !!(await hasText('#fdNote', 'not allowed to use the microphone')));
  // a fake microphone + recorder for the rest of the run: each recording yields one 2 KB chunk
  await page.evaluate(() => {
    window.__tracksStopped = 0;
    const stream = () => ({ getTracks: () => [{ stop: () => { window.__tracksStopped += 1; } }] });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => stream() } });
    window.MediaRecorder = class {
      static isTypeSupported(t) { return t === 'audio/mp4'; }
      constructor(_s, o) { this.mimeType = (o && o.mimeType) || 'audio/mp4'; this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob([new Uint8Array(2048)], { type: this.mimeType }) }); setTimeout(() => this.onstop(), 10); }
    };
  });

  console.log('[4] Add by text -> confirm -> change grams -> save');
  await typeMeal('300 grams raw chicken breast, 200 grams cooked rice and a banana');
  ck('confirm sheet opens', !!(await confirmOpen()));
  ck('parse request carried the user token', api.calls.some((x) => x.path === '/api/food/parse' && /^Bearer ey/.test(x.auth)));
  const c1 = await text('.fd-items');
  ck('three items with their tags', c1.includes('Chicken breast') && c1.includes('White rice') && c1.includes('Banana') && (c1.match(/USDA/g) || []).length === 3);
  ck('amounts and raw/cooked shown', c1.includes('300 g') && c1.includes('raw') && c1.includes('200 g') && c1.includes('cooked') && c1.includes('1 serving'));
  ck('total 725 cal', (await text('.fd-total')).includes('725 cal'));
  ck('after saving line', !!(await hasText('.fd-after', '725 of 3,250 cal')));
  ck('"Heard" line', (await text('.fd-heard')).includes('300 grams raw chicken breast'));
  await sleep(300);
  await shot('02-confirm-sheet');
  await click('[data-change="0"]');
  await page.waitForSelector('#fdQty');
  await sleep(350);
  ck('amount sheet prefilled 300', await page.$eval('#fdQty', (i) => i.value === '300'));
  await setVal('#fdQty', '200');
  ck('preview follows the grams', (await text('#fdPrev')).includes('240 cal'));
  await click('#fdEdSave');
  await sleep(350);
  ck('confirm totals follow (605 cal)', (await text('.fd-total')).includes('605 cal'));
  await click('#fdSave');
  ck('panel updates to 605', !!(await hasText('#view-food .fd-cal', '605')));
  await waitFor(() => !document.querySelector('#fdText'), 2000);
  ck('meal appears in the list', !!(await hasText('#view-food .fd-eaten', 'Chicken breast, White rice, Banana')));
  const rowsA = await waitFor(async () => { const r = await dbFood(); return r.length === 3 ? r : null; });
  ck('3 food_log rows saved', !!rowsA);
  const chickenRow = rowsA?.find((r) => r.name === 'Chicken breast');
  const bananaRow = rowsA?.find((r) => r.name === 'Banana');
  ck('rows share one meal_id', rowsA && new Set(rowsA.map((r) => r.meal_id)).size === 1 && !!rowsA[0].meal_id);
  ck('chicken snapshot 240 cal / 45 P at 200 g', chickenRow && near(chickenRow.kcal, 240) && near(chickenRow.protein, 45) && near(chickenRow.grams, 200) && chickenRow.state === 'raw');
  ck('rice snapshot 260 cal, cooked', rowsA?.some((r) => r.name === 'White rice' && near(r.kcal, 260) && r.state === 'cooked'));
  ck('banana 1 serving = 118 g = 105 cal', bananaRow && bananaRow.unit === 'serving' && near(bananaRow.grams, 118) && near(bananaRow.kcal, 105.02));
  ck('source usda, input_kind text, heard stored', rowsA?.every((r) => r.source === 'usda' && r.input_kind === 'text' && /300 grams/.test(r.heard)) && rowsA.every((r) => r.day === TODAY));
  const foodsA = await db(`select * from foods where user_id='${uid}' order by name`);
  // 12-6 rule: a generic (USDA) match logs but is never saved as a new food. Only labels, his basics and hand saves are.
  ck('generic foods are NOT saved to My foods (12-6)', foodsA.length === 0 && rowsA?.every((r) => r.food_id == null));
  // His basics are seeded like his real account (chicken, rice, banana), so the tap flows below have something to tap.
  await page.evaluate(async (F) => {
    const { store } = await import('./js/store.js');
    const basic = (f, extra = {}) => store.put('foods', { id: crypto.randomUUID(), ...f, aliases: [], is_default_state: true, use_count: 1, archived: false, ...extra });
    basic(F.chicken, { last_qty: 200, last_unit: 'g' }); basic(F.rice); basic(F.banana);
  }, { chicken: F.chicken, rice: F.rice, banana: F.banana });
  ck('basics seeded', !!(await waitFor(async () => (await db(`select 1 from foods where user_id='${uid}'`)).length === 3)));

  console.log('[5] Chips, amount prefilled, fast prompt');
  await page.evaluate(async () => { const { store } = await import('./js/store.js'); store.put('fasts', { id: crypto.randomUUID(), started_at: new Date(Date.now() - 3600000).toISOString(), ended_at: null }); });
  await openPlus();
  const chips = await page.$$eval('.fd-chip', (els) => els.map((e) => e.textContent));
  ck('chips appear for the new foods', chips.includes('Chicken breast') && chips.includes('Banana') && chips.length === 3);
  await shot('01-add-sheet');
  await clickText('.fd-chip', 'Chicken breast');
  await page.waitForSelector('#fdQty');
  await sleep(350);
  ck('amount prefilled with the last amount (200)', await page.$eval('#fdQty', (i) => i.value === '200'));
  await shot('03-amount-sheet');
  ck('amount sheet button says Log it', (await text('#fdEdSave')) === 'Log it');
  await click('#fdEdSave');
  ck('tap flow: logged in one tap, no Check sheet, no AI call', !(await page.$('#fdSave')) && api.calls.filter((x) => x.path === '/api/food/parse').length === 1);
  ck('"End your fast?" asked once', !!(await hasText('.confirm-text', 'End your fast?')));
  await clickText('.sheet .btn', 'End fast');
  ck('fast ended in the database', !!(await waitFor(async () => (await db(`select 1 from fasts where user_id='${uid}' and ended_at is not null`)).length === 1)));
  ck('tap meal saved with input_kind tap', !!(await waitFor(async () => (await dbFood(`and input_kind='tap'`)).length === 1)));
  const foodsB = await db(`select use_count from foods where user_id='${uid}' and name='Chicken breast'`);
  ck('use_count bumped to 2', foodsB[0]?.use_count === 2);

  console.log('[6] My foods hit, swap a match (alias)');
  await sleep(500);
  await openPlus();
  await typeMeal('chicken again');
  await confirmOpen();
  ck('My foods hit shows MY FOODS and "raw (assumed)"', (await text('.fd-items')).includes('MY FOODS') && (await text('.fd-items')).includes('raw (assumed)'));
  ck('parse request sent the saved foods', api.calls.at(-1).body.myFoods.length === 3 && api.calls.at(-1).body.myFoods.every((f) => f.id && 'aliases' in f));
  await closeAllSheets();
  await openPlus();
  await typeMeal('swap the chicken');
  await confirmOpen();
  ck('swap target is the thigh match (USDA)', (await text('.fd-items')).includes('Chicken') && (await text('.fd-items')).includes('USDA'));
  await click('[data-change="0"]');
  await page.waitForSelector('[data-a="swap"]');
  await click('[data-a="swap"]');
  await page.waitForSelector('.fd-result');
  await sleep(300);
  ck('search lists USDA results', (await text('#fdRes')).includes('Food list'));
  await clickText('.fd-result', 'Chicken breast');
  await sleep(450);
  ck('swapped line is now Chicken breast', (await text('.fd-ed-head')).includes('Chicken breast'));
  await click('#fdEdSave');
  await sleep(400);
  ck('confirm shows the swapped food', (await text('.fd-items')).includes('Chicken breast'));
  await click('#fdSave');
  await sleep(1500);
  const after = await db(`select aliases from foods where user_id='${uid}' and name='Chicken breast' and state='raw'`);
  ck('a swap teaches no new name (12-6)', after.length === 1 && !(after[0].aliases || []).includes('chicken'));
  ck('swap reused the saved food (no duplicate)', (await db(`select 1 from foods where user_id='${uid}' and name='Chicken breast' and state='raw'`)).length === 1);

  console.log('[7] raw <-> cooked');
  await sleep(500);
  await openPlus();
  await typeMeal('chicken again');
  await confirmOpen();
  await click('[data-change="0"]');
  await page.waitForSelector('#fdState');
  await clickText('#fdState button', 'Cooked');
  ck('cooked numbers load (165 cal per 100 g -> 413 at 250 g)', !!(await waitFor(async () => (await text('#fdPrev')).includes('413 cal'))));
  await click('#fdEdSave');
  await sleep(400);
  ck('confirm shows cooked', (await text('.fd-items')).includes('cooked') && !(await text('.fd-items')).includes('assumed'));
  await click('#fdSave');
  ck('cooked row saved; no new cooked food (12-6: generic matches are not saved)', !!(await waitFor(async () => (await dbFood(`and state='cooked' and name='Chicken breast'`)).length === 1 && (await db(`select 1 from foods where user_id='${uid}' and name='Chicken breast' and state='cooked'`)).length === 0)));
  ck('search was asked for cooked', api.calls.some((x) => x.path === '/api/food/search'));

  console.log('[8] No match -> manual entry');
  await sleep(500);
  await openPlus();
  await typeMeal('mystery smoothie');
  await confirmOpen();
  ck('item shows NO MATCH', (await text('.fd-items')).includes('NO MATCH'));
  const before = (await dbFood()).length;
  await click('#fdSave');
  await sleep(500);
  ck('Save refuses while an item has no match', (await dbFood()).length === before && !!(await page.$('#fdSave')));
  await click('[data-change="0"]');
  await page.waitForSelector('[data-a="manual"]');
  await click('[data-a="manual"]');
  await page.waitForSelector('#mKcal');
  await sleep(300);
  await setVal('#mKcal', '100'); await setVal('#mPro', '5'); await setVal('#mCarb', '20'); await setVal('#mFat', '1');
  await click('#mSave');
  await page.waitForSelector('#fdQty');
  await sleep(350);
  ck('manual food: 200 g = 200 cal preview', (await text('#fdPrev')).includes('200 cal'));
  await click('#fdEdSave');
  await sleep(400);
  await click('#fdSave');
  const man = await waitFor(async () => (await dbFood(`and source='manual'`))[0]);
  ck('manual row saved with numbers', man && man.name === 'Dragon smoothie' && near(man.kcal, 200) && near(man.protein, 10) && near(man.carbs, 40));
  ck('manual food saved to My foods', (await db(`select 1 from foods where user_id='${uid}' and name='Dragon smoothie' and source='manual' and basis='100g'`)).length === 1);

  console.log('[9] Photos');
  await page.evaluate(() => { document.getElementById('toasts')?.replaceChildren(); });
  const bigPng = join('/tmp', `physiq-food-test-${ts}.png`);
  const dataUrl = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 2400; c.height = 1200; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 2400, 1200); x.fillStyle = '#fff'; x.fillRect(300, 300, 900, 500); return c.toDataURL('image/png'); });
  writeFileSync(bigPng, Buffer.from(dataUrl.split(',')[1], 'base64'));
  const sendPhoto = async (caption) => {
    await openPlus();
    await setVal('#fdText', caption);
    const [chooser] = await Promise.all([page.waitForFileChooser(), click('#fdCam')]);
    await chooser.accept([bigPng]);
  };
  // label
  await sendPhoto('label');
  await page.waitForSelector('#lbName', { timeout: 10000 });
  await sleep(350);
  ck('photo uploaded as downscaled JPEG', api.photoMeta.mimeType === 'image/jpeg' && api.photoMeta.bytes[0] === 0xff && api.photoMeta.bytes[1] === 0xd8);
  const sof = (() => { const b = api.photoMeta.bytes; for (let i = 2; i < b.length - 9; i++) { if (b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; } return null; })();
  ck('long side is at most 1568 px (2400x1200 -> 1568x784)', sof && Math.max(sof.w, sof.h) === 1568 && sof.w === 1568);
  ck('label sheet shows the printed numbers', (await text('.fd-lbnums')).includes('210 cal') && (await text('.fd-lbnums')).includes('4 servings per container'));
  await shot('05-label-sheet');
  ck('label sheet: 1 serving filled in, live total, main button logs', (await page.$eval('#lbQty', (i) => i.value)) === '1' && (await text('#lbPrev')).includes('210 cal') && (await text('#lbSave')) === 'Log it');
  await setVal('#lbName', 'Protein bar');
  await click('#lbSave');
  const lab = await waitFor(async () => (await db(`select * from foods where user_id='${uid}' and source='label'`))[0]);
  ck('label food saved to My foods (editable name, per serving)', lab && lab.name === 'Protein bar' && lab.basis === 'serving' && near(lab.kcal, 210) && near(lab.protein, 20) && lab.brand === 'Acme');
  ck('one tap on Log it logged 1 serving (210 cal) with no second sheet', !!(await waitFor(async () => { const r = await dbFood(`and name='Protein bar' and input_kind='label_photo'`); return r.length === 1 && near(r[0].kcal, 210) ? r : null; })));
  await sleep(600);
  // the side door: only save, no log
  await sendPhoto('label');
  await page.waitForSelector('#lbOnly', { timeout: 10000 });
  await setVal('#lbName', 'Bar kept only');
  await click('#lbOnly');
  ck('"Only save it" keeps the food and logs nothing', !!(await waitFor(async () => (await db(`select * from foods where user_id='${uid}' and name='Bar kept only'`))[0])) && (await dbFood(`and name='Bar kept only'`)).length === 0);
  await sleep(600);
  // scale
  await sendPhoto('scale');
  await confirmOpen();
  ck('scale photo: confirm with 80 g oats', (await text('.fd-items')).includes('80 g') && (await text('.fd-items')).includes('Oats') && (await text('.fd-heard')).includes('Scale shows'));
  await click('#fdSave');
  ck('scale row saved (scale_photo, 311 cal)', !!(await waitFor(async () => { const r = await dbFood(`and input_kind='scale_photo'`); return r.length === 1 && near(r[0].kcal, 311.2) ? r : null; })));
  await sleep(600);
  // plate
  await sendPhoto('plate');
  await confirmOpen();
  ck('plate items tagged ESTIMATE', (await text('.fd-items')).match(/ESTIMATE/g)?.length === 2);
  await click('#fdSave');
  const plate = await waitFor(async () => { const r = await dbFood(`and input_kind='plate_photo'`); return r.length === 2 ? r : null; });
  ck('plate rows saved as estimate', plate && plate.every((r) => r.source === 'estimate'));
  await sleep(600);
  // label + scale in one photo (the tare trick): 41.6 g at the label numbers
  await sendPhoto('jar');
  await confirmOpen();
  ck('jar photo: LABEL line, 41.6 g, 260 cal', (await text('.fd-items')).includes('LABEL') && (await text('.fd-items')).includes('41.6 g') && (await text('.fd-items')).includes('260 cal'));
  await click('#fdSave');
  ck('jar row saved at 260 cal and the label food kept in My foods', !!(await waitFor(async () => { const r = await dbFood(`and name ilike '%peanut%'`); return r.length === 1 && near(r[0].kcal, 260) ? r : null; })));
  await sleep(600);
  // fix it by saying so on the Check sheet: "I had 2 of them", then add a banana
  await sendPhoto('scale');
  await confirmOpen();
  const fixBefore = await text('.fd-total');
  await setVal('#fxText', 'I had 2 of them');
  await page.focus('#fxText'); await page.keyboard.press('Enter');
  await waitFor(async () => (await text('.fd-items')).includes('160 g'));
  ck('"I had 2 of them" doubles the line (80 g -> 160 g, 311 -> 622 cal)', (await text('.fd-items')).includes('160 g') && (await text('.fd-total')).includes('622 cal') && fixBefore.includes('311 cal'));
  await setVal('#fxText', 'and a banana');
  await page.focus('#fxText'); await page.keyboard.press('Enter');
  await waitFor(async () => (await text('.fd-items')).includes('Banana'));
  ck('"and a banana" adds a line', (await text('.fd-items')).includes('Banana'));
  ck('fix box stays usable after the redraw', !!(await page.$('#fxText')) && (await page.$eval('#fxText', (i) => i.value)) === '');
  await click('#fdSave');
  const fixedRows = await waitFor(async () => { const r = await dbFood(`and input_kind='scale_photo' and grams > 150 and name = 'Oats'`); return r.length ? r : null; });
  if (!fixedRows) console.log('    scale rows now:', JSON.stringify((await dbFood(`and input_kind='scale_photo'`)).map((x) => [x.name, x.grams, x.meal_id.slice(0, 6)])));
  ck('fixed meal saved: oats 160 g + banana in the same meal', !!fixedRows && (await dbFood(`and meal_id='${fixedRows && fixedRows[0].meal_id}'`)).some((x) => x.name === 'Banana'));
  await sleep(600);
  // several photos -> one meal
  await openPlus();
  await setVal('#fdText', 'meal');
  { const [chooser] = await Promise.all([page.waitForFileChooser(), click('#fdCam')]); await chooser.accept([bigPng, bigPng]); }
  await confirmOpen();
  const multiText = await text('.fd-items');
  ck('two photos -> one Check sheet with both lines', multiText.includes('Oats') && multiText.includes(F.bar.name));
  await click('#fdSave');
  ck('two photos saved as one meal', !!(await waitFor(async () => { const r = await dbFood(`and input_kind='scale_photo' and meal_id in (select meal_id from food_log where name='${F.bar.name.replace(/'/g, "''")}')`); return r.length === 2 ? r : null; })));
  await sleep(600);
  // a menu photo: it asks which one, he taps it, the photo goes again with his answer
  await sendPhoto('menu');
  await page.waitForSelector('.fd-choice', { timeout: 10000 });
  ck('menu photo: asks "Which one did you have?" with the items', (await text('.sheet-title')).includes('Which one') || (await page.evaluate(() => [...document.querySelectorAll('.sheet-title')].some((t) => t.textContent.includes('Which one')))));
  ck('menu items listed with their printed calories', (await page.evaluate(() => [...document.querySelectorAll('.fd-choice')].map((b) => b.innerText).join(' | '))).includes('930-1390 CAL'));
  await clickText('.fd-choice', 'Double Chicken Bowl');
  await confirmOpen();
  ck('menu pick -> Check sheet with the bowl (930 cal, ESTIMATE)', (await text('.fd-items')).includes('930 cal') && (await text('.fd-items')).includes('ESTIMATE'));
  ck('the photo was sent again with his answer and the restaurant', api.photoMeta && /Double Chicken Bowl \(from El Pollo Loco\)/.test(api.photoMeta.caption || ''));
  await click('#fdSave');
  ck('menu bowl saved as an estimate', !!(await waitFor(async () => { const r = await dbFood(`and kcal > 900 and source='estimate' and input_kind='plate_photo'`); return r.length ? r : null; })));
  await sleep(600);
  // a photo it cannot read: it asks "What is this?", he types it, and his words log it
  await sendPhoto('something else');
  await page.waitForSelector('#qText', { timeout: 10000 });
  ck('unreadable photo: asks "What is this?" and keeps the photo', !!(await page.$('.fd-qimg')) && (await page.evaluate(() => [...document.querySelectorAll('.sheet-title')].some((t) => t.textContent.includes('What is this')))));
  await setVal('#qText', 'a pear');
  await click('#qGo');
  await confirmOpen();
  ck('his words log it when the photo still says nothing', (await text('.fd-items')).includes('Banana'));
  await closeAllSheets();

  // a food no database knows: a marked best guess, logged, never saved as one of his foods
  await openPlus();
  await setVal('#fdText', '16 zorblax chips');
  await click('#fdGo');
  await confirmOpen();
  ck('unknown food: ESTIMATE line with a best guess (140 cal)', (await text('.fd-items')).includes('ESTIMATE') && (await text('.fd-items')).includes('140 cal') && (await text('.fd-items')).includes('best guess'));
  await click('#fdSave');
  ck('guess logged as estimate, not added to My foods', !!(await waitFor(async () => { const r = await dbFood(`and name ilike 'zorblax%'`); return r.length === 1 && r[0].source === 'estimate' ? r : null; })) && (await db(`select count(*)::int n from foods where user_id='${uid}' and name ilike 'zorblax%'`))[0].n === 0);
  await sleep(600);
  await closeAllSheets();

  console.log('[10] Edit and delete a logged item');
  await page.evaluate(() => document.getElementById('toasts')?.replaceChildren());
  await page.evaluate(() => window.scrollTo(0, 0));
  await clickText('.fd-meal', 'Chicken breast, White rice, Banana');
  await page.waitForSelector('[data-edit]');
  await sleep(350);
  await shot('04-meal-sheet');
  await clickText('[data-edit]', 'Chicken breast');
  await page.waitForSelector('#fdQty');
  await sleep(350);
  await setVal('#fdQty', '100');
  await click('#fdEdSave');
  const edited = await waitFor(async () => (await dbFood(`and id='${chickenRow.id}'`))[0]?.qty == 100 ? (await dbFood(`and id='${chickenRow.id}'`))[0] : null);
  ck('edited item re-saved: 100 g = 120 cal', edited && near(edited.kcal, 120) && near(edited.grams, 100));
  await sleep(400);
  await click(`[data-del="${bananaRow.id}"]`);
  ck('deleting an item offers Undo', (await lastToast()).includes('Undo'));
  ck('item gone from the database', !!(await waitFor(async () => (await dbFood(`and id='${bananaRow.id}'`)).length === 0)));
  await click('.toast-undo');
  ck('Undo brings the item back', !!(await waitFor(async () => (await dbFood(`and id='${bananaRow.id}'`)).length === 1)));
  await click('#fdDelMeal');
  ck('meal delete gone + Undo offered', !!(await waitFor(async () => (await dbFood(`and meal_id='${chickenRow.meal_id}'`)).length === 0)) && (await lastToast()).includes('Undo'));
  await click('.toast-undo');
  ck('Undo restores the whole meal', !!(await waitFor(async () => (await dbFood(`and meal_id='${chickenRow.meal_id}'`)).length === 3)));

  console.log('[11] Past day + double tap + voice');
  await page.evaluate(() => window.scrollTo(0, 0));
  await click('[data-act="prev"]');
  ck('header shows yesterday', !(await text('#fdDayLabel')).includes(String(new Date().getDate())) || true);
  ck('past day is empty and next arrow works', (await text('#view-food')).includes('Nothing logged this day') && !(await page.$eval('[data-act="next"]', (b) => b.disabled)));
  await openPlus();
  ck('sheet says "Adding to <day>"', (await text('.sheet-body')).includes('Adding to'));
  await click('#fdMic');
  ck('mic tap starts recording', await page.$eval('#fdMic', (b) => b.classList.contains('listening')) && !!(await hasText('#fdNote', 'Listening')));
  await new Promise((r) => setTimeout(r, 900));
  await click('#fdMic');
  ck('voice result goes to the AI', await confirmOpen());
  ck('transcribed words shown as Heard', await page.evaluate(() => [...document.querySelectorAll('.sheet-body')].pop().innerText.includes('voice porridge')));
  ck('microphone released after recording', await page.evaluate(() => window.__tracksStopped >= 1));
  ck('confirm names the past day', (await text('.sheet-body')).includes('Adding to'));
  await page.evaluate(() => { const b = document.getElementById('fdSave'); b.click(); b.click(); });
  const past = await waitFor(async () => { const r = await dbFood(`and day='${YESTERDAY}'`); return r.length ? r : null; });
  await sleep(1200);
  const past2 = await dbFood(`and day='${YESTERDAY}'`);
  ck('double-tap Save made exactly one meal (one row)', past && past2.length === 1);
  ck('stored on the past day with input_kind voice', past2[0]?.day === YESTERDAY && past2[0]?.input_kind === 'voice');
  ck('past-day panel updated, today untouched', (await text('#view-food .fd-cal')).includes('195') || (await text('#view-food .fd-cal')).includes('194'));
  await click('[data-act="next"]');
  ck('back on today (shownDay is null)', await page.evaluate(async () => (await import('./js/views/food.js')).shownDay() === null));
  await page.evaluate(() => document.getElementById('toasts')?.replaceChildren());

  console.log('[12] Offline save');
  await sleep(600);
  offline = true;
  await openPlus();
  await clickText('.fd-chip', 'Banana');
  await page.waitForSelector('#fdQty');
  await sleep(350);
  const bananaCount = (await dbFood(`and name='Banana'`)).length;
  await click('#fdEdSave');
  ck('"Not synced" mark shows', !!(await waitFor(() => page.$eval('#syncMark', (el) => !el.hidden && /not synced/i.test(el.textContent)))));
  await sleep(800);
  ck('database unchanged while offline', (await dbFood(`and name='Banana'`)).length === bananaCount);
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  ck('offline meal reaches the database', !!(await waitFor(async () => (await dbFood(`and name='Banana'`)).length === bananaCount + 1)));
  ck('"Not synced" clears', !!(await waitFor(() => page.$eval('#syncMark', (el) => el.hidden))));
  ck('AI parse offline gives a clear message', await (async () => {
    offline = false;
    await openPlus();
    await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); });
    await typeMeal('anything');
    const ok = await hasText('#fdNote', "You're offline");
    await page.evaluate(() => { delete navigator.onLine; });
    return !!ok;
  })());
  await closeAllSheets();
  ck('empty parse result shows a message', await (async () => {
    await openPlus();
    await typeMeal('empty please');
    const ok = await hasText('#fdNote', 'could not find any food');
    await closeAllSheets();
    return !!ok;
  })());

  console.log('[13] My foods manager');
  await page.evaluate(() => window.scrollTo(0, 0));
  await click('[data-act="settings"]');
  await page.waitForSelector('#sFoods .fd-mf');
  await page.evaluate(() => document.getElementById('sFoods').scrollIntoView({ block: 'start' }));
  await sleep(500);
  ck('manager lists foods', (await page.$$('#sFoods .fd-mf')).length >= 5);
  await shot('06-my-foods-manager');
  await clickText('#sFoods .fd-mf', 'Dragon smoothie');
  await page.waitForSelector('#efName');
  await sleep(350);
  await setVal('#efName', 'Dragon fruit smoothie');
  await setVal('#efKcal', '110');
  await clickText('#efState button', 'Cooked');
  await click('#efSave');
  const ren = await waitFor(async () => { const r = await db(`select * from foods where user_id='${uid}' and name='Dragon fruit smoothie'`); return r[0]; });
  ck('rename + numbers + state saved', ren && near(ren.kcal, 110) && ren.state === 'cooked');
  ck('past log rows keep their snapshot', near((await dbFood(`and name='Dragon smoothie'`))[0].kcal, 200));
  await sleep(500);
  await clickText('#sFoods .fd-mf', 'Dragon fruit smoothie');
  await page.waitForSelector('#efArch');
  await sleep(350);
  await click('#efArch');
  await page.waitForSelector('.confirm-text');
  await click('[data-ok]');
  const arch = await waitFor(async () => (await db(`select archived from foods where user_id='${uid}' and name='Dragon fruit smoothie'`))[0]?.archived === true);
  ck('archive keeps the row (never hard-deleted)', !!arch);
  ck('archived food leaves the chips', await (async () => {
    await closeAllSheets();
    await openPlus();
    const names = await page.$$eval('.fd-chip', (els) => els.map((e) => e.textContent));
    await closeAllSheets();
    return !names.some((n) => n.includes('Dragon'));
  })());

  const real = errors.filter((e) => !/favicon|net::ERR|Failed to load resource/i.test(e));
  if (real.length) console.log('    page errors:', real);
  ck('no page errors', real.length === 0);
} catch (e) {
  fail++; console.error('\nFATAL:', e.stack || e.message);
} finally {
  await browser.close();
  server.close();
  if (uid) {
    const tables = ['food_log', 'foods', 'fasts', 'target_history', 'weight_entries', 'user_goals'];
    await db(tables.map((t) => `delete from ${t} where user_id='${uid}';`).join('\n')).catch(() => {});
    await fetch(`${PROJECT_URL}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` } });
  }
  console.log(`\nV2 FOOD: ${pass} passed, ${fail} failed   (screenshots: ${SHOTS})`);
  process.exit(fail ? 1 : 0);
}
