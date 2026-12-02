// A small SVG chart toolkit: line / dot / band / marker chart, bar chart, and a touch readout.
// Charts return SVG strings (styled by css/progress.css classes) so a render is one innerHTML write;
// the readout only moves a few attributes while a finger drags. Pure apart from attachScrub().

const f1 = (n) => +n.toFixed(1);

/** Round the range [lo, hi] out to tidy tick values. -> { lo, hi, ticks, step } */
export function niceDomain(lo, hi, count = 4) {
  if (!(hi > lo)) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw - 1e-9);
  const nlo = Math.floor(lo / step + 1e-9) * step;
  const nhi = Math.ceil(hi / step - 1e-9) * step;
  const ticks = [];
  for (let v = nlo; v <= nhi + step / 2; v += step) ticks.push(+v.toFixed(6));
  return { lo: nlo, hi: nhi, ticks, step };
}

/** Day numbers to label on the x axis: up to `count`, evenly spaced, whole days, first and last included. */
export function dayTicks(x0, x1, count = 4) {
  const span = x1 - x0;
  const n = Math.max(1, Math.min(count, Math.floor(span) + 1));
  if (n === 1) return [x0];
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = Math.round(x0 + (span * i) / (n - 1));
    if (!out.length || v !== out[out.length - 1]) out.push(v);
  }
  return out;
}

const pathOf = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');

/**
 * Line chart in data coordinates.
 *  x: [x0, x1] numbers (day numbers); y: [y0, y1] (already padded); yTicks: [numbers]; yFmt(v) -> label
 *  xTicks: [{ x, label }]; band: { lo, hi } | null; markers: [{ x, label }] dashed vertical lines
 *  lines: [{ cls, pts: [[x, y]] }]; dots: [[x, y]]; endDot: [x, y] | null
 * Returns { svg, width, height, xOf, yOf, xAt(px) }. The svg holds a hidden cursor group that
 * attachScrub() moves.
 */
export function lineChart({ width, height, pad = { l: 36, r: 12, t: 10, b: 22 }, x, y, yTicks = [], yFmt = String, xTicks = [], band = null, markers = [], lines = [], dots = [], endDot = null }) {
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;
  const xOf = (v) => pad.l + ((v - x[0]) / (x[1] - x[0] || 1)) * pw;
  const yOf = (v) => pad.t + ((y[1] - v) / (y[1] - y[0] || 1)) * ph;
  const xAt = (px) => x[0] + ((px - pad.l) / pw) * (x[1] - x[0]);
  let g = '';
  for (const t of yTicks) {
    g += `<line class="ch-grid" x1="${pad.l}" x2="${width - pad.r}" y1="${f1(yOf(t))}" y2="${f1(yOf(t))}"/>`
      + `<text class="ch-t" x="${pad.l - 7}" y="${f1(yOf(t) + 3.5)}" text-anchor="end">${yFmt(t)}</text>`;
  }
  if (band) {
    const top = yOf(Math.min(band.hi, y[1]));
    const bot = yOf(Math.max(band.lo, y[0]));
    if (bot > top) g += `<rect class="ch-band" x="${pad.l}" y="${f1(top)}" width="${pw}" height="${f1(bot - top)}"/>`;
  }
  markers.forEach((m, i) => {
    const mx = xOf(m.x);
    const right = mx < pad.l + pw * 0.62;
    g += `<line class="ch-marker" x1="${f1(mx)}" x2="${f1(mx)}" y1="${pad.t}" y2="${pad.t + ph}"/>`
      + `<text class="ch-t ch-mt" x="${f1(mx + (right ? 5 : -5))}" y="${pad.t + 10 + (i % 2) * 12}" text-anchor="${right ? 'start' : 'end'}">${m.label}</text>`;
  });
  for (const [dx, dy] of dots) g += `<circle class="ch-dot" cx="${f1(xOf(dx))}" cy="${f1(yOf(dy))}" r="2.6"/>`;
  for (const l of lines) if (l.pts.length > 1) g += `<path class="${l.cls}" d="${pathOf(l.pts.map(([px, py]) => [xOf(px), yOf(py)]))}"/>`;
  if (endDot) g += `<circle class="ch-end" cx="${f1(xOf(endDot[0]))}" cy="${f1(yOf(endDot[1]))}" r="5"/>`;
  xTicks.forEach((t, i) => {
    const anchor = i === 0 ? 'start' : i === xTicks.length - 1 && xTicks.length > 1 ? 'end' : 'middle';
    g += `<text class="ch-t" x="${f1(xOf(t.x))}" y="${height - 5}" text-anchor="${anchor}">${t.label}</text>`;
  });
  g += `<g class="ch-cursor off"><line class="ch-cur-line" y1="${pad.t}" y2="${pad.t + ph}" x1="0" x2="0"/>`
    + '<circle class="ch-cur-trend" r="5.5" cx="0" cy="0"/><circle class="ch-cur-dot" r="4" cx="0" cy="0"/></g>';
  return { svg: `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">${g}</svg>`, width, height, xOf, yOf, xAt };
}

