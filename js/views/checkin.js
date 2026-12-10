// Thursday check-in (Ryan 12-10): front + side progress photo every Thursday, waist every other Thursday.
// Today shows a card (and, once each check-in Thursday, a pop-up); Progress lists every dated photo and waist.
// Photos live in the private 'progress-photos' bucket under <user_id>/ (only he can read them); the row in
// progress_photos goes through the store like every other table. A photo upload needs a connection.
import { store } from '../store.js';
import { today, fmtDay } from '../lib/dates.js';
import { esc, sheet, toast, busy, confirmSheet } from '../ui.js';
import { jpegBlob } from '../api.js';
import { getToken, refresh, storedSession } from '../auth.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';
import {
  POSES, poseLabel, checkinStatus, showCard, shouldPrompt, upcoming, photoDays, waistLog, photoPath,
} from '../lib/checkin.js';

export const CHECKIN_TABLES = ['measurements', 'progress_photos'];
const BUCKET = 'progress-photos';
const MAX_SIDE = 2048; // big enough to compare week to week (and for later analysis), small enough for a cell upload
const QUALITY = 0.88;
const UPLOAD_TIMEOUT_MS = 60 * 1000;
const POPUP_KEY = 'physiq:checkin-popup:';
const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const inches = (n) => `${(Math.round(Number(n) * 10) / 10).toFixed(1)}`;
const signed = (n) => (Math.abs(n) < 0.05 ? '0.0' : `${n < 0 ? '−' : '+'}${Math.abs(n).toFixed(1)}`);
const longDay = (day) => `${fmtDay(day, 'wd')}, ${fmtDay(day, 'full')}`; // Thu, Dec 10, 2026

export function status(day = today()) {
  return checkinStatus({ day, photos: store.all('progress_photos'), measurements: store.all('measurements') });
}

// ---------- Today card ----------

export function todayCard(day) {
  const st = status(day);
  if (!showCard(st)) return '';
  const head = st.isThursday ? 'Thursday check-in' : `Check-in · ${fmtDay(st.thursday, 'short')}`;
  const items = st.items.map((i) => {
    const act = i.key === 'waist' ? 'data-act="ci-waist"' : `data-act="ci-photo" data-pose="${i.key}"`;
    const val = i.key === 'waist' && i.done ? `<small>${inches(i.value)} in</small>` : '';
    return `<button class="ci-item${i.done ? ' done' : ''}" ${act}><i>${i.done ? CHECK : ''}</i><span>${esc(i.label)}${val}</span></button>`;
  }).join('');
  const { next, nextWaist } = upcoming(day);
  const foot = st.done
    ? `All done · next ${esc(fmtDay(next, 'short'))}${nextWaist === next ? ', with waist' : ''}`
    : st.isThursday ? `Photos every Thursday${st.waistDue ? ', waist this week too' : ' · waist next week'}` : `Still to do: ${esc(st.left.map((i) => i.label.toLowerCase()).join(', '))}`;
  return `<div class="card ci-card"><div class="lbl">${esc(head)}</div>
    <div class="ci-items">${items}</div><div class="sub ci-foot">${foot}</div></div>`;
}

// ---------- Progress card ----------

