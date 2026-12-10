// Physiq Thursday check-in (2026-12-10): progress photos (front/side) into the private bucket, waist log, Today card,
// the once-a-Thursday pop-up, the Progress list, replace + delete, and that nobody else can read the photos.
// Static server + headless Chrome + two throwaway Supabase users. The browser clock is moved to the next Thursday.
// Usage: node scripts/test-v2-checkin.mjs      Screenshots go to /tmp/physiq-v2-shots/checkin/
// The test photo is the app icon (never a real photo).
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { PROJECT_URL, getApiKeys, sql } from './sb.mjs';

const require = createRequire('/opt/homebrew/lib/node_modules/');
const puppeteer = require('puppeteer');
const V2_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = '/tmp/physiq-v2-shots/checkin';
const PHOTO = join(V2_DIR, 'icons', 'icon-512.png');
const PORT = 8764;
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

// The next Thursday (today if it is one), and whether it is a waist week (every other Thursday from 2026-12-10).
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const OFFSET_DAYS = (4 - new Date().getDay() + 7) % 7;
const TODAY = localDay(new Date(Date.now() + OFFSET_DAYS * 86400000));
const WAIST_WEEK = (((Math.round((Date.UTC(...TODAY.split('-').map((n, i) => (i === 1 ? n - 1 : +n))) - Date.UTC(2026, 11, 10)) / 86400000) % 14) + 14) % 14) === 0;

