import { useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { Ban, Camera, Flag, Pencil } from 'lucide-react';
import { blockUser, setAvatar, updateProfile } from '../lib/actions';
import { COUNTRIES, countryName, flag } from '../lib/countries';
import { Avatar, Btn, Empty, Modal, Skeleton, Verified, fmtDate } from '../components/ui';
import ReportModal from '../components/ReportModal';
import { useAuth } from '../state/auth';
import { usePeerProfile } from '../state/data';
import { useToast } from '../state/toast';
import { INTEREST_SUGGESTIONS } from './Onboarding';
import type { Profile } from '../lib/types';

function ScoreRing({ score, provisional, count }: { score: number | null; provisional: boolean; count: number }) {
  const r = 66, c = 2 * Math.PI * r, pct = (score ?? 0) / 100;
  return (
    <div>
      <div className="score-ring">
        <svg viewBox="0 0 148 148"><circle cx="74" cy="74" r={r} fill="none" stroke="var(--ink-4)" strokeWidth="6" />
          <motion.circle cx="74" cy="74" r={r} fill="none" stroke="var(--ember)" strokeWidth="6" strokeLinecap="round" strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - pct) }} transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }} /></svg>
        <div className="num">{score ?? '—'}</div>
      </div>
      <div className="eyebrow" style={{ textAlign: 'center', marginTop: 10 }}>Community score</div>
      <div className="mute" style={{ textAlign: 'center', fontSize: 12, marginTop: 4 }}>{count === 0 ? 'No ratings yet' : `${count} rating${count > 1 ? 's' : ''}${provisional ? ' · provisional' : ''}`}</div>
    </div>
  );
}

