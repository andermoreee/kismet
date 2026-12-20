import { useState, type FormEvent } from 'react';
import { createUserWithEmailAndPassword, GoogleAuthProvider, sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPopup } from 'firebase/auth';
import { motion } from 'motion/react';
import { auth } from '../lib/firebase';
import { Btn } from '../components/ui';
import { Dial } from '../components/Dial';

const friendly = (code: string) => ({
  'auth/invalid-credential': 'Email or password is incorrect.', 'auth/wrong-password': 'Email or password is incorrect.', 'auth/user-not-found': 'Email or password is incorrect.',
  'auth/email-already-in-use': 'An account with that email already exists. Try signing in.', 'auth/weak-password': 'Use at least 8 characters.',
  'auth/invalid-email': 'That email address does not look right.', 'auth/too-many-requests': 'Too many attempts. Wait a moment and try again.',
  'auth/popup-closed-by-user': '', 'auth/operation-not-allowed': 'This sign-in method is not enabled for this project.',
} as Record<string, string>)[code] ?? 'Could not sign in. Please try again.';

export default function AuthPage() {
  const [mode, setMode] = useState<'in' | 'up'>('up');
  const [email, setEmail] = useState(''); const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [note, setNote] = useState('');

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(''); setNote('');
    try { await fn(); } catch (e: any) { setErr(friendly(e.code)); } finally { setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); run(() => (mode === 'up' ? createUserWithEmailAndPassword(auth, email, pw) : signInWithEmailAndPassword(auth, email, pw))); };

  return (
    <div className="auth">
      <section className="auth-art">
        <div className="brand" style={{ fontSize: 38 }}>kismet<i>.</i></div>
        <div style={{ display: 'grid', placeItems: 'center', margin: '28px 0' }}><div style={{ width: 'min(300px, 70vw)' }}><Dial searching /></div></div>
        <div>
          <motion.h1 initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .8, ease: [0.22, 1, 0.36, 1] }}>
            One stranger.<br /><em>24 hours.</em>
          </motion.h1>
          <p className="dim" style={{ maxWidth: 420, marginTop: 18, fontSize: 17 }}>Every day you're paired with someone, somewhere in the world. Talk, send a photo, leave a voice note. Then it ends, and the world changes again.</p>
        </div>
      </section>
      <section className="auth-form">
        <motion.div className="auth-card stack" key={mode} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .45, ease: [0.22, 1, 0.36, 1] }}>
          <div><h2>{mode === 'up' ? 'Meet someone new' : 'Welcome back'}</h2><p className="mute" style={{ margin: 0 }}>{mode === 'up' ? 'Create your account. You must be 18 or older.' : 'Your current connection is waiting.'}</p></div>
          <Btn variant="ghost" block busy={busy} onClick={() => run(() => signInWithPopup(auth, new GoogleAuthProvider()))}>
            <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>
            Continue with Google
          </Btn>
          <div className="or">or</div>
          <form className="stack" onSubmit={submit}>
            <div className="field"><label htmlFor="em">Email</label><input id="em" className="input" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /></div>
            <div className="field"><label htmlFor="pw">Password</label><input id="pw" className="input" type="password" autoComplete={mode === 'up' ? 'new-password' : 'current-password'} required minLength={8} value={pw} onChange={e => setPw(e.target.value)} placeholder="At least 8 characters" /></div>
            {err && <div className="err" role="alert">{err}</div>}{note && <div className="hint">{note}</div>}
            <Btn type="submit" size="lg" busy={busy} block>{mode === 'up' ? 'Create account' : 'Sign in'}</Btn>
          </form>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <button className="btn-quiet btn btn-sm" onClick={() => { setMode(mode === 'up' ? 'in' : 'up'); setErr(''); }}>{mode === 'up' ? 'I already have an account' : 'Create an account'}</button>
            {mode === 'in' && <button className="btn-quiet btn btn-sm" onClick={() => email ? run(async () => { await sendPasswordResetEmail(auth, email); setNote('Reset link sent if that account exists.'); }) : setErr('Enter your email first.')}>Forgot password?</button>}
          </div>
        </motion.div>
      </section>
    </div>
  );
}