const { anon, serviceRole } = await getApiKeys();
const admin = { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` };
const ts = Date.now();
const users = [];
async function makeUser(tag) {
  const email = `physiq-v2-checkin-${tag}-${ts}@example.com`;
  const password = `Test!${ts}`;
  const c = await fetch(`${PROJECT_URL}/auth/v1/admin/users`, { method: 'POST', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) });
  const id = (await c.json()).id;
  users.push(id);
  const tok = await (await fetch(`${PROJECT_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  return { id, tok };
}

const browser = await puppeteer.launch({
  headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'],
});
const errors = [];
const db = (q) => sql(q);
let uid;
const q = (table, where = '') => db(`select * from ${table} where user_id='${uid}' ${where} order by created_at`);
const objects = () => db(`select name, metadata->>'mimetype' as mime, (metadata->>'size')::int as size from storage.objects where bucket_id='progress-photos' and name like '${uid}/%' order by created_at`);

try {
  console.log(`[1] Throwaway users; browser day ${TODAY} (Thursday${WAIST_WEEK ? ', waist week' : ''})`);
  const me = await makeUser('a');
  uid = me.id;
  const other = await makeUser('b');
  const session = { access_token: me.tok.access_token, refresh_token: me.tok.refresh_token, expires_at: Math.floor(Date.now() / 1000) + 30 * 86400, expires_in: me.tok.expires_in, token_type: 'bearer', user: me.tok.user };
  await db(`insert into user_goals(user_id,calories,protein,carbs,fat,gym_goal) values('${uid}',2600,195,250,80,3);`);

  const page = await browser.newPage();
  await page.setViewport({ width: 393, height: 852, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.evaluateOnNewDocument((k, v, off) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    const RD = Date;
    const shift = off * 86400000;
    class D extends RD {
      constructor(...a) { if (a.length === 0) super(RD.now() + shift); else super(...a); }
      static now() { return RD.now() + shift; }
    }
    window.Date = D;
  }, 'sb-physiq-session', JSON.stringify(session), OFFSET_DAYS);

  const shot = (name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
  const sheetGone = () => waitFor(async () => (await page.$$('.sheet-layer')).length === 0);
  const sheetUp = (sel) => waitFor(() => page.$(`.sheet-layer ${sel}`));
  const tap = async (sel) => { // a real tap (the photo picker needs one), with the target moved clear of the menu bar
    await page.$eval(sel, (el) => el.scrollIntoView({ block: 'center' }));
    await sleep(150);
    await page.click(sel);
  };
  const choosePhoto = async (sel) => {
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 8000 }), tap(sel)]);
    await chooser.accept([PHOTO]);
    await sheetUp('#ciSave');
    await sleep(300);
  };
  const card = () => page.$('#view-today .ci-card');
  const cardItems = () => page.$$eval('#view-today .ci-card .ci-item', (els) => els.map((e) => `${e.textContent.trim()}${e.classList.contains('done') ? '✓' : ''}`));

  console.log('[2] New user: no Today card, no pop-up; Progress offers the start');
  await page.goto(`${URL}#today`, { waitUntil: 'networkidle2' });
  await waitFor(() => page.$eval('#view-today', (el) => !el.hidden && el.querySelector('h1')));
  await sleep(2500);
  ck('no check-in card before any check-in', !(await card()));
  ck('no pop-up before any check-in', (await page.$$('.sheet-layer')).length === 0);
  await page.click('[data-tab="progress"]');
  await waitFor(() => page.$('#view-progress .ci-prog'));
  ck('Progress has a Check-ins card with Add photo + Log waist',
    (await page.$$eval('#view-progress .ci-prog .ci-add button', (els) => els.map((e) => e.textContent).join('|'))) === 'Add photo|Log waist');

  console.log('[3] Log waist from Progress');
  await tap('#view-progress .ci-add [data-act="ci-waist"]');
  await sheetUp('#ciW'); await sleep(300);
  ck('date defaults to today', (await page.$eval('#ciWDate', (e) => e.value)) === TODAY);
  await page.type('#ciW', '12');
  await page.click('#ciWSave');
  ck('a silly number is refused', (await page.$eval('#ciWHint', (e) => e.textContent)).includes('inches'));
  await page.click('#ciW', { clickCount: 3 }); await page.keyboard.press('Backspace');
  await page.type('#ciW', '37');
  await page.click('#ciWSave');
  await sheetGone();
  ck('waist 37 saved for today', !!(await waitFor(async () => (await q('body_measurements')).some((m) => m.day === TODAY && Number(m.waist_in) === 37))));

  console.log('[4] Add a front photo from Progress');
  await choosePhoto('#view-progress .ci-add [data-act="ci-photo"]');
  ck('preview shows the picked photo', await page.$eval('.sheet-layer .ci-preview', (img) => img.complete && img.naturalWidth > 0));
  ck('Front is picked, date is today', (await page.$eval('.sheet-layer .ci-pose button.on', (b) => b.textContent)) === 'Front'
    && (await page.$eval('#ciDate', (e) => e.value)) === TODAY);
  await shot('1-save-sheet');
  await page.click('#ciSave');
  await sheetGone();
  const front1 = await waitFor(async () => (await q('progress_photos')).find((p) => p.pose === 'front' && p.day === TODAY));
  ck('front photo row saved', !!front1);
  ck('row path is in the user folder', !!front1 && front1.path.startsWith(`${uid}/${TODAY}-front-`));
  const objs1 = await objects();
  ck('one JPEG in the private bucket', objs1.length === 1 && objs1[0].mime === 'image/jpeg' && objs1[0].size > 1000);

  console.log('[5] Today card + the Thursday pop-up');
  await page.click('[data-tab="today"]');
  await waitFor(() => card());
  const items1 = await cardItems();
  ck(`card: front ✓, side open${WAIST_WEEK ? ', waist ✓ 37.0 in' : ''}`, items1[0] === 'Front photo✓' && items1[1] === 'Side photo'
    && (WAIST_WEEK ? items1[2] === 'Waist37.0 in✓' : items1.length === 2));
  await shot('2-today-card');
  // the pop-up already showed once on the first open? No: the user had no check-ins then. It shows on this open.
  await page.reload({ waitUntil: 'networkidle2' });
  const pop = await waitFor(() => page.$('.sheet-layer .ci-pop'), 9000);
  ck('pop-up on a check-in Thursday with something left', !!pop);
  if (pop) {
    ck('pop-up lists side photo as still to do', (await page.$$eval('.sheet-layer .ci-pop .ci-item:not(.done)', (els) => els.map((e) => e.textContent.trim()))).includes('Side photo'));
    await shot('3-popup');
    await page.click('.sheet-layer [data-later]');
    await sheetGone();
  }
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(3500);
  ck('pop-up shows only once per Thursday', (await page.$$('.sheet-layer')).length === 0);

  console.log('[6] Side photo from the Today card (pop-up path tested via the card)');
  await choosePhoto('#view-today .ci-card [data-pose="side"]');
  ck('Side is picked', (await page.$eval('.sheet-layer .ci-pose button.on', (b) => b.textContent)) === 'Side');
  await page.click('#ciSave');
  await sheetGone();
  ck('side photo row saved', !!(await waitFor(async () => (await q('progress_photos')).some((p) => p.pose === 'side' && p.day === TODAY))));
  await waitFor(async () => (await cardItems()).every((t) => t.endsWith('✓')));
  ck('card: everything ticked', (await cardItems()).every((t) => t.endsWith('✓')));
  ck('card says all done + next date', (await page.$eval('#view-today .ci-foot', (e) => e.textContent)).startsWith('All done · next '));

  console.log('[7] Progress lists the photos; a link opens the photo');
  await page.click('[data-tab="progress"]');
  await waitFor(() => page.$('#view-progress .ci-prow'));
  ck('one photo day with Front + Side links', (await page.$$eval('#view-progress .ci-prow .ci-links button', (els) => els.map((e) => e.textContent).join('|'))) === 'Front|Side');
  ck('the day shows weekday + year', (await page.$eval('#view-progress .ci-prow b', (e) => e.textContent)).match(/^Thu, [A-Z][a-z]{2} \d+, \d{4}$/));
  ck('waist row listed', (await page.$$eval('#view-progress .ci-prog [data-wday]', (els) => els.length)) === 1);
  await shot('4-progress');
  await tap('#view-progress .ci-prow [data-act="ci-view"]');
  const full = await waitFor(() => page.$eval('.sheet-layer .ci-full', (img) => img.complete && img.naturalWidth > 0), 15000);
  ck('the photo loads from the private bucket', !!full);
  await shot('5-photo');
  await page.click('.sheet-layer .grab');
  await sheetGone();

  console.log('[8] Retake front the same day: replaces the old one');
  await choosePhoto('#view-progress .ci-add [data-act="ci-photo"]');
  ck('hint says it replaces', (await page.$eval('#ciHint', (e) => e.textContent)) === 'Replaces the front photo from that day.');
  await page.click('#ciSave');
  await sheetGone();
  const swapped = await waitFor(async () => {
    const rows = (await q('progress_photos')).filter((p) => p.pose === 'front');
    return rows.length === 1 && rows[0].id !== front1.id ? rows : null;
  });
  ck('one front row, a new one', !!swapped);
  ck('old file removed from the bucket', !!(await waitFor(async () => { const o = await objects(); return o.length === 2 && !o.some((x) => x.name === front1.path); })));

  console.log('[9] Nobody else can read or write his photos');
  const path = (await q('progress_photos'))[0].path;
  const enc = path.split('/').map(encodeURIComponent).join('/');
  const asOther = await fetch(`${PROJECT_URL}/storage/v1/object/authenticated/progress-photos/${enc}`, { headers: { apikey: anon, Authorization: `Bearer ${other.tok.access_token}` } });
  ck(`another user cannot read it (${asOther.status})`, !asOther.ok);
  const asAnon = await fetch(`${PROJECT_URL}/storage/v1/object/authenticated/progress-photos/${enc}`, { headers: { apikey: anon, Authorization: `Bearer ${anon}` } });
  ck(`signed-out cannot read it (${asAnon.status})`, !asAnon.ok);
  const asPublic = await fetch(`${PROJECT_URL}/storage/v1/object/public/progress-photos/${enc}`);
  ck(`no public link (${asPublic.status})`, !asPublic.ok);
  const intoHis = await fetch(`${PROJECT_URL}/storage/v1/object/progress-photos/${uid}/intruder.jpg`, { method: 'POST', headers: { apikey: anon, Authorization: `Bearer ${other.tok.access_token}`, 'Content-Type': 'image/jpeg' }, body: readFileSync(PHOTO) });
  ck(`another user cannot write into his folder (${intoHis.status})`, !intoHis.ok);
  const rowsOther = await (await fetch(`${PROJECT_URL}/rest/v1/progress_photos?select=id&user_id=eq.${uid}`, { headers: { apikey: anon, Authorization: `Bearer ${other.tok.access_token}` } })).json();
  ck('another user sees none of his photo rows', Array.isArray(rowsOther) && rowsOther.length === 0);
  const waistOther = await (await fetch(`${PROJECT_URL}/rest/v1/body_measurements?select=day&user_id=eq.${uid}`, { headers: { apikey: anon, Authorization: `Bearer ${other.tok.access_token}` } })).json();
  ck('another user sees none of his waist rows', Array.isArray(waistOther) && waistOther.length === 0);

  console.log('[10] Delete a photo; edit + delete the waist');
  const sideBtn = await page.$$eval('#view-progress .ci-prow [data-act="ci-view"]', (els) => els.findIndex((e) => e.textContent === 'Side'));
  await page.$$eval('#view-progress .ci-prow [data-act="ci-view"]', (els, i) => els[i].scrollIntoView({ block: 'center' }), sideBtn);
  await (await page.$$('#view-progress .ci-prow [data-act="ci-view"]'))[sideBtn].click();
  await sheetUp('#ciDel');
  await waitFor(() => page.$eval('.sheet-layer .ci-full', (img) => img.complete && img.naturalWidth > 0), 15000);
  await sleep(300);
  await page.click('#ciDel');
  await waitFor(() => page.$('.sheet-layer [data-ok]')); await sleep(400); // let the confirm slide in
  await page.click('.sheet-layer [data-ok]');
  await sheetGone();
  ck('side row deleted', !!(await waitFor(async () => !(await q('progress_photos')).some((p) => p.pose === 'side'))));
  ck('side file deleted', !!(await waitFor(async () => (await objects()).length === 1)));
  await tap('#view-progress .ci-prog [data-wday]');
  await sheetUp('#ciW'); await sleep(300);
  ck('edit sheet has 37.0', (await page.$eval('#ciW', (e) => e.value)) === '37.0');
  await page.click('#ciW', { clickCount: 3 }); await page.keyboard.press('Backspace');
  await page.type('#ciW', '36.5');
  await page.evaluate(() => document.getElementById('toasts')?.replaceChildren()); // the last toast can sit over Save
  await page.click('#ciWSave');
  await sheetGone();
  ck('waist changed to 36.5', !!(await waitFor(async () => (await q('body_measurements')).some((m) => Number(m.waist_in) === 36.5))));
  await tap('#view-progress .ci-prog [data-wday]');
  await sheetUp('#ciWDel'); await sleep(300);
  await page.click('#ciWDel');
  await waitFor(() => page.$('.sheet-layer [data-ok]')); await sleep(400); // let the confirm slide in
  await page.click('.sheet-layer [data-ok]');
  await sheetGone();
  ck('waist deleted', !!(await waitFor(async () => (await q('body_measurements')).length === 0)));

  const real = errors.filter((e) => !/favicon|net::ERR|Failed to load resource/i.test(e));
  if (real.length) console.log('    page errors:', real);
  ck('no page errors', real.length === 0);
} catch (e) {
  fail++; console.error('\nFATAL:', e.stack || e.message);
} finally {
  await browser.close();
  server.close();
  for (const id of users) {
    const names = await db(`select name from storage.objects where bucket_id='progress-photos' and name like '${id}/%'`).catch(() => []);
    if (names.length) {
      await fetch(`${PROJECT_URL}/storage/v1/object/progress-photos`, { method: 'DELETE', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: names.map((n) => n.name) }) }).catch(() => {});
    }
    const tables = ['progress_photos', 'body_measurements', 'weight_entries', 'food_log', 'gym_days', 'fasts', 'target_history', 'foods', 'gym_sets', 'gym_cardio', 'gym_exercises', 'user_goals'];
    await db(tables.map((t) => `delete from ${t} where user_id='${id}';`).join('\n')).catch(() => {});
    await fetch(`${PROJECT_URL}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: admin });
  }
  const left = await db(`select count(*)::int as n from storage.objects where bucket_id='progress-photos' and name like any (array[${users.map((u) => `'${u}/%'`).join(',') || "''"}])`).catch(() => [{ n: '?' }]);
  console.log(`  (test files left in the bucket: ${left[0].n})`);
  console.log(`\nCHECK-IN: ${pass} passed, ${fail} failed   (screenshots: ${SHOTS})`);
  process.exit(fail ? 1 : 0);
}