export function progressCard(showAll) {
  const photos = store.all('progress_photos');
  const waist = waistLog(store.all('measurements'));
  const day = today();
  const { next, nextWaist } = upcoming(day);
  const st = status(day);
  const nextText = st.started
    ? (st.done ? `Next check-in ${esc(fmtDay(next, 'short'))}${nextWaist === next ? ' (photos + waist)' : ' (photos)'}` : `This week's check-in: ${esc(st.left.map((i) => i.label.toLowerCase()).join(', '))} still to do`)
    : 'Front + side photo every Thursday, waist every other Thursday.';

  let waistHtml = '';
  if (waist.length) {
    const first = waist[waist.length - 1];
    const since = waist.length > 1 ? `<span class="pg-delta">${signed(waist[0].waist - first.waist)} since ${esc(fmtDay(first.day, 'md'))}</span>` : '';
    const rows = waist.slice(0, showAll ? undefined : 6).map((w) => `<button class="pg-row" data-act="ci-waist" data-wday="${esc(w.day)}">
        <span><b>${esc(longDay(w.day))}</b></span>
        <span class="pg-val">${inches(w.waist)} in<small>${w.change == null ? '' : signed(w.change)}</small></span></button>`).join('');
    waistHtml = `<div class="pg-line"><span>Waist <b>${inches(waist[0].waist)} in</b></span>${since}</div><div class="pg-list">${rows}</div>`;
  }

  const days = photoDays(photos);
  let photoHtml = '';
  if (days.length) {
    const rows = days.slice(0, showAll ? undefined : 8).map((d) => `<div class="pg-row ci-prow"><span><b>${esc(longDay(d.day))}</b></span>
        <span class="ci-links">${d.photos.map((p) => `<button class="link" data-act="ci-view" data-photo="${esc(p.id)}">${esc(poseLabel(p.pose))}</button>`).join('')}</span></div>`).join('');
    photoHtml = `<div class="pg-line"><span>Photos <b>${photos.length}</b></span><span>tap to open</span></div><div class="pg-list">${rows}</div>`;
  }
  const more = (waist.length > 6 || days.length > 8)
    ? `<button class="linkbtn" data-act="${showAll ? 'ci-fewer' : 'ci-more'}">${showAll ? 'Show fewer' : 'Show all'}</button>` : '';
  return `<div class="card ci-prog"><div class="lbl">Check-ins</div><div class="sub">${nextText}</div>
    ${waistHtml}${photoHtml}${more}
    <div class="ci-add"><button class="btn ghost" data-act="ci-photo" data-pose="front">Add photo</button><button class="btn ghost" data-act="ci-waist">Log waist</button></div></div>`;
}

/** Click handler shared by Today and Progress. Returns true when it handled the tap. */
export function handle(b) {
  const act = b.dataset.act;
  if (act === 'ci-photo') { pickPhoto(b.dataset.pose || 'front'); return true; }
  if (act === 'ci-waist') { openWaistSheet(b.dataset.wday); return true; }
  if (act === 'ci-view') { openPhoto(b.dataset.photo); return true; }
  return false;
}

// ---------- storage (photos) ----------

async function storageFetch(method, path, { body, headers = {}, timeoutMs = 20000 } = {}) {
  const send = async (token) => {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      return await fetch(`${SUPABASE_URL}/storage/v1/${path}`, {
        method, body, signal: ac.signal,
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, ...headers },
      });
    } finally {
      clearTimeout(t);
    }
  };
  let res = await send(await getToken());
  // Storage answers an expired sign-in with 400/401/403: refresh once and try again.
  if (!res.ok && [400, 401, 403].includes(res.status)) {
    const fresh = await refresh();
    if (fresh) res = await send(fresh);
  }
  return res;
}

const objectPath = (path) => path.split('/').map(encodeURIComponent).join('/');

async function upload(path, blob) {
  const res = await storageFetch('POST', `object/${BUCKET}/${objectPath(path)}`, {
    body: blob, headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, timeoutMs: UPLOAD_TIMEOUT_MS,
  });
  if (!res.ok) throw new Error(`upload ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
}

const viewCache = new Map(); // path → object URL, for this session
async function photoUrl(path) {
  if (viewCache.has(path)) return viewCache.get(path);
  const res = await storageFetch('GET', `object/authenticated/${BUCKET}/${objectPath(path)}`, { timeoutMs: 30000 });
  if (!res.ok) throw new Error(`photo ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  viewCache.set(path, url);
  return url;
}

function deleteObject(path) {
  return storageFetch('DELETE', `object/${BUCKET}/${objectPath(path)}`).catch(() => null);
}

// ---------- add a photo ----------

/** Opens the iPhone's photo picker (camera or library); the save sheet follows. Must run inside the tap. */
export function pickPhoto(pose) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
  document.body.appendChild(input);
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    input.remove();
    if (file) openSaveSheet(file, pose);
  }, { once: true });
  setTimeout(() => input.remove(), 10 * 60 * 1000);
  input.click();
}

