// Physiq 2.0 UI smoke test: static server + headless Chrome at 393x852 + a throwaway Supabase user.
// Usage: node scripts/test-v2-ui.mjs      Screenshots go to /tmp/physiq-v2-shots/
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { PROJECT_URL, getApiKeys, sql } from './sb.mjs';

const require = createRequire('/opt/homebrew/lib/node_modules/');
const puppeteer = require('puppeteer');
const V2_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'v2');
const SHOTS = '/tmp/physiq-v2-shots';
const PORT = 8761;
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
async function waitFor(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch { /* keep trying */ }
    await sleep(400);
  }
  return null;
}

const { anon, serviceRole } = await getApiKeys();
const ts = Date.now();
const email = `physiq-v2-ui-${ts}@example.com`;
const password = `Test!${ts}`;
let uid;

const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = localDay();
const YESTERDAY = localDay(new Date(Date.now() - 86400000));

const browser = await puppeteer.launch({
  headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'],
});
const VIEWPORT = { width: 393, height: 852, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const errors = [];
const trackErrors = (page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
};
const db = (q) => sql(q);

try {
  // ---- 1. sign-in screen ----
  console.log('[1] Sign-in screen');
  const p1 = await browser.newPage();
  await p1.setViewport(VIEWPORT);
  trackErrors(p1);
  await p1.goto(URL, { waitUntil: 'networkidle2' });
  ck('email field visible', await p1.$eval('#siEmail', (el) => el.offsetParent !== null).catch(() => false));
  ck('"Send my code" button', await p1.$eval('#siSend', (el) => /send my code/i.test(el.textContent)).catch(() => false));
  ck('no password field', (await p1.$('input[type=password]')) === null);
  ck('menu hidden when signed out', await p1.$eval('#menu', (el) => el.hidden));
  await p1.screenshot({ path: `${SHOTS}/signin.png` });
  await p1.close();

  // ---- 2. throwaway user + seed ----
  console.log('[2] Throwaway user');
  const c = await fetch(`${PROJECT_URL}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) });
  uid = (await c.json()).id;
  const tok = await (await fetch(`${PROJECT_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  const session = { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: tok.expires_at, expires_in: tok.expires_in, token_type: 'bearer', user: tok.user };
  await db(`insert into user_goals(user_id,calories,protein,carbs,fat,weight_target_low,weight_target_high,gym_goal,smoke_free_start)
            values('${uid}',3250,195,415,90,190,191,3,'2026-11-28');
            insert into weight_entries(user_id,date,weight) values('${uid}','${YESTERDAY}',196.4);
            insert into food_log(user_id,day,meal_id,name,state,qty,unit,grams,kcal,protein,carbs,fat,source,input_kind)
            values('${uid}','${TODAY}',gen_random_uuid(),'Seed chicken','raw',300,'g',300,1093,98,139,12,'manual','manual');`);
  ck('seeded', true);

  // ---- 3. Today paints from an injected session ----
  console.log('[3] Today');
  const page = await browser.newPage();
  await page.setViewport(VIEWPORT);
  trackErrors(page);
  const dataRequests = [];
  let offline = false;
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.includes('/rest/v1/')) {
      dataRequests.push(`${req.method()} ${u.split('/rest/v1/')[1].split('?')[0]}`);
      if (offline) return req.abort('internetdisconnected');
    }
    return req.continue();
  });
  await page.evaluateOnNewDocument((k, v) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, 'sb-physiq-session', JSON.stringify(session));
  await page.goto(`${URL}#today`, { waitUntil: 'networkidle2' });
  ck('Today view visible', !!(await waitFor(() => page.$eval('#view-today', (el) => !el.hidden && el.querySelector('.card')))));
  ck('menu visible', await page.$eval('#menu', (el) => !el.hidden));
  ck('weight card shows seeded 196.4', !!(await waitFor(() => page.$eval('#view-today .big', (el) => el.textContent.includes('196.4')))));
  ck('food glance shows 1,093 of 3,250', !!(await waitFor(() => page.$eval('#view-today', (el) => el.textContent.includes('1,093') && el.textContent.includes('3,250')))));
  ck('target 190–191 shown', await page.$eval('#view-today', (el) => el.textContent.includes('Target 190–191')));
  ck('3 gym circles', (await page.$$('#view-today .dot')).length === 3);
  ck('smoke-free day count', await page.$eval('#view-today', (el) => /Day \d+/.test(el.textContent) && el.textContent.includes('since Nov 28')));
  ck('boot reconciled with the server', dataRequests.some((r) => r.startsWith('GET')));
  await sleep(500);
  await page.screenshot({ path: `${SHOTS}/today.png` });

  // ---- 4. log a weight ----
  console.log('[4] Log weight');
  await page.click('[data-act="weight"]');
  await page.waitForSelector('#wIn');
  await sleep(400);
  await page.type('#wIn', '195.8');
  await page.screenshot({ path: `${SHOTS}/weight-sheet.png` });
  await page.click('#wSave');
  ck('card updates to 195.8', !!(await waitFor(() => page.$eval('#view-today .big', (el) => el.textContent.includes('195.8')))));
  ck('weight row in the database', !!(await waitFor(async () => (await db(`select weight from weight_entries where user_id='${uid}' and date='${TODAY}'`))[0]?.weight === 195.8)));

  // ---- 5. gym circles ----
  console.log('[5] Gym circles');
  await sleep(500);
  await page.click('.dot[data-i="0"]');
  ck('circle fills', !!(await waitFor(() => page.$eval('.dot[data-i="0"]', (el) => el.classList.contains('on')))));
  ck('gym_days row', !!(await waitFor(async () => (await db(`select 1 from gym_days where user_id='${uid}' and day='${TODAY}'`)).length === 1)));
  ck('"Logged today" shown', await page.$eval('#view-today', (el) => el.textContent.includes('Logged today')));
  await page.click('.dot[data-i="0"]');
  ck('tapping the hand-marked circle unmarks it', !!(await waitFor(async () => (await db(`select 1 from gym_days where user_id='${uid}'`)).length === 0)));
  await page.click('.dot[data-i="0"]');
  ck('re-marked', !!(await waitFor(async () => (await db(`select 1 from gym_days where user_id='${uid}' and day='${TODAY}'`)).length === 1)));

  // ---- 6. fasting ----
  console.log('[6] Fasting');
  await page.click('[data-act="startfast"]');
  ck('fast running (elapsed shown)', !!(await waitFor(() => page.$eval('[data-elapsed]', (el) => /^\d+h \d\dm$/.test(el.textContent)))));
  ck('fasts row open', !!(await waitFor(async () => (await db(`select 1 from fasts where user_id='${uid}' and ended_at is null`)).length === 1)));
  await page.click('[data-act="endfast"]');
  ck('fasts row closed', !!(await waitFor(async () => (await db(`select 1 from fasts where user_id='${uid}' and ended_at is not null`)).length === 1)));
  ck('card back to Start fast', !!(await waitFor(() => page.$eval('[data-act="startfast"]', () => true))));

  // ---- 7. settings: gym goal ----
  console.log('[7] Settings');
  await page.click('.gear');
  await page.waitForSelector('#sGym');
  await page.evaluate(() => document.getElementById('toasts')?.replaceChildren());
  await sleep(500);
  await page.screenshot({ path: `${SHOTS}/settings.png` });
  await page.click('#sGym button[data-n="5"]');
  await page.$eval('#sCal', (el) => { el.value = '3300'; });
  await page.click('#sSave');
  ck('Today shows 5 circles', !!(await waitFor(async () => (await page.$$('#view-today .dot')).length === 5)));
  ck('user_goals.gym_goal = 5', !!(await waitFor(async () => (await db(`select gym_goal from user_goals where user_id='${uid}'`))[0]?.gym_goal === 5)));
  ck('target_history recorded for today', !!(await waitFor(async () => (await db(`select calories from target_history where user_id='${uid}' and effective_day='${TODAY}'`))[0]?.calories == 3300)));
  ck('food card uses the new 3,300 target', await page.$eval('#view-today', (el) => el.textContent.includes('3,300')));

  // ---- 8. offline save, then back online ----
  console.log('[8] Offline');
  await sleep(600);
  offline = true;
  await page.click('[data-act="weight"]');
  await page.waitForSelector('#wIn');
  await sleep(400);
  await page.type('#wIn', '195.2');
  await page.click('#wSave');
  ck('card shows 195.2 immediately', !!(await waitFor(() => page.$eval('#view-today .big', (el) => el.textContent.includes('195.2')))));
  ck('"Not synced" mark appears', !!(await waitFor(() => page.$eval('#syncMark', (el) => !el.hidden && /not synced/i.test(el.textContent)))));
  await sleep(800);
  ck('database still has 195.8 while offline', (await db(`select weight from weight_entries where user_id='${uid}' and date='${TODAY}'`))[0]?.weight === 195.8);
  await page.screenshot({ path: `${SHOTS}/today-offline.png` });
  offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  ck('offline save reaches the database', !!(await waitFor(async () => (await db(`select weight from weight_entries where user_id='${uid}' and date='${TODAY}'`))[0]?.weight === 195.2)));
  ck('"Not synced" mark clears', !!(await waitFor(() => page.$eval('#syncMark', (el) => el.hidden))));

  // ---- 9. service worker + reload from the phone copy ----
  console.log('[9] Service worker, reload');
  const sw = await waitFor(() => page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!(r && r.active); }));
  ck('service worker active', !!sw);
  await page.reload({ waitUntil: 'networkidle2' });
  const before = dataRequests.length;
  ck('SW controls the page after reload', await page.evaluate(() => !!navigator.serviceWorker.controller));
  ck('cache named for the version', await page.evaluate(async () => (await caches.keys()).some((k) => k.startsWith('physiq-v2-'))));
  ck('reload paints Today from the phone copy', !!(await waitFor(() => page.$eval('#view-today .big', (el) => el.textContent.includes('195.2')), 5000)));
  await sleep(1500);
  ck('reload within 5 minutes: zero data requests', dataRequests.length === before);
  await page.click('.gear');
  ck('Settings shows the service worker version', !!(await waitFor(() => page.$eval('#sVer', (el) => /^2\.\d+\.\d+/.test(el.textContent)), 5000)));
  await page.keyboard.press('Escape');
  await sleep(400);

  // ---- 10. hide / show ----
  console.log('[10] Hide and show');
  const n0 = dataRequests.length;
  await page.evaluate(() => {
    const set = (v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); };
    set('hidden'); set('visible'); set('hidden'); set('visible');
    window.dispatchEvent(new Event('focus'));
  });
  await sleep(2500);
  ck('hide/show with nothing pending: zero data requests', dataRequests.length === n0);

  // ---- 11. every tab opens, no errors ----
  console.log('[11] Tabs');
  for (const t of ['food', 'gym', 'progress', 'today']) {
    await page.click(`#menu [data-tab="${t}"]`);
    ck(`${t} tab shows`, await page.$eval(`#view-${t}`, (el) => !el.hidden));
  }
  await page.click('#plusBtn');
  ck('+ opens the add-food sheet', !!(await waitFor(() => page.$('.sheet-layer'))));
  const realErrors = errors.filter((e) => !/favicon|net::ERR|Failed to load resource/i.test(e));
  if (realErrors.length) console.log('    page errors:', realErrors);
  ck('no page errors', realErrors.length === 0);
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
  console.log(`\nV2 UI SMOKE: ${pass} passed, ${fail} failed   (screenshots: ${SHOTS})`);
  process.exit(fail ? 1 : 0);
}
