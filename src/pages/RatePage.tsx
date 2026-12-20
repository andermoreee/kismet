import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { doc, onSnapshot } from 'firebase/firestore';
import { AnimatePresence, motion } from 'motion/react';
import { Check } from 'lucide-react';
import { db } from '../lib/firebase';
import { submitRating } from '../lib/actions';
import { Avatar, Btn, Skeleton, Verified } from '../components/ui';
import { useAuth } from '../state/auth';
import { usePeerProfile } from '../state/data';
import { useToast } from '../state/toast';
import type { Connection } from '../lib/types';

const word = (n: number) => n >= 90 ? 'Unforgettable' : n >= 75 ? 'Really good' : n >= 55 ? 'Pleasant' : n >= 35 ? 'Meh' : n >= 15 ? 'Not great' : 'Bad experience';
const hue = (n: number) => `hsl(${Math.round(8 + (n / 100) * 120)} 85% ${n > 50 ? 62 : 58}%)`;

export default function RatePage() {
  const { cid } = useParams(); const { user } = useAuth(); const nav = useNavigate(); const toast = useToast();
  const [conn, setConn] = useState<Connection | null | undefined>(undefined);
  const [rated, setRated] = useState(false);
  const [score, setScore] = useState(70); const [fb, setFb] = useState(''); const [busy, setBusy] = useState(false); const [done, setDone] = useState(false);
  useEffect(() => onSnapshot(doc(db, 'connections', cid!), s => setConn(s.exists() ? ({ id: s.id, ...(s.data() as object) } as Connection) : null), () => setConn(null)), [cid]);
  useEffect(() => onSnapshot(doc(db, 'ratings', `${cid}_${user!.uid}`), s => setRated(s.exists()), () => undefined), [cid, user]);
  const other = conn?.memberIds.find(x => x !== user!.uid);
  const { profile: p } = usePeerProfile(other);

  const submit = async () => {
    setBusy(true);
    try { await submitRating(user!.uid, conn!, score, fb); setDone(true); setTimeout(() => nav('/'), 2600); }
    catch (e: any) { toast(e.message, 'error'); setBusy(false); }
  };
  if (conn === undefined) return <div className="page page-narrow"><Skeleton h={300} /></div>;
  if (!conn || (conn.status === 'active' && conn.expiresAt.toMillis() > Date.now()) || (rated && !done)) {
    return <div className="rate"><div className="stack center" style={{ textAlign: 'center' }}><h1 className="serif" style={{ fontSize: 44, margin: 0 }}>{rated ? 'Already rated.' : conn && conn.status === 'active' && conn.expiresAt.toMillis() > Date.now() ? 'Still in progress.' : 'Nothing to rate.'}</h1><Btn onClick={() => nav('/')}>Back home</Btn></div></div>;
  }
  return (
    <div className="rate" style={{ ['--rate-glow' as string]: hue(score).replace(')', ' / .18)') }}>
      <AnimatePresence mode="wait">
        {!done ? (
          <motion.div key="form" className="stack" style={{ width: 'min(560px, 100%)', textAlign: 'center', gap: 22 }} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: .96 }}>
            <div className="center"><Avatar uid={other} name={p?.username} has={p?.hasPhoto} version={p?.photoVersion} size={72} /></div>
            <div><div className="eyebrow">Your 24 hours with</div><div className="serif" style={{ fontSize: 38 }}>{p?.username ?? '…'} {p?.verified && <Verified size={24} />}</div></div>
            <div><div className="rate-num" style={{ color: hue(score) }}>{score}</div><div className="serif" style={{ fontSize: 28, color: hue(score), marginTop: 8 }}>{word(score)}</div></div>
            <input type="range" min={1} max={100} value={score} className="slider" aria-label="Rating from 1 to 100" style={{ ['--p' as string]: `${((score - 1) / 99) * 100}%` }} onChange={e => setScore(+e.target.value)} />
            <div className="row mono mute" style={{ justifyContent: 'space-between', fontSize: 12, marginTop: -10 }}><span>1</span><span>100</span></div>
            <div className="field" style={{ textAlign: 'left' }}><label htmlFor="fb">Anything to add? <span className="mute">(optional · private)</span></label><textarea id="fb" className="textarea" maxLength={280} value={fb} onChange={e => setFb(e.target.value)} /></div>
            <Btn size="lg" block busy={busy} onClick={submit}>Submit rating</Btn>
            <p className="hint">Ratings are anonymous and can't be changed. Low-effort or abusive ratings carry less weight.</p>
          </motion.div>
        ) : (
          <motion.div key="done" className="stack center" style={{ textAlign: 'center' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 16 }} style={{ width: 96, height: 96, borderRadius: '50%', background: 'var(--ember)', color: 'var(--ember-ink)', display: 'grid', placeItems: 'center' }}><Check size={48} strokeWidth={2.4} /></motion.div>
            <h1 className="serif" style={{ fontSize: 56, margin: 0 }}>Thank you.</h1>
            <p className="dim">Your rating is in. Your next stranger is on the way.</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
