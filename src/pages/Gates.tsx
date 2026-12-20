import { useEffect, useState } from 'react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { motion } from 'motion/react';
import { AlertTriangle, LogOut } from 'lucide-react';
import { db } from '../lib/firebase';
import { Btn, fmtDateTime } from '../components/ui';
import { useAuth } from '../state/auth';
import { useToast } from '../state/toast';

const LABEL: Record<string, string> = { harassment: 'Harassment', spam: 'Spam', inappropriate_content: 'Inappropriate content', impersonation: 'Impersonation', underage: 'Age policy', other: 'Community guidelines' };

/** Blocks the app until a pending warning is acknowledged (recorded server-side via rules-limited update). */
export function WarningGate() {
  const { warnings } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const w = [...warnings].sort((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis())[0];
  if (!w) return null;
  const ack = async () => {
    setBusy(true);
    try { await updateDoc(doc(db, 'warnings', w.id), { acknowledgedAt: serverTimestamp() }); }
    catch { toast('Could not record acknowledgement. Try again.', 'error'); setBusy(false); }
  };
  return (
    <motion.div className="gate" style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(8,7,6,.97)' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      <motion.div className="stack" style={{ width: 'min(560px, 100%)' }} initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: .1, duration: .5, ease: [0.22, 1, 0.36, 1] }}>
        <div className="row" style={{ color: 'var(--warn)' }}><AlertTriangle size={20} /><span className="eyebrow" style={{ color: 'var(--warn)' }}>Official warning</span></div>
        <h1 className="serif" style={{ fontSize: 'clamp(40px, 7vw, 64px)', lineHeight: 1, margin: 0 }}>A moderator has flagged your conduct.</h1>
        <div className="panel" style={{ padding: 22 }}>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <span className="status pending">{LABEL[w.category] ?? w.category}</span>
            <span className={`mono sev-${w.severity}`} style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '.1em' }}>{w.severity} severity</span>
          </div>
          <p style={{ margin: '0 0 14px', fontSize: 16.5 }}>{w.explanation}</p>
          <div className="mute" style={{ fontSize: 12.5 }}>Issued by {w.issuedBy} · {fmtDateTime(w.createdAt.toMillis())}</div>
        </div>
        <p className="dim" style={{ margin: 0 }}>Further violations can result in suspension or a permanent ban. Acknowledging does not admit fault; it confirms you have read this.</p>
        <Btn size="lg" busy={busy} onClick={ack}>I understand</Btn>
      </motion.div>
    </motion.div>
  );
}

export function KickScreen() {
  const { dismissKick, moderation } = useAuth();
  return (
    <div className="gate">
      <motion.div className="stack" style={{ width: 'min(520px, 100%)' }} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
        <LogOut size={26} color="var(--ember)" />
        <h1 className="serif" style={{ fontSize: 'clamp(40px, 7vw, 64px)', lineHeight: 1, margin: 0 }}>Your session was ended.</h1>
        <p className="dim" style={{ fontSize: 17, margin: 0 }}>A moderator signed you out of Kismet. This is not a ban. You can sign back in, but please review the community guidelines first.</p>
        {moderation?.kickReason && <div className="panel" style={{ padding: 18 }}><div className="eyebrow" style={{ marginBottom: 8 }}>Moderator note</div>{moderation.kickReason}</div>}
        <Btn size="lg" onClick={dismissKick}>Return to sign in</Btn>
      </motion.div>
    </div>
  );
}

/** Deliberately sober: no illustration, no playful copy. */
export function BanScreen() {
  const { moderation: m, logout } = useAuth();
  const [, force] = useState(0);
  useEffect(() => { const i = setInterval(() => force(x => x + 1), 30_000); return () => clearInterval(i); }, []);
  if (!m) return null;
  const permanent = m.status === 'banned';
  const until = m.until?.toMillis?.();
  return (
    <div className="gate ban">
      <motion.div className="ban-card" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1 }}>
        <motion.div className="eyebrow" style={{ color: 'var(--danger)' }} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .3 }}>Kismet Trust &amp; Safety</motion.div>
        <motion.h1 className="ban-title" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .5, duration: .7, ease: [0.22, 1, 0.36, 1] }}>
          Account access<br /><span style={{ color: 'var(--danger)' }}>revoked.</span>
        </motion.h1>
        <motion.div className="ban-meta" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: .9 }}>
          <div className="k">Reason</div><div className="v">{m.reason || 'Violation of the Kismet community guidelines.'}</div>
          <div className="k">Action</div><div className="v">{permanent ? 'Permanent ban' : 'Temporary suspension'}</div>
          <div className="k">Date of action</div><div className="v mono" style={{ fontSize: 14 }}>{m.actionAt ? fmtDateTime(m.actionAt.toMillis()) : '—'}</div>
          <div className="k">Duration</div><div className="v">{permanent ? 'Permanent. This decision does not expire.' : until ? `Access is restored on ${fmtDateTime(until)}` : 'Until reviewed'}</div>
          <div className="k">Appeal</div>
          <div className="v">{m.appealContact ? <>Contact <a href={`mailto:${m.appealContact}`} style={{ textDecoration: 'underline' }}>{m.appealContact}</a> from your registered email, quoting the date above.</> : 'No appeal channel is currently configured.'}</div>
        </motion.div>
        <p className="mute" style={{ fontSize: 13.5, margin: '22px 0' }}>Attempting to evade this restriction with another account will result in a permanent ban.</p>
        <Btn variant="ghost" onClick={logout}>Sign out</Btn>
      </motion.div>
    </div>
  );
}
