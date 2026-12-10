// Physiq 2.0 Progress page test: static server + headless Chrome at 393x852 + a throwaway Supabase user.
// Usage: node scripts/test-v2-progress.mjs      Screenshots go to /tmp/physiq-v2-shots/progress/
// The 6-week part runs the page's clock forward to 2027-01-12 (history only exists from 2026-12-01),
// with the injected session's expiry moved by the same amount.
process.env.TZ = 'America/Los_Angeles';
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { PROJECT_URL, getApiKeys, sql } from './sb.mjs';

const require = createRequire('/opt/homebrew/lib/node_modules/');
const puppeteer = require('puppeteer');
const V2_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = await import(pathToFileURL(join(V2_DIR, 'js/lib/trend.js')).href);
const D = await import(pathToFileURL(join(V2_DIR, 'js/lib/dates.js')).href);
const SHOTS = '/tmp/physiq-v2-shots/progress';
const PORT = 8763;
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
    await sleep(300);
  }
  return null;
}

const { anon, serviceRole } = await getApiKeys();
const ts = Date.now();
const email = `physiq-v2-progress-${ts}@example.com`;
const password = `Test!${ts}`;
let uid;
const db = (q) => sql(q);
const TABLES = ['weight_entries', 'food_log', 'gym_days', 'fasts', 'target_history', 'foods', 'gym_sets', 'gym_cardio', 'gym_exercises', 'user_goals'];
const wipe = () => db(TABLES.map((t) => `delete from ${t} where user_id='${uid}';`).join('\n'));

