// Supabase client (auth only), the stored session, and the email 6-digit-code sign-in screen.
// Data requests never go through the client: store.js uses fetch with the token from getToken().
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { esc } from './ui.js';

const STORAGE_KEY = 'sb-physiq-session';
let client = null;
let loadedUserId = null;
const handlers = new Set();

/** The session supabase-js keeps in localStorage, read directly so the app can open at once. */
export function storedSession() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return s && s.access_token && s.user ? s : null;
  } catch {
    return null;
  }
}

function getClient() {
  if (client) return client;
  client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      storageKey: STORAGE_KEY,
      flowType: 'implicit',
      // No cross-tab lock: on iPhone it can stall every auth call. One tab, one user.
      lock: async (_name, _timeout, fn) => fn(),
    },
  });
  return client;
}

const withTimeout = (p, ms, fallback) => Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);

/** Starts listening for auth changes. fn({ event, user }) is called for real changes only. */
export function onAuth(fn) {
  handlers.add(fn);
}

/** Tell auth which user the app is showing, so repeat SIGNED_IN events for him are ignored. */
export function setLoadedUser(id) {
  loadedUserId = id;
}

export function init() {
  const c = getClient();
  c.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' && session?.user && session.user.id === loadedUserId) return; // token update only
    if (event === 'SIGNED_IN' && session?.user) {
      for (const h of handlers) h({ event: 'signed-in', user: session.user });
    } else if (event === 'SIGNED_OUT') {
      loadedUserId = null;
      for (const h of handlers) h({ event: 'signed-out' });
    }
  });
  return c;
}

/** A valid access token. Uses the stored one while it has time left, else lets supabase-js refresh. */
export async function getToken() {
  const s = storedSession();
  if (s && s.expires_at * 1000 - Date.now() > 60000) return s.access_token;
  const r = await withTimeout(getClient().auth.getSession().then((x) => x.data.session).catch(() => null), 5000, null);
  return r ? r.access_token : (s ? s.access_token : null);
}

/** One forced refresh. Returns the new token, or null. */
export async function refresh() {
  const r = await withTimeout(getClient().auth.refreshSession().then((x) => x.data.session).catch(() => null), 8000, null);
  return r ? r.access_token : null;
}

export async function signOut() {
  loadedUserId = null;
  await withTimeout(getClient().auth.signOut().catch(() => {}), 3000, null);
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * Lets supabase-js check the stored session in the background. Resolves to null only when the session is
 * really gone (supabase-js clears storage when the server rejects it); a dead network keeps the phone's copy.
 */
export async function validate() {
  await withTimeout(getClient().auth.getSession().catch(() => null), 6000, null);
  return storedSession()?.user || null;
}

// ---------- sign-in screen ----------
export function renderSignIn(el) {
  el.hidden = false;
  el.innerHTML = `
    <div class="signin-card">
      <div class="signin-logo">Physiq</div>
      <p class="signin-sub" id="siHint">Enter your email and we'll send you a 6-digit code.</p>
      <form id="siEmailStep" autocomplete="on">
        <input id="siEmail" class="field" type="email" inputmode="email" autocomplete="email" autocapitalize="none" placeholder="you@example.com" required>
        <button class="btn wide" id="siSend" type="submit">Send my code</button>
      </form>
      <form id="siCodeStep" hidden>
        <input id="siCode" class="field code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">
        <button class="btn wide" id="siVerify" type="submit">Verify and sign in</button>
        <button class="linkbtn" id="siBack" type="button">Use a different email</button>
      </form>
      <p class="signin-err" id="siErr" role="alert"></p>
    </div>`;
  const $ = (id) => el.querySelector('#' + id);
  let email = '';
  const err = (m) => { $('siErr').textContent = m || ''; };
  $('siEmailStep').addEventListener('submit', async (e) => {
    e.preventDefault();
    email = $('siEmail').value.trim();
    if (!email.includes('@')) return err('Enter a valid email');
    err('');
    const btn = $('siSend');
    btn.disabled = true;
    try {
      const { error } = await getClient().auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (error) throw error;
      $('siEmailStep').hidden = true;
      $('siCodeStep').hidden = false;
      $('siHint').innerHTML = `Code sent to <b>${esc(email)}</b>. Check your inbox.`;
      $('siCode').focus();
    } catch (x) {
      err(x.message || 'Could not send the code');
    } finally {
      btn.disabled = false;
    }
  });
  $('siCodeStep').addEventListener('submit', async (e) => {
    e.preventDefault();
    const token = $('siCode').value.trim();
    if (!/^\d{6}$/.test(token)) return err('Enter the 6-digit code');
    err('');
    const btn = $('siVerify');
    btn.disabled = true;
    try {
      const { error } = await getClient().auth.verifyOtp({ email, token, type: 'email' });
      if (error) throw error;
    } catch (x) {
      err(x.message || 'That code did not work');
      btn.disabled = false;
    }
  });
  $('siBack').addEventListener('click', () => {
    $('siCodeStep').hidden = true;
    $('siEmailStep').hidden = false;
    $('siHint').textContent = "Enter your email and we'll send you a 6-digit code.";
    err('');
  });
}

export function hideSignIn(el) {
  el.hidden = true;
  el.innerHTML = '';
}