function openSaveSheet(file, firstPose) {
  const preview = URL.createObjectURL(file);
  let pose = POSES.some((p) => p.key === firstPose) ? firstPose : 'front';
  sheet({
    title: 'Progress photo',
    onClose: () => setTimeout(() => URL.revokeObjectURL(preview), 1000),
    render(body, close) {
      const day = today();
      body.innerHTML = `<img class="ci-preview" alt="" src="${preview}">
        <div class="seg ci-pose">${POSES.map((p) => `<button data-pose="${p.key}" class="${p.key === pose ? 'on' : ''}">${esc(p.label)}</button>`).join('')}</div>
        <div class="field-row"><label for="ciDate">Date</label>
          <input id="ciDate" class="field" type="date" value="${day}" max="${day}"></div>
        <p class="hint" id="ciHint"></p>
        <button class="btn wide" id="ciSave">Save photo</button>`;
      const date = body.querySelector('#ciDate');
      const hint = body.querySelector('#ciHint');
      const existing = () => store.all('progress_photos').find((p) => p.day === date.value && p.pose === pose);
      const showHint = () => { hint.textContent = existing() ? `Replaces the ${pose} photo from that day.` : ''; };
      body.querySelector('.ci-pose').addEventListener('click', (e) => {
        const b = e.target.closest('[data-pose]');
        if (!b) return;
        pose = b.dataset.pose;
        body.querySelectorAll('.ci-pose button').forEach((x) => x.classList.toggle('on', x === b));
        showHint();
      });
      date.addEventListener('change', showHint);
      showHint();
      const btn = body.querySelector('#ciSave');
      btn.onclick = () => busy(btn, (async () => {
        const d = date.value;
        if (!d || d > today()) { hint.textContent = 'Pick today or an earlier day'; return; }
        if (navigator.onLine === false) { hint.textContent = "You're offline. Photos need a connection; try again when you have signal."; return; }
        const session = storedSession();
        const userId = session ? session.user.id : null;
        if (!userId) { hint.textContent = 'Signed out. Open Settings and sign in again.'; return; }
        const old = existing();
        const id = crypto.randomUUID();
        const path = photoPath(userId, d, pose, id);
        try {
          btn.textContent = 'Saving…';
          const { blob } = await jpegBlob(file, MAX_SIDE, QUALITY);
          await upload(path, blob);
        } catch (e) {
          btn.textContent = 'Save photo';
          hint.textContent = e && e.name === 'AbortError' ? 'That took too long. Check your signal and try again.' : 'The photo did not upload. Try again.';
          return;
        }
        store.put('progress_photos', { id, day: d, pose, path });
        if (old) { store.remove('progress_photos', old.id); deleteObject(old.path); }
        close();
        toast(`${poseLabel(pose)} photo saved · ${fmtDay(d, 'md')}`);
      })());
    },
  });
}

// ---------- view a photo ----------

function openPhoto(id) {
  const row = store.all('progress_photos').find((p) => p.id === id);
  if (!row) return;
  sheet({
    title: `${poseLabel(row.pose)} · ${longDay(row.day)}`,
    render(body, close) {
      body.innerHTML = `<div class="ci-view"><p class="hint" id="ciLoad">Loading photo…</p></div>
        <button class="btn danger wide" id="ciDel">Delete this photo</button>`;
      const box = body.querySelector('.ci-view');
      photoUrl(row.path).then((url) => {
        box.innerHTML = `<img class="ci-full" alt="${esc(poseLabel(row.pose))} photo, ${esc(fmtDay(row.day, 'full'))}" src="${url}">`;
      }).catch(() => {
        box.innerHTML = '<p class="hint">Could not load the photo. Check your signal and try again.</p>';
      });
      body.querySelector('#ciDel').onclick = async () => {
        if (!(await confirmSheet(`Delete the ${row.pose} photo from ${fmtDay(row.day, 'full')}? This can't be undone.`, 'Delete'))) return;
        store.remove('progress_photos', row.id);
        deleteObject(row.path);
        viewCache.delete(row.path);
        close();
        toast('Photo deleted');
      };
    },
  });
}

// ---------- waist ----------