export default function ProfilePage() {
  const { uid: paramUid } = useParams();
  const { user, profile: mine } = useAuth();
  const nav = useNavigate(); const toast = useToast();
  const isMe = !paramUid || paramUid === user!.uid;
  const other = usePeerProfile(isMe ? undefined : paramUid);
  const p: Profile | null = isMe ? mine : other.profile;
  const [edit, setEdit] = useState(false); const [report, setReport] = useState(false); const [block, setBlock] = useState(false);
  const [bio, setBio] = useState(''); const [country, setCountry] = useState(''); const [interests, setInterests] = useState<string[]>([]);
  const [busy, setBusy] = useState(false); const [photoBusy, setPhotoBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  if (!isMe && other.loading) return <div className="page page-narrow"><Skeleton h={160} /></div>;
  if (!p) return <div className="page"><Empty title="Profile unavailable" icon={<Ban size={28} />}>This person is no longer available.</Empty></div>;
  const uid = isMe ? user!.uid : paramUid!;

  const openEdit = () => { setBio(p.bio); setCountry(p.country); setInterests(p.interests ?? []); setEdit(true); };
  const save = async () => {
    setBusy(true);
    try { await updateProfile(uid, { bio: bio.trim(), country, interests }); toast('Profile updated', 'success'); setEdit(false); }
    catch { toast('Could not save your profile.', 'error'); } finally { setBusy(false); }
  };
  const changePhoto = async (f?: File) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size > 8 * 1024 * 1024) return toast('Use a JPEG, PNG or WebP under 8 MB.', 'error');
    setPhotoBusy(true);
    try { await setAvatar(uid, f); toast('Photo updated', 'success'); }
    catch (e: any) { toast(e.message, 'error'); } finally { setPhotoBusy(false); }
  };
  const doBlock = async () => { setBusy(true); try { await blockUser(user!.uid, uid); toast('Blocked', 'success'); nav('/'); } catch (e: any) { toast(e.message, 'error'); setBusy(false); } };

  return (
    <div className="page page-narrow">
      <motion.div className="hero" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
        <div style={{ position: 'relative' }}>
          <Avatar uid={uid} name={p.username} has={p.hasPhoto} version={p.photoVersion} size={168} />
          {isMe && <>
            <button className="icon-btn" style={{ position: 'absolute', right: 2, bottom: 2, background: 'var(--ember)', color: 'var(--ember-ink)', width: 44, height: 44, borderRadius: '50%' }} onClick={() => file.current?.click()} aria-label="Change photo" disabled={photoBusy}>{photoBusy ? <span className="spinner" /> : <Camera size={19} />}</button>
            <input ref={file} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={e => { changePhoto(e.target.files?.[0]); e.target.value = ''; }} />
          </>}
        </div>
        <div>
          <div className="eyebrow">{isMe ? 'Your profile' : 'Your connection'}</div>
          <h1 className="serif" style={{ fontSize: 'clamp(44px, 7vw, 76px)', lineHeight: .95, margin: '10px 0', letterSpacing: '-.03em' }}>{p.username}{p.verified && <> <Verified size={34} /></>}</h1>
          <div className="row dim" style={{ fontSize: 17 }}><span style={{ fontSize: 22 }}>{flag(p.country)}</span>{countryName(p.country)}</div>
        </div>
      </motion.div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 40, padding: '30px 0', alignItems: 'start' }} className="profile-body">
        <div className="stack" style={{ gap: 22 }}>
          <div><div className="eyebrow" style={{ marginBottom: 8 }}>About</div>{p.bio ? <p className="serif" style={{ fontSize: 28, lineHeight: 1.25, margin: 0 }}>{p.bio}</p> : <p className="mute" style={{ margin: 0 }}>{isMe ? 'Add a short bio so your match has something to start with.' : 'No bio.'}</p>}</div>
          <div><div className="eyebrow" style={{ marginBottom: 10 }}>Interests</div>{p.interests?.length ? <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>{p.interests.map(i => <span className="chip" key={i}>{i}</span>)}</div> : <span className="mute">None listed</span>}</div>
          <dl className="kv" style={{ margin: 0 }}><dt>Member since</dt><dd>{fmtDate(p.createdAt?.toMillis())}</dd><dt>Status</dt><dd>{p.verified ? <span className="row" style={{ gap: 6 }}><Verified size={15} />Verified by Kismet</span> : 'Standard account'}</dd></dl>
        </div>
        <ScoreRing score={p.score} provisional={p.provisional} count={p.ratingsCount} />
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {isMe ? <Btn onClick={openEdit}><Pencil size={16} />Edit profile</Btn> : <>
          <Btn variant="ghost" onClick={() => setReport(true)}><Flag size={16} />Report</Btn><Btn variant="danger-ghost" onClick={() => setBlock(true)}><Ban size={16} />Block</Btn></>}
      </div>

      <Modal open={edit} onClose={() => setEdit(false)} label="Edit profile">
        <h2>Edit profile</h2>
        <div className="stack" style={{ marginTop: 14 }}>
          <div className="field"><label htmlFor="eb">Bio <span className="mute">({bio.length}/160)</span></label><textarea id="eb" className="textarea" maxLength={160} value={bio} onChange={e => setBio(e.target.value)} /></div>
          <div className="field"><label htmlFor="ec">Country</label><select id="ec" className="select" value={country} onChange={e => setCountry(e.target.value)}>{COUNTRIES.map(c => <option key={c.code} value={c.code}>{flag(c.code)}  {c.name}</option>)}</select></div>
          <div className="field"><label>Interests</label><div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>{[...new Set([...interests, ...INTEREST_SUGGESTIONS])].map(i => <button key={i} type="button" className={`chip ${interests.includes(i) ? 'chip-ember' : ''}`} onClick={() => setInterests(a => a.includes(i) ? a.filter(x => x !== i) : a.length < 6 ? [...a, i] : a)}>{i}</button>)}</div></div>
          <div className="row" style={{ justifyContent: 'flex-end' }}><Btn variant="quiet" onClick={() => setEdit(false)}>Cancel</Btn><Btn busy={busy} onClick={save}>Save</Btn></div>
        </div>
      </Modal>
      {!isMe && <ReportModal open={report} onClose={() => setReport(false)} targetUid={uid} subject={p.username} />}
      <Modal open={block} onClose={() => setBlock(false)} label="Block"><h2>Block {p.username}?</h2><p className="dim">Your connection ends now, and you will never be matched again.</p><div className="row" style={{ justifyContent: 'flex-end' }}><Btn variant="quiet" onClick={() => setBlock(false)}>Cancel</Btn><Btn variant="danger" busy={busy} onClick={doBlock}>Block</Btn></div></Modal>
    </div>
  );
}
