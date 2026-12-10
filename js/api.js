// AI server client (food parse, photo, search). Numbers never come from here except USDA / label data
// the server returns inside a Food. Every call carries the user's token; a 401 refreshes once and retries.
import { getToken, refresh } from './auth.js';

export const API_BASE = 'https://physiq-api.vercel.app';
const TEXT_TIMEOUT_MS = 25000;
const PHOTO_TIMEOUT_MS = 60000;
const MAX_SIDE = 1568;
const JPEG_QUALITY = 0.85;

export class ApiError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // 'offline' | 'timeout' | 'server' | 'bad-request' | 'auth'
  }
}

const MESSAGES = {
  offline: "You're offline. Typed meals and photos need a connection. Tap a saved food instead, it works without one.",
  timeout: 'That took too long. Check your signal and try again.',
  server: 'The food server had a problem. Try again in a minute.',
  auth: 'You were signed out. Open Settings and sign in again.',
};

async function once(url, init, timeoutMs, token) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  } catch (e) {
    if (e && e.name === 'AbortError') throw new ApiError('timeout', MESSAGES.timeout);
    throw new ApiError('offline', MESSAGES.offline);
  } finally {
    clearTimeout(timer);
  }
}

async function call(path, { method = 'GET', body, timeoutMs = TEXT_TIMEOUT_MS } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ApiError('offline', MESSAGES.offline);
  const init = { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined };
  const url = `${API_BASE}${path}`;
  let res = await once(url, init, timeoutMs, await getToken());
  if (res.status === 401) {
    const fresh = await refresh();
    if (!fresh) throw new ApiError('auth', MESSAGES.auth);
    res = await once(url, init, timeoutMs, fresh);
  }
  if (res.status === 401) throw new ApiError('auth', MESSAGES.auth);
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    if (res.status >= 500) throw new ApiError('server', MESSAGES.server);
    const msg = data && typeof data.error === 'string' ? data.error : 'The server could not use that. Try again.';
    throw new ApiError('bad-request', msg);
  }
  if (!data || typeof data !== 'object') throw new ApiError('server', MESSAGES.server);
  return data;
}

/** The slice of My foods the server needs to match words to saved foods. */
export function myFoodsPayload(foods) {
  return foods.filter((f) => !f.archived).map((f) => ({
    id: f.id, name: f.name, brand: f.brand ?? null, state: f.state, aliases: f.aliases || [],
    basis: f.basis, serving_g: f.serving_g ?? null, serving_label: f.serving_label ?? null, is_default_state: !!f.is_default_state,
  }));
}

/** { heard, items:[Item] } */
export function parseMeal(text, foods) {
  return call('/api/food/parse', { method: 'POST', body: { text, myFoods: myFoodsPayload(foods) } });
}

/** { kind, heard?, label?, items? } */
export async function analysePhoto(file, caption, foods) {
  const { base64, mimeType } = await prepareImage(file);
  const body = { imageBase64: base64, mimeType, myFoods: myFoodsPayload(foods) };
  if (caption) body.caption = caption;
  return call('/api/food/photo', { method: 'POST', body, timeoutMs: PHOTO_TIMEOUT_MS });
}

/** [{ fdc_id, description, food }] */
/** "I had 2 of them": what to change on the Check sheet. -> { changes, added:[Item] } */
export function reviseMeal(instruction, lines, foods) {
  return call('/api/food/revise', { method: 'POST', body: { instruction, lines, myFoods: myFoodsPayload(foods) } });
}

/** Speech to text for a recorded meal description. Returns the words (may be ''). */
export async function transcribe(blob) {
  const audioBase64 = await blobToBase64(blob);
  const r = await call('/api/food/transcribe', { method: 'POST', body: { audioBase64, mimeType: blob.type || 'audio/mp4' }, timeoutMs: 45000 });
  return String((r && r.text) || '').trim();
}

export async function searchFoods(q, state) {
  const qs = new URLSearchParams({ q });
  if (state === 'raw' || state === 'cooked' || state === 'na') qs.set('state', state);
  const data = await call(`/api/food/search?${qs}`);
  return Array.isArray(data.results) ? data.results : [];
}

export function health() {
  return call('/api/health');
}

// ---------- photos ----------

/** Downscaled JPEG as base64 (no data: prefix): at most 1568 px on the long side, quality ~0.85. */
export async function prepareImage(file) {
  const { blob, width: w, height: h } = await jpegBlob(file, MAX_SIDE, JPEG_QUALITY);
  return { base64: await blobToBase64(blob), mimeType: 'image/jpeg', width: w, height: h };
}

/** A photo re-drawn as a JPEG Blob, at most maxSide px on the long side (turned upright; camera data such as GPS is dropped). */
export async function jpegBlob(file, maxSide, quality) {
  const bitmap = await loadBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  if (bitmap.close) bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new ApiError('bad-request', 'Could not read that photo. Try another one.');
  return { blob, width: w, height: h };
}

async function loadBitmap(file) {
  try {
    if (typeof createImageBitmap === 'function') return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch { /* fall back to <img> */ }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new ApiError('bad-request', 'Could not read that photo. Try another one.'));
      img.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new ApiError('bad-request', 'Could not read that photo. Try another one.'));
    r.readAsDataURL(blob);
  });
}
