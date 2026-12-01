import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
const APP_DIR = process.env.APP_DIR;
const { PROJECT_URL, getApiKeys, sql } = await import(join(APP_DIR, 'scripts/sb.mjs'));
const require = createRequire('/opt/homebrew/lib/node_modules/');
const puppeteer = require('puppeteer');
const PORT = 8761;
const MIME = { '.html':'text/html', '.js':'application/javascript', '.json':'application/json', '.png':'image/png', '.jpg':'image/jpeg' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = join(APP_DIR, p); if (!existsSync(f)) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'text/plain' }); res.end(readFileSync(f));
});
await new Promise(r => server.listen(PORT, r));
const { anon, serviceRole } = await getApiKeys();
const ts = Date.now(), email = `physiq-audit-${ts}@example.com`, password = `Test!${ts}`;
let uid;
const browser = await puppeteer.launch({ headless: 'new', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--no-sandbox'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  const c = await fetch(`${PROJECT_URL}/auth/v1/admin/users`, { method:'POST', headers:{apikey:serviceRole,Authorization:`Bearer ${serviceRole}`,'Content-Type':'application/json'}, body: JSON.stringify({ email, password, email_confirm:true }) });
  uid = (await c.json()).id;
  const tok = await (await fetch(`${PROJECT_URL}/auth/v1/token?grant_type=password`, { method:'POST', headers:{apikey:anon,'Content-Type':'application/json'}, body: JSON.stringify({ email, password }) })).json();
  const session = { access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: tok.expires_at, expires_in: tok.expires_in, token_type: 'bearer', user: tok.user };
  const page = await browser.newPage();
  let reqs = [];
  page.on('request', r => { const u = r.url(); if (/supabase\.co|physiq-api/.test(u)) reqs.push(r.method()+' '+u.replace(/https:\/\/[^/]+/,'').replace(/\?.*/,'')); });
  const logs = []; const t0 = new Map(); const times = []; page.on('request', r => t0.set(r, Date.now())); page.on('requestfinished', r => { const u=r.url(); if (/supabase\.co/.test(u) && r.method()!=='OPTIONS') times.push(Date.now()-t0.get(r)); });
  page.on('console', m => { const t = m.text(); if (/\[auth\] State changed|SIGNED_IN|Loaded \d+ weights/.test(t)) logs.push(t); });
  await page.evaluateOnNewDocument((k, v) => {
    localStorage.setItem(k, v);
    window.__charts = 0; let wrapped;
    Object.defineProperty(window, 'Chart', { configurable: true, get(){ return wrapped; }, set(v){ wrapped = new Proxy(v, { construct(t,a){ window.__charts++; return new t(...a); } }); } });
  }, 'sb-physiq-session', JSON.stringify(session));
  const report = async (label) => { await sleep(4000); const charts = await page.evaluate(() => { const n = window.__charts; window.__charts = 0; return n; }); const tally = {}; reqs.forEach(r => tally[r] = (tally[r]||0)+1); console.log(`\n== ${label}: ${reqs.length} network calls, ${charts} chart rebuilds`); Object.entries(tally).forEach(([k,v]) => console.log(`   ${v}× ${k}`)); if (logs.length) console.log('   logs:', logs.join(' | ')); reqs = []; logs.length = 0; };
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'networkidle2', timeout: 30000 });
  await report('OPEN APP (already signed in)');
  // simulate leaving + coming back
  const resume = async () => page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable:true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange',{bubbles:true})); Object.defineProperty(document, 'visibilityState', { configurable:true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange',{bubbles:true})); });
  await resume(); await report('COME BACK TO APP (1st time)');
  await resume(); await report('COME BACK TO APP again (10s later)');
  await page.evaluate(() => { _lastSyncMs = 0; }); await resume(); await report('COME BACK after >2 min');
  await page.evaluate(() => showView('macros', document.querySelector('.nav-btn'))); await report('TAP Macros tab');
  await page.evaluate(() => showView('weight', document.querySelector('.nav-btn'))); await report('TAP Weight tab');
  await page.evaluate(async () => { document.getElementById('mealDesc').value='audit test'; document.getElementById('mealCal').value='100'; await logMeal(); }); await report('LOG one meal');
  // expired-token scenario: first save after the phone slept
  const r = await page.evaluate(async () => { _sbJwt = _sbJwt.slice(0,-6)+'AAAAAA'; try { await insertMacroEntry({date:todayStr(), time:nowTime12(), description:'stale', calories:1}); return 'saved'; } catch(e) { return 'FAILED: '+e.message; } });
  console.log('\n== save with a stale token:', r); console.log('request ms:', times.join(', '));
} catch (e) { console.error('FATAL', e); } finally {
  await browser.close(); server.close();
  if (uid) { await sql(`delete from macro_entries where user_id='${uid}'; delete from weight_entries where user_id='${uid}'; delete from quick_add_presets where user_id='${uid}'; delete from user_goals where user_id='${uid}';`).catch(()=>{}); await fetch(`${PROJECT_URL}/auth/v1/admin/users/${uid}`, { method:'DELETE', headers:{apikey:serviceRole,Authorization:`Bearer ${serviceRole}`} }); }
}
