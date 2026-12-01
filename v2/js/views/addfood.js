// Stub: the food helper replaces this file whole.
import { sheet, esc } from '../ui.js';

export function open({ day } = {}) {
  sheet({
    title: 'Add food',
    render(body) {
      body.innerHTML = `<p class="coming">Coming next</p><p class="hint">${esc(day || '')}</p>`;
    },
  });
}