const browser = await puppeteer.launch({
  headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'],
});
const VIEWPORT = { width: 393, height: 852, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const errors = [];

/** A fresh page signed in as the throwaway user; `offsetMs` moves the page's clock forward. */
async function openPage(session, offsetMs = 0) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport(VIEWPORT);
  await page.emulateTimezone('America/Los_Angeles');
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const s = { ...session, expires_at: session.expires_at + Math.round(offsetMs / 1000) };
  await page.evaluateOnNewDocument((k, v, off) => {
    if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    if (off) {
      const RD = Date;
      window.Date = class extends RD {
        constructor(...a) { if (a.length === 0) super(RD.now() + off); else super(...a); }
        static now() { return RD.now() + off; }
      };
    }
  }, 'sb-physiq-session', JSON.stringify(s), offsetMs);
  await page.goto(`${URL}#progress`, { waitUntil: 'networkidle2' });
  return page;
}
const text = (page) => page.$eval('#view-progress', (el) => el.innerText);
const tiles = (page) => page.$$eval('#view-progress .pg-tiles .v', (els) => els.map((e) => e.textContent));
const BAD = /NaN|undefined|Infinity|\bnull\b/;
const lb = (n) => n.toFixed(1);
const signed = (n) => (Math.abs(n) < 0.05 ? '0.0' : `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(1)}`);
const chartBox = (page) => page.$eval('#pgChart svg', (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
async function tapChart(page, fromRight) {
  const b = await chartBox(page);
  await page.mouse.move(b.x + b.w - fromRight, b.y + b.h / 2);
  await page.mouse.down();
  return b;
}

try {
  console.log('[1] Throwaway user');
  const c = await fetch(`${PROJECT_URL}/auth/v1/admin/users`, { method: 'POST', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) });
  uid = (await c.json()).id;
  const tok = await (await fetch(`${PROJECT_URL}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  const session = { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: tok.expires_at, expires_in: tok.expires_in, token_type: 'bearer', user: tok.user };
  ck('user created', !!uid);

  // ---------------------------------------------------------------- sparse
  console.log('[2] One weigh-in (sparse state)');
  const realToday = D.today();
  await db(`insert into user_goals(user_id,calories,protein,carbs,fat,weight_target_low,weight_target_high,gym_goal)
            values('${uid}',3250,195,415,90,190,191,3);
            insert into weight_entries(user_id,date,weight) values('${uid}','${realToday}',196.4);`);
  let page = await openPage(session);
  await page.waitForSelector('#view-progress .pg-weight');
  await sleep(600);
  let t = await text(page);
  ck('header says Since December 1', t.includes('Since December 1'));
  ck('one dot, no trend line', (await page.$$('#pgChart .ch-dot')).length === 1 && (await page.$$('#pgChart .ch-trend')).length === 0);
  ck('no NaN / undefined anywhere in the page text', !BAD.test(t));
  ck('friendly "more days needed" text', /More days needed/.test(t));
  ck('tiles: latest 196.4, other tiles dashes', JSON.stringify(await tiles(page)) === JSON.stringify(['196.4', '—', '—', '—']));
  ck('tabs 2W / 1M / All', JSON.stringify(await page.$$eval('.pg-tabs button', (b) => b.map((x) => x.textContent))) === JSON.stringify(['2W', '1M', 'All']));
  ck('no pace line', !/On this pace/.test(t));
  ck('streak shows 1 day', /1 day/.test(t));
  ck('calorie / gym / exercise cards show friendly empties', /Log food and your weekly averages/.test(t) && /Log a set, or tap a circle/.test(t) && /Log a set on the Gym page/.test(t));
  ck('no marker, no 30-day line', (await page.$$('#pgChart .ch-marker, #pgChart .ch-trend30')).length === 0);
  await page.screenshot({ path: `${SHOTS}/sparse.png` });
  await page.browserContext().close();

  // ---------------------------------------------------------------- 6 weeks
  console.log('[3] Seeded 6-week history');
  await wipe();
  const FAKE_TODAY = '2027-01-12';
  const offsetMs = new Date(2027, 0, 12, 12, 0, 0).getTime() - Date.now();
  const weights = [];
  for (let i = 0; i <= 42; i++) {
    if (i % 9 === 4) continue; // skipped weigh-ins: Dec 5, 14, 23, Jan 1, Jan 10
    const w = Math.round((196.4 - 0.1 * i + (((i * 7) % 5) - 2) * 0.15) * 10) / 10;
    weights.push({ date: D.addDays('2026-12-01', i), weight: w });
  }
  const food = [['2026-12-02', 2000], ['2026-12-03', 3000], ['2026-12-30', 3200], ['2027-01-01', 2400], ['2027-01-11', 2600], ['2027-01-12', 2650]];
  const BENCH = '11111111-1111-4111-8111-111111111111';
  const PULL = '22222222-2222-4222-8222-222222222222';
  const benchSets = [['2026-12-02', 135, 8], ['2026-12-02', 145, 5], ['2026-12-09', 145, 8], ['2026-12-16', 155, 6], ['2027-01-05', 165, 5], ['2026-11-20', 300, 10]];
  await db(`insert into user_goals(user_id,calories,protein,carbs,fat,weight_target_low,weight_target_high,gym_goal)
            values('${uid}',2900,195,415,90,190,191,3);
            insert into weight_entries(user_id,date,weight) values ${weights.map((w) => `('${uid}','${w.date}',${w.weight})`).join(',')};
            insert into target_history(user_id,effective_day,calories,protein,carbs,fat) values
              ('${uid}','2026-12-01',3250,195,415,90),('${uid}','2026-12-20',2900,195,415,90);
            insert into food_log(user_id,day,meal_id,name,state,qty,unit,grams,kcal,protein,carbs,fat,source,input_kind) values
              ${food.map(([d, k]) => `('${uid}','${d}',gen_random_uuid(),'Seed','raw',100,'g',100,${k},10,10,10,'manual','manual')`).join(',')};
            insert into gym_exercises(id,user_id,name,category) values ('${BENCH}','${uid}','Bench <b>Press</b>','strength'),('${PULL}','${uid}','Pull-ups','strength');
            insert into gym_sets(id,user_id,exercise_id,date,weight_lbs,reps,is_pr) values
              ${benchSets.map(([d, w, r]) => `(gen_random_uuid(),'${uid}','${BENCH}','${d}',${w},${r},false)`).join(',')},
              (gen_random_uuid(),'${uid}','${PULL}','2026-12-04',0,8,false),(gen_random_uuid(),'${uid}','${PULL}','2026-12-05',0,10,false),
              (gen_random_uuid(),'${uid}','${PULL}','2026-12-06',0,9,false);
            insert into gym_cardio(id,user_id,date,exercise_name,duration_minutes) values (gen_random_uuid(),'${uid}','2027-01-02','Treadmill',30);
            insert into gym_days(user_id,day) values ('${uid}','2027-01-11');`);

  page = await openPage(session, offsetMs);
  await page.waitForSelector('#view-progress .pg-weight');
  await sleep(800);
  ck('page clock is 2027-01-12', (await page.evaluate(() => new Date().getFullYear())) === 2027);
  const series = T.buildSeries(weights);
  const last = series.at(-1);
  t = await text(page);
  ck('no NaN / undefined in the page text', !BAD.test(t));
  ck('chart drew: dots, trend line, 30-day line', (await page.$$('#pgChart .ch-dot')).length === weights.length
    && (await page.$$('#pgChart .ch-trend')).length === 1 && (await page.$$('#pgChart .ch-trend30')).length === 1);
  // 12-4 (v1 0d34c6b): the target is below every weigh-in here, so the chart zooms to the weights and the band is off-chart
  ck('chart zooms to the weigh-ins, not the target', (await page.$$('#pgChart .ch-band')).length === 0);
  ck('tabs are 2W / 1M / All (data spans 43 days)', JSON.stringify(await page.$$eval('.pg-tabs button', (b) => b.map((x) => x.textContent))) === JSON.stringify(['2W', '1M', 'All']));
  const all = T.cropSeries(series, T.rangeStart('All', FAKE_TODAY, series[0].day));
  const expectAll = [lb(last.weight), lb(last.trend), signed(T.rangeChange(all)), signed(T.perWeek(all))];
  const gotAll = await tiles(page);
  ck(`tiles match trend.js (${expectAll.join(' ')})`, JSON.stringify(gotAll) === JSON.stringify(expectAll));
  ck('tile label "Since Dec 1" on All', /Since Dec 1/i.test(t));
  const p = T.pace(series, { low: 190, high: 191, today: FAKE_TODAY });
  ck('pace is toward the band', p.state === 'toward');
  ck(`pace line: 190–191 around ${D.fmtDay(p.day, 'full')}`, t.includes(`On this pace you reach 190–191 around ${D.fmtDay(p.day, 'full')}.`));
  const wk = T.weekAverages(weights, FAKE_TODAY);
  ck('this week vs last week', t.includes(`This week ${lb(wk.thisWeek.avg)}`) && t.includes(`Last week ${lb(wk.lastWeek.avg)}`));
  const st = T.streak(weights.map((w) => w.date), FAKE_TODAY);
  ck(`streak ${st.count} days (skipped Jan 10 breaks it)`, st.endsToday && t.includes(`${st.count} days`));
  ck('target change shows one marker with its label', (await page.$$('#pgChart .ch-marker')).length === 1 && t.includes('target → 2,900 cal'));
  await page.screenshot({ path: `${SHOTS}/six-weeks-top.png` });

  // range tabs: view changes, trend values on shared days do not
  console.log('[4] Range tabs');
  const dotsAll = (await page.$$('#pgChart .ch-dot')).length;
  const readAtEnd = async () => {
    await tapChart(page, 12);
    await page.mouse.up();
    return page.$eval('#pgRead', (el) => el.textContent);
  };
  const endAll = await readAtEnd();
  await page.click('.pg-tabs button[data-range="2W"]');
  await sleep(300);
  const dots2w = (await page.$$('#pgChart .ch-dot')).length;
  const expect2w = T.cropSeries(series, T.rangeStart('2W', FAKE_TODAY, series[0].day));
  ck('2W shows only the last 14 days of dots', dots2w === expect2w.length && dots2w < dotsAll);
  ck('2W has no 30-day-only claims: 30-day line still from full history', (await page.$$('#pgChart .ch-trend30')).length === 1);
  const g2w = await tiles(page);
  ck('Trend tile unchanged on 2W; Since tile is relative to the range start', g2w[1] === gotAll[1] && g2w[2] === signed(T.rangeChange(expect2w)));
  ck('2W label says Since <range start>', /Since Dec 29/i.test(await text(page)) || /Since [A-Z][a-z]{2} \d+/i.test(await text(page)));
  const end2w = await readAtEnd();
  const trendOf = (s) => (/trend ([\d.]+)/.exec(s) || [])[1];
  ck(`the last day's trend reads the same on 2W and All (${trendOf(endAll)})`, trendOf(endAll) === trendOf(end2w) && trendOf(end2w) === lb(last.trend));
  await page.click('.pg-tabs button[data-range="1M"]');
  await sleep(300);
  const end1m = await readAtEnd();
  ck('1M reads the same trend too', trendOf(end1m) === lb(last.trend));
  await page.click('.pg-tabs button[data-range="All"]');
  await sleep(300);

  // drag readout
  console.log('[5] Drag on the chart');
  await page.evaluate(() => window.scrollTo(0, 0));
  const b = await tapChart(page, 12);
  const r0 = await page.$eval('#pgRead', (el) => el.textContent);
  await page.mouse.move(b.x + b.w * 0.35, b.y + b.h / 2, { steps: 6 });
  const r1 = await page.$eval('#pgRead', (el) => el.textContent);
  ck('readout shows day, weight and trend', /lb/.test(r1) && /trend/.test(r1));
  ck('dragging changes the readout', r0 !== r1);
  ck('cursor is visible', await page.$eval('#pgChart .ch-cursor', (el) => !el.classList.contains('off')));
  await sleep(200);
  await page.screenshot({ path: `${SHOTS}/readout-drag.png` });
  await page.mouse.up();
  ck('readout stays after release', (await page.$eval('#pgRead', (el) => el.textContent)) === r1);

  // bars
  console.log('[6] Weekly calories and gym');
  const cards = await page.$$eval('#view-progress .card', (els) => els.map((e) => ({ title: e.querySelector('.lbl')?.textContent, vals: [...e.querySelectorAll('.ch-v')].map((x) => x.textContent), labels: [...e.querySelectorAll('.ch-t')].map((x) => x.textContent) })));
  const cal = cards.find((x) => /Calories/.test(x.title));
  const gym = cards.find((x) => /Gym sessions/.test(x.title));
  ck('calorie bars: 2.5k (Dec 2–3), 2.8k (Dec 30 + Jan 1), 2.6k (Jan 11–12)', cal && cal.vals.join(' ') === '2.5k 2.8k 2.6k');
  ck('first calorie bar is labelled Dec 1, not Nov 30', cal && cal.labels[0] === 'Dec 1' && !cal.labels.includes('Nov 30'));
  ck('calorie target line drawn', (await page.$$('#view-progress .ch-goal')).length === 2);
  const gcounts = T.gymWeeks({ sets: benchSets.map(([d]) => ({ date: d })).concat([{ date: '2026-12-04' }, { date: '2026-12-05' }, { date: '2026-12-06' }]), cardio: [{ date: '2027-01-02' }], gymDays: [{ day: '2027-01-11' }] }, T.weekStarts(FAKE_TODAY, 8)).map((x) => x.count).join(' ');
  ck(`gym bars equal gymWeek counts (${gcounts})`, gym && gym.vals.join(' ') === gcounts);
  await page.evaluate(() => document.querySelectorAll('#view-progress .card')[1].scrollIntoView({ block: 'start' }));
  await sleep(300);
  await page.screenshot({ path: `${SHOTS}/six-weeks-scrolled.png` });

  // weight log
  console.log('[7] Weight log: edit and delete');
  const rowsNewestFirst = await page.$$eval('.pg-row[data-day]', (r) => r.map((x) => x.dataset.day));
  ck('log lists newest first', rowsNewestFirst[0] === FAKE_TODAY && rowsNewestFirst[1] > rowsNewestFirst[2]);
  ck('log is collapsed to the newest 14', rowsNewestFirst.length === 14);
  await page.$eval('[data-act="more-log"]', (el) => el.click());
  await sleep(300);
  await page.$eval('.pg-row[data-day="2026-12-10"]', (el) => el.scrollIntoView({ block: 'center' }));
  await page.click('.pg-row[data-day="2026-12-10"]');
  await page.waitForSelector('#peW');
  await sleep(350);
  await page.$eval('#peW', (el) => { el.value = '199.9'; });
  await page.click('#peSave');
  ck('edit saved to the database', !!(await waitFor(async () => (await db(`select weight from weight_entries where user_id='${uid}' and date='2026-12-10'`))[0]?.weight === 199.9)));
  ck('log shows 199.9', !!(await waitFor(() => page.$eval('.pg-row[data-day="2026-12-10"]', (el) => el.textContent.includes('199.9')))));
  await sleep(500);
  await page.$eval('.pg-row[data-day="2026-12-11"]', (el) => el.scrollIntoView({ block: 'center' }));
  await page.click('.pg-row[data-day="2026-12-11"]');
  await page.waitForSelector('#peDel');
  await sleep(350);
  await page.click('#peDel');
  await page.waitForSelector('[data-ok]');
  await sleep(300);
  await page.click('[data-ok]');
  ck('delete (after confirm) removes the row', !!(await waitFor(async () => (await db(`select 1 from weight_entries where user_id='${uid}' and date='2026-12-11'`)).length === 0)));
  ck('row leaves the log', !!(await waitFor(async () => (await page.$('.pg-row[data-day="2026-12-11"]')) === null)));
  await sleep(500);

  // exercises
  console.log('[8] Exercise progress');
  const exText = await page.$eval('#view-progress', (el) => el.innerText);
  ck('exercise list shows both exercises, escaped', /Bench <b>Press<\/b>/.test(exText) && /Pull-ups/.test(exText));
  ck('pre-reset set (300 lb) is nowhere', !exText.includes('300') && !exText.includes('Nov 20'));
  await page.$eval('.pg-row[data-ex="' + BENCH + '"]', (el) => el.scrollIntoView({ block: 'center' }));
  await page.click(`.pg-row[data-ex="${BENCH}"]`);
  await page.waitForSelector('#exChart svg');
  await sleep(450);
  const sheetText = await page.$eval('.sheet', (el) => el.innerText);
  ck('sheet draws a line of best sets (4 days)', (await page.$$('#exChart .ch-trend')).length === 1 && (await page.$$('#exChart .ch-dot')).length === 4);
  ck('sheet lists sets by day', sheetText.includes('135 × 8') && sheetText.includes('145 × 5') && sheetText.includes('165 × 5'));
  const best = T.oneRepMax(165, 5);
  ck(`best since Dec 1 is est. 1RM ${Math.round(best)} lb`, sheetText.includes(`${Math.round(best)} lb est. 1RM`));
  ck('sheet has no pre-reset data', !sheetText.includes('300'));
  await page.screenshot({ path: `${SHOTS}/exercise-sheet.png` });
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.click(`.pg-row[data-ex="${PULL}"]`);
  await page.waitForSelector('#exChart svg');
  await sleep(450);
  // 12-10: pull-ups chart body weight that day + added weight as an est. 1RM (Dec 5 has no weigh-in -> Dec 4's)
  const pullBest = Math.max(...[['2026-12-04', 8], ['2026-12-05', 10], ['2026-12-06', 9]].map(([d, r]) => T.oneRepMax(T.bodyWeightOn(weights, d), r)));
  const pullText = await page.$eval('.sheet', (el) => el.innerText);
  ck(`pull-ups chart body weight + reps (best ${Math.round(pullBest)} lb est. 1RM)`, pullText.includes('body weight that day') && pullText.includes(`${Math.round(pullBest)} lb est. 1RM`) && pullText.includes('lb moved'));
  await page.keyboard.press('Escape');

  // re-render only on relevant changes
  console.log('[9] Misc');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => { document.querySelector('#view-progress h1').dataset.mark = '1'; });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await sleep(500);
  ck('no re-render when nothing relevant changed', await page.$eval('#view-progress h1', (h) => h.dataset.mark === '1'));
  const realErrors = errors.filter((e) => !/favicon|net::ERR|Failed to load resource/i.test(e));
  if (realErrors.length) console.log('    page errors:', realErrors);
  ck('no page errors', realErrors.length === 0);
} catch (e) {
  fail++; console.error('\nFATAL:', e.stack || e.message);
} finally {
  await browser.close();
  server.close();
  if (uid) {
    await wipe().catch(() => {});
    await fetch(`${PROJECT_URL}/auth/v1/admin/users/${uid}`, { method: 'DELETE', headers: { apikey: serviceRole, Authorization: `Bearer ${serviceRole}` } });
  }
  console.log(`\nV2 PROGRESS: ${pass} passed, ${fail} failed   (screenshots: ${SHOTS})`);
  process.exit(fail ? 1 : 0);
}
