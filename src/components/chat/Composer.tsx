import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Mic, SendHorizontal, Trash2, Square } from 'lucide-react';
import { MAX_RECORD_MS, recordingSupported, useRecorder, type Recorded } from './useRecorder';
import { useToast } from '../../state/toast';

const MAX_IMG = 12 * 1024 * 1024;
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

export default function Composer({ disabled, onText, onImage, onVoice }: {
  disabled?: boolean; onText: (t: string) => void; onImage: (f: File) => void; onVoice: (r: Recorded) => void;
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const ta = useRef<HTMLTextAreaElement>(null); const file = useRef<HTMLInputElement>(null);
  const r = useRecorder();
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => { if (r.error) toast(r.error, 'error'); }, [r.error, toast]);
  useEffect(() => { const t = ta.current; if (t) { t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; } }, [text]);

  // live waveform while recording
  useEffect(() => {
    if (r.state !== 'recording') return;
    const c = canvas.current; if (!c) return;
    const g = c.getContext('2d')!; const hist: number[] = []; let raf = 0;
    const draw = () => {
      const dpr = devicePixelRatio || 1; c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr; g.scale(dpr, dpr);
      hist.push(r.level()); const bw = 3, gap = 3, n = Math.floor(c.clientWidth / (bw + gap)); while (hist.length > n) hist.shift();
      g.clearRect(0, 0, c.clientWidth, c.clientHeight); g.fillStyle = '#ff8b8f';
      hist.forEach((v, i) => { const h = Math.max(3, v * c.clientHeight); g.beginPath(); g.roundRect(c.clientWidth - (hist.length - i) * (bw + gap), (c.clientHeight - h) / 2, bw, h, 2); g.fill(); });
      raf = requestAnimationFrame(draw);
    };
    draw(); return () => cancelAnimationFrame(raf);
  }, [r.state]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () => { const t = text.trim(); if (!t || disabled) return; onText(t); setText(''); ta.current?.focus(); };
  const pickImage = (f?: File) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) return toast('Only JPEG, PNG, WebP or GIF images can be sent.', 'error');
    if (f.size > MAX_IMG) return toast('Images can be up to 12 MB (they are shrunk before sending).', 'error');
    onImage(f);
  };
  const finish = async () => { const out = await r.stop(); if (out) onVoice(out); else toast('Recording was too short.', 'info'); };

  return (
    <div className="composer">
      <div className="composer-in">
        {r.state === 'recording' ? (
          <>
            <button className="icon-btn" onClick={() => r.stop(true)} aria-label="Discard recording"><Trash2 size={20} /></button>
            <div className="rec"><span className="dot" /><span className="mono" style={{ fontSize: 14, minWidth: 40 }}>{fmt(r.elapsed)}</span><canvas ref={canvas} /><span className="mono mute" style={{ fontSize: 11 }}>/{fmt(MAX_RECORD_MS)}</span></div>
            <button className="send" onClick={finish} aria-label="Send voice note"><SendHorizontal size={19} /></button>
          </>
        ) : (
          <>
            <button className="icon-btn" disabled={disabled} onClick={() => file.current?.click()} aria-label="Send an image"><ImagePlus size={21} /></button>
            <input ref={file} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={e => { pickImage(e.target.files?.[0]); e.target.value = ''; }} />
            <div className="composer-box">
              <textarea ref={ta} rows={1} value={text} maxLength={2000} disabled={disabled} placeholder="Say something…" aria-label="Message"
                onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); submit(); } }}
                onPaste={e => { const f = [...e.clipboardData.files].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); pickImage(f); } }} />
            </div>
            {text.trim() || !recordingSupported() ? (
              <button className="send" disabled={disabled || !text.trim()} onClick={submit} aria-label="Send"><SendHorizontal size={19} /></button>
            ) : (
              <button className="send" disabled={disabled} onClick={() => r.start()} aria-label="Record a voice note"><Mic size={20} /></button>
            )}
          </>
        )}
      </div>
      {r.state === 'recording' && <div className="hint" style={{ textAlign: 'center', marginTop: 6 }}><Square size={10} style={{ verticalAlign: '-1px' }} /> Tap send to finish · max 2 minutes</div>}
    </div>
  );
}
