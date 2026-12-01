// Stub: the food helper replaces this file whole.
import { esc } from '../ui.js';

export function mount(el) {
  el.innerHTML = `<div class="view-head"><div><h1>${esc('Food')}</h1></div></div><p class="coming">Coming next</p>`;
}
export function show() {}
export function refresh() {}
/** Day shown on the Food page; the + logs to it. */
export function shownDay() {
  return null;
}
/** Hook for Settings: the food helper renders the My foods manager into el. */
export function renderMyFoodsManager(el) {
  el.innerHTML = '<p class="hint">My foods manager: coming next.</p>';
}
