// Shared UI helpers: sheets, toast, escaping, number/time formatters, busy buttons.
// Safe to import in Node (nothing touches the DOM until a function is called).
import { report } from './lib/report.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const fmt = {
  cal: (n) => nf0.format(Math.round(Number(n) || 0)),
  g: (n) => nf0.format(Math.round(Number(n) || 0)),
  // One serving of a plain food: 3.6 P, not 4 (5 egg whites = 18 P, and 5 x "4" looked wrong).
  g1: (n) => { const v = Number(n) || 0; return Math.abs(v) >= 10 ? nf0.format(Math.round(v)) : String(Math.round(v * 10) / 10); },
  lb: (n) => nf1.format(Number(n) || 0),
  time: (date) => new Date(date).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
};

/** Disables a button while a promise runs (no double saves). Resolves with the promise's value. */
export async function busy(button, promise) {
  if (button) { button.disabled = true; button.classList.add('busy'); }
  try {
    return await promise;
  } finally {
    if (button) { button.disabled = false; button.classList.remove('busy'); }
  }
}

// ---------- sheets ----------
let openSheets = 0;
let vvBound = false;

// 12-4 (Ryan, mid-workout): after the iPhone's picker wheel or keyboard, the page can stay shifted against what is on
// screen. The old math (keyboard height from innerHeight) then put the sheet off-screen: a dark band, no sheet, no
// menu, nothing tappable. Now every open sheet is pinned to the visible area itself (visualViewport), re-read on
// every open and every viewport change, so it can only ever sit where he can see it.
const layers = new Set();
function fitLayer(layer) {
  const vv = window.visualViewport;
  if (!vv) return;
  Object.assign(layer.style, {
    top: `${vv.offsetTop}px`, left: `${vv.offsetLeft}px`, width: `${vv.width}px`, height: `${vv.height}px`,
    right: 'auto', bottom: 'auto',
  });
}
// 12-7 (Ryan, at the gym): the same shift left the floating menu stuck mid-screen over the exercise list. The menu
// keeps its normal CSS place; only while the page is shifted against what is on screen (and no keyboard is up) is it
// pinned to the bottom of the visible area, the same way the sheets are.
const isTyping = () => {
  const el = document.activeElement;
  return !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
    || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'file', 'submit', 'range'].includes(el.type)));
};
export function fitMenu() {
  const menu = document.getElementById('menu');
  const vv = window.visualViewport;
  if (!menu || !vv) return;
  menu.style.top = '';
  menu.style.bottom = '';
  const visibleBottom = vv.offsetTop + vv.height;
  const shifted = vv.offsetTop > 2 || Math.abs(window.innerHeight - visibleBottom) > 2;
  if (!shifted || isTyping() || vv.scale > 1.01) return;
  const cs = getComputedStyle(menu);
  const gap = parseFloat(cs.bottom) || 26;
  const h = menu.offsetHeight || parseFloat(cs.height) || 66;
  menu.style.top = `${Math.round(visibleBottom - gap - h)}px`;
  menu.style.bottom = 'auto';
}
export function bindViewport() {
  if (vvBound || !window.visualViewport) return;
  vvBound = true;
  const vv = window.visualViewport;
  const fitAll = () => { for (const l of layers) fitLayer(l); fitMenu(); };
  // Keyboard or picker closing: re-check once the iPhone has finished moving the page back (or failed to).
  document.addEventListener('focusout', () => { setTimeout(fitAll, 120); setTimeout(fitAll, 450); });
  document.addEventListener('focusin', () => setTimeout(fitAll, 120));
  window.addEventListener('scroll', fitMenu, { passive: true });
  vv.addEventListener('resize', fitAll);
  vv.addEventListener('scroll', fitAll);
  window.addEventListener('orientationchange', () => setTimeout(fitAll, 300));
}

/** Bottom sheet. render(bodyEl, close) fills it. Returns { close, body, el }. */
export function sheet({ title, render, onClose } = {}) {
  bindViewport();
  const layer = document.createElement('div');
  layer.className = 'sheet-layer';
  layer.innerHTML = `<div class="dim"></div>
    <div class="sheet" role="dialog" aria-modal="true">
      <div class="grab"></div>
      ${title ? `<h2 class="sheet-title">${esc(title)}</h2>` : ''}
      <div class="sheet-body"></div>
    </div>`;
  document.body.appendChild(layer);
  layers.add(layer);
  fitLayer(layer);
  document.body.classList.add('noscroll');
  openSheets += 1;
  layer.style.zIndex = String(100 + openSheets);
  const body = layer.querySelector('.sheet-body');
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    layer.classList.remove('in');
    layers.delete(layer);
    openSheets -= 1;
    if (openSheets <= 0) { openSheets = 0; document.body.classList.remove('noscroll'); }
    setTimeout(() => layer.remove(), 220);
    if (onClose) onClose(result);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  layer.querySelector('.dim').addEventListener('click', () => close());
  layer.querySelector('.grab').addEventListener('click', () => close());
  try {
    render(body, close);
  } catch (err) {
    // A sheet that fails to draw must never leave an invisible layer over the app.
    report(err, 'sheet:' + (title || 'untitled'));
    closed = true;
    document.removeEventListener('keydown', onKey);
    layers.delete(layer);
    layer.remove();
    openSheets = Math.max(0, openSheets - 1);
    if (!openSheets) document.body.classList.remove('noscroll');
    toast('That did not open. The details went to Claude.');
    return { close: () => {}, body, el: layer };
  }
  requestAnimationFrame(() => {
    layer.classList.add('in');
    fitLayer(layer); // the toolbars may have moved as scrolling locked
  });
  return { close, body, el: layer };
}

/** Resolves true on the OK button, false on Cancel or dismiss. */
export function confirmSheet(text, okLabel = 'OK') {
  return new Promise((resolve) => {
    let answer = false;
    sheet({
      onClose: () => resolve(answer),
      render(body, close) {
        body.innerHTML = `<p class="confirm-text">${esc(text)}</p>
          <div class="btns"><button class="btn ghost" data-no>Cancel</button><button class="btn" data-ok>${esc(okLabel)}</button></div>`;
        body.querySelector('[data-no]').onclick = () => close();
        body.querySelector('[data-ok]').onclick = () => { answer = true; close(); };
      },
    });
  });
}

// ---------- toast ----------
let toastTimer = null;
export function toast(text, { undo } = {}) {
  let root = document.getElementById('toasts');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toasts';
    document.body.appendChild(root);
  }
  clearTimeout(toastTimer);
  root.innerHTML = '';
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `<span>${esc(text)}</span>${undo ? '<button class="toast-undo" type="button">Undo</button>' : ''}`;
  root.appendChild(t);
  const dismiss = () => { clearTimeout(toastTimer); t.remove(); };
  if (undo) t.querySelector('.toast-undo').onclick = () => { dismiss(); undo(); };
  toastTimer = setTimeout(dismiss, undo ? 5000 : 2600);
  return dismiss;
}