export function openWaistSheet(editDay) {
  const rows = store.all('measurements');
  const editing = editDay ? rows.find((m) => m.day === editDay && m.waist_in != null) : null;
  sheet({
    title: editing ? `Waist · ${fmtDay(editing.day, 'full')}` : 'Log waist',
    render(body, close) {
      const day = editing ? editing.day : today();
      body.innerHTML = `<div class="field-row"><label for="ciW">Waist (inches)</label>
          <input id="ciW" class="field" type="text" inputmode="decimal" autocomplete="off" placeholder="0.0" value="${editing ? inches(editing.waist_in) : ''}"></div>
        ${editing ? '' : `<div class="field-row"><label for="ciWDate">Date</label>
          <input id="ciWDate" class="field" type="date" value="${day}" max="${today()}"></div>`}
        <p class="hint" id="ciWHint"></p>
        <button class="btn wide" id="ciWSave">Save</button>
        ${editing ? '<button class="btn danger wide" id="ciWDel">Delete this measurement</button>' : ''}`;
      const input = body.querySelector('#ciW');
      const date = body.querySelector('#ciWDate');
      const hint = body.querySelector('#ciWHint');
      const dayOf = () => (date ? date.value : day);
      const showHint = () => {
        if (editing) return;
        const m = store.all('measurements').find((r) => r.day === dayOf() && r.waist_in != null);
        hint.textContent = m ? `Replaces ${inches(m.waist_in)} in logged that day.` : '';
      };
      if (date) date.addEventListener('change', showHint);
      showHint();
      const btn = body.querySelector('#ciWSave');
      btn.onclick = () => busy(btn, Promise.resolve().then(() => {
        const v = parseFloat(input.value.replace(',', '.'));
        if (!(v >= 15 && v <= 80)) { hint.textContent = 'Enter inches, like 36.5'; return; }
        const d = dayOf();
        if (!d || d > today()) { hint.textContent = 'Pick today or an earlier day'; return; }
        const waist_in = Math.round(v * 10) / 10;
        store.put('measurements', { day: d, waist_in });
        close();
        toast(`Waist logged · ${inches(waist_in)} in`);
      }));
      const del = body.querySelector('#ciWDel');
      if (del) {
        del.onclick = async () => {
          if (!(await confirmSheet(`Delete the ${fmtDay(editing.day, 'full')} waist (${inches(editing.waist_in)} in)?`, 'Delete'))) return;
          const keep = { day: editing.day, waist_in: editing.waist_in };
          store.remove('measurements', editing.day);
          close();
          toast('Waist deleted', { undo: () => store.put('measurements', keep) });
        };
      }
      if (!editing) setTimeout(() => input.focus(), 250);
    },
  });
}

// ---------- the Thursday pop-up ----------

let prompting = false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const wasShown = (day) => { try { return !!localStorage.getItem(POPUP_KEY + day); } catch { return true; } };

/** Once per check-in Thursday, when something is still to do. Safe to call on every open of the app. */
export async function maybePrompt() {
  if (prompting) return;
  const day = today();
  if (!shouldPrompt(status(day), wasShown(day))) return;
  prompting = true;
  try {
    // The phone copy may be behind (photo taken on another device, or this version just arrived): check the server.
    await Promise.race([store.reconcile().catch(() => false), wait(6000)]);
    const st = status(day);
    if (today() !== day || !shouldPrompt(st, wasShown(day))) return;
    if (document.hidden || document.querySelector('.sheet-layer')) return; // not now; the next open tries again
    try { localStorage.setItem(POPUP_KEY + day, '1'); } catch { /* private mode: it may show again */ }
    openPrompt(st);
  } finally {
    prompting = false;
  }
}

function openPrompt(st) {
  sheet({
    title: 'Thursday check-in',
    render(body, close) {
      const want = st.waistDue ? 'Front and side photo, and your waist.' : 'Front and side photo. Waist is next week.';
      body.innerHTML = `<p class="confirm-text">${want}</p>
        <div class="ci-items ci-pop">${st.items.map((i) => {
          const act = i.key === 'waist' ? 'data-go="waist"' : `data-go="photo" data-pose="${i.key}"`;
          const val = i.key === 'waist' && i.done ? `<small>${inches(i.value)} in</small>` : '';
          return `<button class="ci-item${i.done ? ' done' : ''}" ${act}><i>${i.done ? CHECK : ''}</i><span>${esc(i.label)}${val}</span></button>`;
        }).join('')}</div>
        <button class="btn ghost wide" data-later>Later</button>`;
      body.querySelector('[data-later]').onclick = () => close();
      body.querySelector('.ci-pop').addEventListener('click', (e) => {
        const b = e.target.closest('[data-go]');
        if (!b) return;
        close();
        if (b.dataset.go === 'photo') pickPhoto(b.dataset.pose); else openWaistSheet();
      });
    },
  });
}
