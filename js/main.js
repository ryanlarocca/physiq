// Boot, tab router, view registry, the + button, the "not synced" mark.
import * as auth from './auth.js';
import { store } from './store.js';
import { today } from './lib/dates.js';
import { watchErrors, setVersion } from './lib/report.js';
import * as todayView from './views/today.js';
import * as foodView from './views/food.js';
import * as gymView from './views/gym.js';
import * as progressView from './views/progress.js';
import * as addfood from './views/addfood.js';
import * as checkin from './views/checkin.js';
import { bindViewport, fitMenu } from './ui.js';

const VIEWS = { today: todayView, food: foodView, gym: gymView, progress: progressView };
const TABS = Object.keys(VIEWS);
const $ = (id) => document.getElementById(id);

let started = false;
let current = null;
const scrollAt = {};

export function go(tab) {
  if (!TABS.includes(tab)) tab = 'today';
  if (location.hash !== `#${tab}`) { history.replaceState(null, '', `#${tab}`); }
  show(tab);
}

function show(tab) {
  if (current) scrollAt[current] = window.scrollY;
  current = tab;
  for (const t of TABS) {
    const el = $(`view-${t}`);
    el.hidden = t !== tab;
  }
  document.querySelectorAll('#menu [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  VIEWS[tab].show();
  window.scrollTo(0, scrollAt[tab] || 0);
  fitMenu();
}

function openAdd() {
  const day = current === 'food' && typeof foodView.shownDay === 'function' ? foodView.shownDay() : today();
  addfood.open({ day });
}

function updateSyncMark(s) {
  const mark = $('syncMark');
  mark.hidden = !(s.pending > 0);
  mark.textContent = s.pending > 0 ? 'Not synced' : '';
}

async function startApp(user) {
  if (started) return;
  started = true;
  auth.setLoadedUser(user.id);
  $('signin').hidden = true;
  await store.init(user);
  for (const t of TABS) VIEWS[t].mount($(`view-${t}`));
  store.on('change', (changed) => {
    // Progress is told even while hidden: it only marks itself to redraw on its next show (12-10: sets
    // logged on the Gym page didn't reach Progress until the app reloaded).
    for (const t of TABS) if (!$(`view-${t}`).hidden || t === 'progress') VIEWS[t].refresh(changed);
  });
  store.on('sync', updateSyncMark);
  updateSyncMark(store.state());
  $('menu').hidden = false;
  bindViewport();
  fitMenu();
  document.querySelectorAll('#menu [data-tab]').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));
  $('plusBtn').addEventListener('click', openAdd);
  $('syncMark').addEventListener('click', () => store.syncNow());
  window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (TABS.includes(t) && t !== current) show(t); });
  go(location.hash.slice(1));
  // Thursday check-in pop-up: once on a check-in Thursday, after the page has painted.
  setTimeout(() => checkin.maybePrompt(), 1200);
}

function showSignIn() {
  started = false;
  $('menu').hidden = true;
  $('syncMark').hidden = true;
  auth.renderSignIn($('signin'));
}

// iPhone "Undo Typing" pop-up (Ryan 12-2): Safari keeps the typing history from the
// add-food / set boxes after they close, and picking the phone up (shake-to-undo)
// offers to undo it. WebKit wipes that history whenever a script sets a text box's
// value, so we set a hidden box's value when typing ends and when the app hides.
let undoSink = null;
function clearTypingHistory() {
  if (!undoSink) {
    undoSink = document.createElement('textarea');
    undoSink.setAttribute('aria-hidden', 'true');
    undoSink.tabIndex = -1;
    undoSink.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    document.body.appendChild(undoSink);
  }
  undoSink.value = String(Date.now());
}
const isTextBox = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'file', 'submit', 'range'].includes(el.type)));

function wire() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { store.wake(); if (started) setTimeout(() => checkin.maybePrompt(), 800); }
    else clearTypingHistory();
  });
  document.addEventListener('focusout', (e) => {
    if (!isTextBox(e.target) || e.target === undoSink) return;
    // Only once no other text box has focus (moving between boxes keeps the history for undo while typing).
    setTimeout(() => { if (!isTextBox(document.activeElement)) clearTypingHistory(); }, 300);
  });
  window.addEventListener('pagehide', clearTypingHistory);
  window.addEventListener('online', () => store.wake());
  window.addEventListener('pageshow', (e) => { if (e.persisted) store.wake(); });
}

async function boot() {
  watchErrors();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'version') setVersion(e.data.version); });
    if (navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('version');
    // A new version takes over in the background (skipWaiting); reload once so the page runs the new files
    // instead of the old ones it started with. Skipped on the very first install (no previous controller).
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        // iPhone home-screen apps rarely check for updates on their own: check on every return to the app.
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
      })
      .catch(() => {});
  }
  auth.init();
  auth.onAuth(({ event, user }) => {
    if (event === 'signed-in') { auth.hideSignIn($('signin')); startApp(user); }
    if (event === 'signed-out') { if (started) location.reload(); }
  });
  wire();
  const stored = auth.storedSession();
  if (stored) {
    startApp(stored.user); // the phone's own copy paints at once
    auth.validate().then((user) => { if (!user && started) { started = false; location.reload(); } });
  } else {
    showSignIn();
  }
}

boot();
