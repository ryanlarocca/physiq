// Manual fasting: the running fast is the newest row with no ended_at.
// Shared by the Today card and by the add-food save ("End your fast?").
import { store } from '../store.js';

export function activeFast() {
  let best = null;
  for (const f of store.all('fasts')) {
    if (!f.ended_at && (!best || f.started_at > best.started_at)) best = f;
  }
  return best;
}

export function startFast(at = new Date()) {
  return store.put('fasts', { id: crypto.randomUUID(), started_at: at.toISOString(), ended_at: null });
}

export function endFast(at = new Date()) {
  const f = activeFast();
  if (!f) return null;
  return store.put('fasts', { ...f, ended_at: at.toISOString() });
}

export function elapsedText(startedAt, now = Date.now()) {
  const mins = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 60000));
  const h = Math.floor(mins / 60);
  return `${h}h ${String(mins % 60).padStart(2, '0')}m`;
}
