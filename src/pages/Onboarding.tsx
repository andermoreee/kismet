import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Camera } from 'lucide-react';
import { completeProfile, setAvatar } from '../lib/actions';
import { COUNTRIES, flag } from '../lib/countries';
import { Btn } from '../components/ui';
import { useAuth } from '../state/auth';
import { useToast } from '../state/toast';

export const INTEREST_SUGGESTIONS = ['Music', 'Travel', 'Books', 'Film', 'Cooking', 'Gaming', 'Hiking', 'Art', 'Tech', 'Football', 'Languages', 'Photography'];

export default function Onboarding() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [username, setUsername] = useState(''); const [country, setCountry] = useState(''); const [birthDate, setBirth] = useState('');
  const [bio, setBio] = useState(''); const [interests, setInterests] = useState<string[]>([]); const [terms, setTerms] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null); const [preview, setPreview] = useState<string>('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const valid0 = /^[A-Za-z0-9_]{3,20}$/.test(username) && country && birthDate;
  const toggle = (i: string) => setInterests(a => (a.includes(i) ? a.filter(x => x !== i) : a.length < 6 ? [...a, i] : a));

  async function finish() {
    setBusy(true); setErr('');
    try {
      await completeProfile(user!.uid, { username, country, birthDate, bio, interests });
      if (photo && user) {
        try { await setAvatar(user.uid, photo); }
        catch (e: any) { toast(e.message || 'Photo could not be added. You can try again in your profile.', 'error'); }
      }
    } catch (e: any) { setErr(e.message); setStep(e.message.includes('sername') || e.message.includes('reserved') || e.message.includes('18') ? 0 : 1); setBusy(false); }
  }

  return (
    <div className="auth">
      <section className="auth-art">
        <div className="brand" style={{ fontSize: 38 }}>kismet<i>.</i></div>
        <div>
          <h1>Who should<br />they <em>meet?</em></h1>
          <p className="dim" style={{ maxWidth: 380, marginTop: 18, fontSize: 17 }}>Your username, country and photo are all your match sees at first. Your email and birth date stay private.</p>
        </div>
      </section>
      <section className="auth-form">
        <div className="auth-card stack">
          <div className="steps">{[0, 1].map(i => <i key={i} className={step >= i ? 'on' : ''} />)}</div>
          <AnimatePresence mode="wait">
            {step === 0 ? (
              <motion.div key="a" className="stack" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: .3 }}>
                <h2>The basics</h2>
                <div className="field"><label htmlFor="un">Username</label><input id="un" className="input" value={username} onChange={e => setUsername(e.target.value.replace(/\s/g, ''))} maxLength={20} placeholder="e.g. night_owl" autoComplete="off" /><span className="hint">3–20 letters, numbers or underscores. Permanent.</span></div>
                <div className="field"><label htmlFor="co">Country</label>
                  <select id="co" className="select" value={country} onChange={e => setCountry(e.target.value)}><option value="">Choose…</option>{COUNTRIES.map(c => <option key={c.code} value={c.code}>{flag(c.code)}  {c.name}</option>)}</select></div>
                <div className="field"><label htmlFor="bd">Date of birth</label><input id="bd" className="input" type="date" value={birthDate} max={new Date().toISOString().slice(0, 10)} onChange={e => setBirth(e.target.value)} /><span className="hint">Kismet is 18+. We store this privately to verify age.</span></div>
                {err && <div className="err" role="alert">{err}</div>}
                <Btn size="lg" block disabled={!valid0} onClick={() => { setErr(''); setStep(1); }}>Continue</Btn>
                <button className="btn btn-quiet btn-sm" onClick={logout}>Sign out</button>
              </motion.div>
            ) : (
              <motion.div key="b" className="stack" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: .3 }}>
                <h2>Make it you</h2>
                <div className="row" style={{ gap: 18 }}>
                  <button className="avatar" style={{ width: 88, height: 88, border: '1px dashed var(--faint)' }} onClick={() => fileRef.current?.click()} aria-label="Choose a profile photo">
                    {preview ? <img src={preview} alt="" /> : <Camera size={24} color="var(--mute)" />}
                  </button>
                  <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e => { const f = e.target.files?.[0]; if (f) { setPhoto(f); setPreview(URL.createObjectURL(f)); } }} />
                  <div className="hint">Optional. Photos are shrunk to a small size and stored in your profile.</div>
                </div>
                <div className="field"><label htmlFor="bio">Short bio <span className="mute">({bio.length}/160)</span></label><textarea id="bio" className="textarea" maxLength={160} value={bio} onChange={e => setBio(e.target.value)} placeholder="Two lines on who you are." /></div>
                <div className="field"><label>Interests <span className="mute">(up to 6)</span></label>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>{INTEREST_SUGGESTIONS.map(i => <button key={i} type="button" onClick={() => toggle(i)} className={`chip ${interests.includes(i) ? 'chip-ember' : ''}`}>{i}</button>)}</div></div>
                <label className="row" style={{ alignItems: 'flex-start', gap: 12, cursor: 'pointer' }}>
                  <input type="checkbox" checked={terms} onChange={e => setTerms(e.target.checked)} style={{ marginTop: 4, accentColor: '#ff6a3d', width: 18, height: 18 }} />
                  <span className="dim" style={{ fontSize: 13.5 }}>I am 18 or older. I'll be respectful, and I understand conversations are deleted after the connection ends, and reports can be reviewed by moderators.</span>
                </label>
                {err && <div className="err" role="alert">{err}</div>}
                <div className="row"><Btn variant="ghost" onClick={() => setStep(0)}>Back</Btn><Btn size="lg" busy={busy} disabled={!terms} className="grow" onClick={finish}>Find my first stranger</Btn></div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </section>
    </div>
  );
}
