import { motion } from 'motion/react';
import type { ReactNode } from 'react';

/**
 * The signature element: 24 hour-ticks around the stranger's portrait.
 * Each tick is an hour. Lit ticks = hours remaining; the current hour drains smoothly.
 */
export function Dial({ remainingMs, totalMs = 86_400_000, searching, children }: { remainingMs?: number; totalMs?: number; searching?: boolean; children?: ReactNode }) {
  const hoursLeft = searching ? 24 : Math.max(0, remainingMs ?? 0) / (totalMs / 24);
  const low = !searching && (remainingMs ?? 0) < 3_600_000;
  return (
    <div className="dial-wrap">
      <svg viewBox="-110 -110 220 220" aria-hidden className={searching ? 'searching-ring' : undefined}>
        <g>
          {Array.from({ length: 24 }, (_, i) => {
            const lit = Math.min(1, Math.max(0, hoursLeft - (23 - i)));   // tick 23 burns out first... clockwise drain from the top
            const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
            const r1 = 97, r2 = i % 6 === 0 ? 80 : 86;
            const x1 = Math.cos(a) * r1, y1 = Math.sin(a) * r1, x2 = Math.cos(a) * r2, y2 = Math.sin(a) * r2;
            const on = searching ? 0.25 + 0.75 * ((Math.sin(i) + 1) / 2) : 0.14 + 0.86 * lit;
            return (
              <motion.line key={i} className="tick" x1={x1} y1={y1} x2={x2} y2={y2} strokeLinecap="round" strokeWidth={i % 6 === 0 ? 3.4 : 2.4}
                stroke={lit > 0 || searching ? (low ? '#e5484d' : '#ff6a3d') : '#f2ede4'}
                initial={{ opacity: 0 }} animate={{ opacity: on }} transition={{ delay: i * 0.025, duration: 0.5 }} />
            );
          })}
        </g>
        <circle r="72" fill="none" stroke="rgba(242,237,228,.07)" strokeWidth="1" />
      </svg>
      <div className="dial-core">{children}</div>
    </div>
  );
}

export function Countdown({ ms }: { ms: number }) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const parts = [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map(n => String(n).padStart(2, '0'));
  return (
    <span className="countdown" aria-label={`${parts[0]} hours ${parts[1]} minutes ${parts[2]} seconds remaining`} role="timer">
      {parts.map((p, i) => <span key={i}>{i > 0 && <span className="sep">:</span>}{p}</span>)}
    </span>
  );
}
