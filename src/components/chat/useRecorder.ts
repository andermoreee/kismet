import { useCallback, useEffect, useRef, useState } from 'react';

export const MAX_RECORD_MS = 120_000;
const pickMime = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(m => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
export const recordingSupported = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && !!pickMime();

export interface Recorded { blob: Blob; durationMs: number; waveform: number[] }

/** MediaRecorder + AnalyserNode: live level for the waveform canvas and a downsampled waveform to store. */
export function useRecorder() {
  const [state, setState] = useState<'idle' | 'recording'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const rec = useRef<MediaRecorder | null>(null); const chunks = useRef<Blob[]>([]);
  const ctx = useRef<AudioContext | null>(null); const analyser = useRef<AnalyserNode | null>(null);
  const stream = useRef<MediaStream | null>(null); const started = useRef(0); const peaks = useRef<number[]>([]);
  const raf = useRef(0); const resolver = useRef<((r: Recorded | null) => void) | null>(null); const cancelled = useRef(false);

  const cleanup = useCallback(() => {
    cancelAnimationFrame(raf.current); stream.current?.getTracks().forEach(t => t.stop()); ctx.current?.close().catch(() => undefined);
    stream.current = null; ctx.current = null; analyser.current = null; setState('idle'); setElapsed(0);
  }, []);
  useEffect(() => cleanup, [cleanup]);

  const level = () => {
    const a = analyser.current; if (!a) return 0;
    const d = new Uint8Array(a.fftSize); a.getByteTimeDomainData(d);
    let peak = 0; for (const v of d) peak = Math.max(peak, Math.abs(v - 128));
    return Math.min(1, peak / 90);
  };

  const start = useCallback(async () => {
    setError('');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch { setError('Microphone access was blocked. Allow it in your browser settings to send voice notes.'); return false; }
    const mime = pickMime();
    ctx.current = new AudioContext(); analyser.current = ctx.current.createAnalyser(); analyser.current.fftSize = 512;
    ctx.current.createMediaStreamSource(stream.current).connect(analyser.current);
    chunks.current = []; peaks.current = []; cancelled.current = false;
    rec.current = new MediaRecorder(stream.current, mime ? { mimeType: mime } : undefined);
    rec.current.ondataavailable = e => e.data.size && chunks.current.push(e.data);
    rec.current.onstop = () => {
      const durationMs = Date.now() - started.current;
      const blob = new Blob(chunks.current, { type: rec.current?.mimeType || mime || 'audio/webm' });
      const p = peaks.current, n = 48;
      const waveform = Array.from({ length: n }, (_, i) => { const s = p.slice(Math.floor(i * p.length / n), Math.max(Math.floor((i + 1) * p.length / n), Math.floor(i * p.length / n) + 1)); return Math.round(Math.max(...(s.length ? s : [0.05])) * 100); });
      cleanup();
      resolver.current?.(cancelled.current || durationMs < 600 ? null : { blob, durationMs, waveform }); resolver.current = null;
    };
    started.current = Date.now(); rec.current.start(250); setState('recording');
    const tick = () => {
      const ms = Date.now() - started.current; setElapsed(ms); peaks.current.push(level());
      if (ms >= MAX_RECORD_MS) { rec.current?.state === 'recording' && rec.current.stop(); return; }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return true;
  }, [cleanup]);

  const stop = useCallback((cancel = false) => new Promise<Recorded | null>(res => {
    if (!rec.current || rec.current.state !== 'recording') { res(null); return; }
    cancelled.current = cancel; resolver.current = res; rec.current.stop();
  }), []);

  return { state, elapsed, error, start, stop, level, analyser };
}