/**
 * Bar chart. bars: [{ label, value | null, text }]; max: top of the scale; line: { value } | null
 * (a dashed goal line). A bar with value null is left empty (only its label shows).
 */
export function barChart({ width, height, bars, max, line = null, pad = { l: 4, r: 4, t: 18, b: 22 } }) {
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;
  const slot = pw / Math.max(1, bars.length);
  const bw = Math.min(38, slot * 0.64);
  const yOf = (v) => pad.t + ph - (Math.max(0, v) / (max || 1)) * ph;
  let g = `<line class="ch-grid" x1="${pad.l}" x2="${width - pad.r}" y1="${pad.t + ph}" y2="${pad.t + ph}"/>`;
  bars.forEach((b, i) => {
    const cx = pad.l + slot * (i + 0.5);
    if (b.value != null) {
      const top = yOf(b.value);
      const h = Math.max(2, pad.t + ph - top);
      g += `<rect class="ch-bar" x="${f1(cx - bw / 2)}" y="${f1(pad.t + ph - h)}" width="${f1(bw)}" height="${f1(h)}" rx="6"/>`
        + `<text class="ch-v" x="${f1(cx)}" y="${f1(pad.t + ph - h - 5)}" text-anchor="middle">${b.text}</text>`;
    }
    g += `<text class="ch-t" x="${f1(cx)}" y="${height - 5}" text-anchor="middle">${b.label}</text>`;
  });
  if (line && line.value > 0) g += `<line class="ch-goal" x1="${pad.l}" x2="${width - pad.r}" y1="${f1(yOf(line.value))}" y2="${f1(yOf(line.value))}"/>`;
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">${g}</svg>`;
}

/**
 * Tap or drag on a line chart to read a point. points: [{ x, y, y2 }] in the chart's data coordinates,
 * sorted by x (y = the dot's value, y2 = the trend's value, either may be null). Calls onPick(index)
 * and moves the cursor. Returns { select(index) } to restore a selection after a re-render.
 * The host should have `touch-action: pan-y` so a vertical swipe still scrolls the page.
 */
export function attachScrub(host, chart, points, onPick) {
  const svg = host.querySelector('svg');
  const cursor = svg.querySelector('.ch-cursor');
  const line = cursor.querySelector('.ch-cur-line');
  const dot = cursor.querySelector('.ch-cur-dot');
  const tr = cursor.querySelector('.ch-cur-trend');
  const place = (el, x, y) => {
    el.classList.toggle('off', y == null);
    el.setAttribute('cx', f1(x));
    el.setAttribute('cy', y == null ? 0 : f1(chart.yOf(y)));
  };
  const select = (i) => {
    const p = points[i];
    if (!p) return;
    const px = chart.xOf(p.x);
    cursor.classList.remove('off');
    line.setAttribute('x1', f1(px));
    line.setAttribute('x2', f1(px));
    place(dot, px, p.y);
    place(tr, px, p.y2);
    onPick(i);
  };
  const nearest = (clientX) => {
    const r = svg.getBoundingClientRect();
    const x = chart.xAt(((clientX - r.left) * chart.width) / (r.width || chart.width));
    let best = 0;
    for (let i = 1; i < points.length; i++) if (Math.abs(points[i].x - x) < Math.abs(points[best].x - x)) best = i;
    return best;
  };
  let down = false;
  host.addEventListener('pointerdown', (e) => {
    down = true;
    try { host.setPointerCapture(e.pointerId); } catch { /* not capturable: drag still works inside the chart */ }
    select(nearest(e.clientX));
  });
  host.addEventListener('pointermove', (e) => { if (down) select(nearest(e.clientX)); });
  for (const ev of ['pointerup', 'pointercancel']) host.addEventListener(ev, () => { down = false; });
  return { select };
}
