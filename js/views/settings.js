// Settings sheet: targets, weight target, gym goal, smoke-free date, My foods, export, version, sync, sign out.
import { store } from '../store.js';
import * as auth from '../auth.js';
import { today } from '../lib/dates.js';
import { esc, sheet, toast, busy, confirmSheet } from '../ui.js';
import { renderMyFoodsManager } from './food.js'; // hook: the food helper fills this in

const num = (v) => (v == null || v === '' ? '' : String(+v));

function askVersion() {
  return new Promise((resolve) => {
    if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return resolve(null);
    const done = (v) => { navigator.serviceWorker.removeEventListener('message', onMsg); resolve(v); };
    const onMsg = (e) => { if (e.data && e.data.type === 'version') done(e.data.version); };
    navigator.serviceWorker.addEventListener('message', onMsg);
    navigator.serviceWorker.controller.postMessage('version');
    setTimeout(() => done(null), 1500);
  });
}

async function checkForUpdate() {
  const reg = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration());
  if (!reg) { toast('Updates are not available here'); return; }
  toast('Checking for an update…');
  await reg.update().catch(() => {});
  const w = reg.installing || reg.waiting;
  if (w) {
    await new Promise((resolve) => {
      if (w.state === 'activated') return resolve();
      w.addEventListener('statechange', () => { if (w.state === 'activated' || w.state === 'redundant') resolve(); });
      setTimeout(resolve, 15000);
    });
  }
  // Always reload: a version that already installed in the background is only used after a reload.
  location.reload();
}

function csvCell(v) {
  if (v == null) return '';
  const s = Array.isArray(v) ? `{${v.join(',')}}` : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows) {
  const cols = [...rows.reduce((set, r) => { Object.keys(r).forEach((k) => set.add(k)); return set; }, new Set())];
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
}

async function exportData() {
  const names = ['weights', 'food_log', 'foods', 'gym_sets', 'gym_cardio', 'gym_exercises', 'gym_days', 'fasts', 'target_history', 'measurements', 'progress_photos'];
  const files = names.filter((n) => store.all(n).length)
    .map((n) => new File([toCsv(store.all(n))], `physiq-${n}-${today()}.csv`, { type: 'text/csv' }));
  if (!files.length) { toast('Nothing to export yet'); return; }
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files }); } catch { /* cancelled */ }
    return;
  }
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
}

export function open() {
  sheet({
    title: 'Settings',
    render(body, close) {
      const s = store.one('settings');
      body.innerHTML = `
        <div class="set-section" style="margin-top:12px"><h3>Daily targets</h3>
          <div class="field-pair">
            <div class="field-row"><label for="sCal">Calories</label><input id="sCal" class="field" inputmode="numeric" value="${num(s.calories)}"></div>
            <div class="field-row"><label for="sPro">Protein (g)</label><input id="sPro" class="field" inputmode="numeric" value="${num(s.protein)}"></div>
            <div class="field-row"><label for="sCarb">Carbs (g)</label><input id="sCarb" class="field" inputmode="numeric" value="${num(s.carbs)}"></div>
            <div class="field-row"><label for="sFat">Fat (g)</label><input id="sFat" class="field" inputmode="numeric" value="${num(s.fat)}"></div>
          </div>
          <p class="hint">Each change is recorded with its date, so the charts show when a target moved.</p></div>
        <div class="set-section"><h3>Weight target (lb)</h3>
          <div class="field-pair">
            <div class="field-row"><label for="sLow">Low</label><input id="sLow" class="field" inputmode="decimal" value="${num(s.weight_target_low)}"></div>
            <div class="field-row"><label for="sHigh">High</label><input id="sHigh" class="field" inputmode="decimal" value="${num(s.weight_target_high)}"></div>
          </div></div>
        <div class="set-section"><h3>Gym sessions per week</h3>
          <div class="seg" id="sGym">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<button type="button" data-n="${n}" class="${n === Number(s.gym_goal) ? 'on' : ''}">${n}</button>`).join('')}</div></div>
        <div class="set-section"><h3>Smoke-free start date</h3>
          <input id="sSmoke" class="field" type="date" value="${esc(s.smoke_free_start || '')}" max="${today()}"></div>
        <button class="btn wide" id="sSave">Save changes</button>
        <div class="set-section"><h3>My foods</h3><div id="sFoods"></div></div>
        <div class="set-section"><h3>Data</h3>
          <div class="set-line"><span>Export data (CSV)</span><button class="btn ghost" id="sExport">Export</button></div></div>
        <div class="set-section"><h3>Sync</h3>
          <div class="set-line"><span id="sSync"></span><button class="btn ghost" id="sSyncNow">Sync now</button></div></div>
        <div class="set-section"><h3>App</h3>
          <div class="set-line"><span>Version <span class="muted" id="sVer">…</span></span><button class="btn ghost" id="sUpdate">Check for update</button></div></div>
        <div class="set-section"><button class="btn danger wide" id="sOut">Sign out</button></div>`;
      const $ = (id) => body.querySelector('#' + id);

      let gym = Number(s.gym_goal) || 3;
      $('sGym').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-n]');
        if (!b) return;
        gym = Number(b.dataset.n);
        $('sGym').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      });

      const readNum = (id, { min = 0, max = Infinity, blank = false } = {}) => {
        const raw = $(id).value.trim().replace(',', '.');
        if (raw === '' && blank) return null;
        const v = Number(raw);
        return raw !== '' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
      };
      const save = $('sSave');
      save.onclick = () => busy(save, Promise.resolve().then(() => {
        const calories = readNum('sCal', { min: 500, max: 20000 });
        const protein = readNum('sPro', { max: 1000 });
        const carbs = readNum('sCarb', { max: 2000 });
        const fat = readNum('sFat', { max: 1000 });
        const low = readNum('sLow', { min: 50, max: 700, blank: true });
        const high = readNum('sHigh', { min: 50, max: 700, blank: true });
        if ([calories, protein, carbs, fat, low, high].includes(undefined)) { toast('Check the numbers'); return; }
        if ((low == null) !== (high == null)) { toast('Set both ends of the weight target'); return; }
        if (low != null && low > high) { toast('Low must be below high'); return; }
        const smoke = $('sSmoke').value || null;
        store.put('settings', {
          calories, protein, carbs, fat, weight_target_low: low, weight_target_high: high,
          gym_goal: gym, smoke_free_start: smoke,
        });
        toast('Saved');
        close();
      }));

      renderMyFoodsManager($('sFoods'));

      const syncLine = () => {
        const st = store.state();
        $('sSync').textContent = st.pending ? `Not synced: ${st.pending}` : 'All synced';
      };
      syncLine();
      const off = store.on('sync', syncLine);
      const syncBtn = $('sSyncNow');
      syncBtn.onclick = () => busy(syncBtn, store.syncNow().then(() => store.reconcile()).then(() => {
        const st = store.state();
        toast(st.pending ? `Not synced: ${st.pending}` : 'Synced');
      }));

      $('sExport').onclick = exportData;
      askVersion().then((v) => { $('sVer').textContent = v || 'not installed as an app yet'; });
      const upd = $('sUpdate');
      upd.onclick = () => busy(upd, checkForUpdate());

      $('sOut').onclick = async () => {
        const pending = store.pending();
        const ok = await confirmSheet(
          pending ? `Sign out? ${pending} unsynced change${pending === 1 ? '' : 's'} on this phone will be lost.` : 'Sign out of Physiq?',
          'Sign out',
        );
        if (!ok) return;
        off();
        await store.reset();
        await auth.signOut();
        location.reload();
      };
    },
  });
}
