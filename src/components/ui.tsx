import { useEffect, useState, type ReactNode, type ButtonHTMLAttributes } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { useAvatarUrl } from '../lib/media';

export function Verified({ size = 16 }: { size?: number }) {
  return (
    <svg className="verified" width={size} height={size} viewBox="0 0 24 24" aria-label="Verified" role="img">
      <path fill="currentColor" d="M12 1.6l2.5 1.9 3.1-.2 1.2 2.9 2.8 1.4-.5 3.1 1.5 2.7-2 2.4.1 3.1-3 1-1.7 2.6-3-1L9 21.5 7.3 18.9l-3-1 .1-3.1-2-2.4L3.9 9.7l-.5-3.1 2.8-1.4L7.4 2.3l3.1.2z" />
      <path d="M8 12.3l2.7 2.7L16 9.6" fill="none" stroke="#1c0a03" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Spinner() { return <span className="spinner" aria-hidden />; }

export function Btn({ busy, children, variant = 'primary', size, block, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; variant?: 'primary' | 'ghost' | 'quiet' | 'danger' | 'danger-ghost'; size?: 'sm' | 'lg'; block?: boolean }) {
  return (
    <button {...p} disabled={p.disabled || busy} className={`btn btn-${variant} ${size ? `btn-${size}` : ''} ${block ? 'btn-block' : ''} ${p.className ?? ''}`}>
      {busy && <Spinner />}{children}
    </button>
  );
}

/** Profile photo, stored as a small image inside Firestore; falls back to the initial. */
export function Avatar({ uid, name, version, has, size = 44 }: { uid?: string; name?: string; version?: number; has?: boolean; size?: number | 'fill' }) {
  const url = useAvatarUrl(uid, has, version);
  return (
    <div className="avatar" style={size === 'fill' ? undefined : { width: size, height: size, fontSize: size * 0.46 }}>
      {url ? <img src={url} alt="" /> : <span>{(name ?? '?').slice(0, 1).toUpperCase()}</span>}
    </div>
  );
}

export function Modal({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={e => e.target === e.currentTarget && onClose()}>
          <motion.div className="modal" role="dialog" aria-modal="true" aria-label={label}
            initial={{ opacity: 0, y: 28, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
export const ModalClose = ({ onClose }: { onClose: () => void }) => (
  <button className="icon-btn" onClick={onClose} aria-label="Close" style={{ position: 'absolute', right: 14, top: 14 }}><X size={18} /></button>
);

export function Skeleton({ w, h, r }: { w?: number | string; h?: number | string; r?: number | string }) {
  return <div className="skeleton" style={{ width: w ?? '100%', height: h ?? 16, borderRadius: r }} />;
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return <div className="empty">{icon}<h3>{title}</h3><div style={{ maxWidth: 360 }}>{children}</div></div>;
}

export const fmtDate = (ms?: number | null, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) => (ms ? new Date(ms).toLocaleDateString('en-GB', opts) : '—');
export const fmtDateTime = (ms?: number | null) => (ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
