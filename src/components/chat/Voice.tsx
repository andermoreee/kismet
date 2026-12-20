import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Bytes } from 'firebase/firestore';
import { bytesUrl } from '../../lib/media';

const fmt = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function VoicePlayer({ id, bytes, mime, url, durationMs, waveform }: { id?: string; bytes?: Bytes; mime?: string; url?: string; durationMs: number; waveform: number[] }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const src = url ?? (id && bytes ? bytesUrl(id, bytes, mime ?? 'audio/webm') : null);
  const [playing, setPlaying] = useState(false); const [pos, setPos] = useState(0); const [err, setErr] = useState(false);
  useEffect(() => () => audio.current?.pause(), []);
  const bars = waveform.length ? waveform : Array.from({ length: 40 }, (_, i) => 30 + ((i * 37) % 50));
  const pct = durationMs ? Math.min(1, pos / (durationMs / 1000)) : 0;

  const toggle = () => {
    const a = audio.current; if (!a) return;
    if (a.paused) { document.querySelectorAll('audio').forEach(x => x !== a && x.pause()); a.play().catch(() => setErr(true)); } else a.pause();
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audio.current; if (!a) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = ((e.clientX - r.left) / r.width) * (durationMs / 1000); setPos(a.currentTime);
  };
  return (
    <div className="voice">
      {src && <audio ref={audio} src={src} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setPos(0); }} onTimeUpdate={e => setPos(e.currentTarget.currentTime)} />}
      <button className="play" onClick={toggle} disabled={!src} aria-label={playing ? 'Pause voice note' : 'Play voice note'}>{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" style={{ marginLeft: 2 }} />}</button>
      <div className="wave" onClick={seek} role="slider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)} aria-label="Seek">
        {bars.map((h, i) => <i key={i} className={i / bars.length < pct ? 'on' : ''} style={{ height: `${Math.max(10, h)}%` }} />)}
      </div>
      <span className="mono" style={{ fontSize: 12, opacity: .8, minWidth: 34, textAlign: 'right' }}>{err ? 'error' : fmt(playing || pos ? pos * 1000 : durationMs)}</span>
    </div>
  );
}
