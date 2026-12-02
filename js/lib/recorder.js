// A tap-to-start, tap-to-stop voice recorder. Records until stop() (2-minute cap), releases the microphone,
// and hands back the audio. Shared by the Add food box and the Check before saving sheet.
export function createRecorder({ onStart, onStop, onBlob, onError }) {
  let rec = null;
  let stream = null;
  let chunks = [];
  let started = 0;
  let cap = null;
  let cancelled = false;
  const release = () => {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    clearTimeout(cap);
    cap = null;
  };
  const pickType = () => {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    return ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
  };
  return {
    get recording() { return !!rec; },
    supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder); },
    async start() {
      if (rec) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch (e) {
        onError && onError(e && e.name === 'NotAllowedError' ? 'denied' : 'unavailable');
        return;
      }
      const type = pickType();
      try {
        rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 64000 } : undefined);
      } catch {
        release();
        onError && onError('unavailable');
        return;
      }
      chunks = [];
      cancelled = false;
      started = Date.now();
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onerror = () => { cancelled = true; };
      rec.onstop = () => {
        const r = rec;
        rec = null;
        release();
        onStop && onStop();
        if (cancelled) return;
        const blob = new Blob(chunks, { type: r.mimeType || type || 'audio/mp4' });
        if (blob.size < 800 || Date.now() - started < 600) { onError && onError('short'); return; }
        onBlob && onBlob(blob);
      };
      rec.start(1000);
      cap = setTimeout(() => this.stop(), 120000);
      onStart && onStart();
    },
    stop() { if (rec && rec.state !== 'inactive') rec.stop(); },
    cancel() { cancelled = true; if (rec && rec.state !== 'inactive') rec.stop(); else release(); },
  };
}
