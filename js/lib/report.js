// Errors on his phone → Supabase table app_errors (12-4). Before this, every bug was a screenshot and a guess.
// Self-contained on purpose (no auth.js / store.js import) so it works even when those are what broke, and so
// Node tests can import ui.js. Never throws; at most 20 reports per page load; the same message only once.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

const SESSION_KEY = 'sb-physiq-session';
const seen = new Set();
let sent = 0;
let version = null;

export function setVersion(v) { version = v; }

export function report(err, where = 'window') {
  try {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    const message = String((err && (err.message || err.reason)) || err || 'unknown').slice(0, 500);
    const key = `${where}|${message}`;
    if (seen.has(key) || sent >= 20) return;
    seen.add(key);
    sent += 1;
    let token = null;
    try { token = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null')?.access_token || null; } catch { /* no session */ }
    if (!token) return;
    const vv = window.visualViewport;
    const screen = {
      inner: [window.innerWidth, window.innerHeight],
      vv: vv ? [Math.round(vv.width), Math.round(vv.height), Math.round(vv.offsetTop)] : null,
      scrollY: Math.round(window.scrollY), hash: location.hash, sheets: document.querySelectorAll('.sheet-layer').length,
      standalone: !!(navigator.standalone || window.matchMedia?.('(display-mode: standalone)').matches),
    };
    fetch(`${SUPABASE_URL}/rest/v1/app_errors`, {
      method: 'POST', keepalive: true,
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({
        version, where_: String(where).slice(0, 120), message,
        stack: String((err && err.stack) || '').slice(0, 2000), screen, ua: navigator.userAgent.slice(0, 300),
      }),
    }).catch(() => {});
  } catch { /* reporting must never break the app */ }
}

/** Catch everything that would otherwise fail silently. */
export function watchErrors() {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', (e) => report(e.error || e.message, 'window.error'));
  window.addEventListener('unhandledrejection', (e) => report(e.reason, 'promise'));
}
