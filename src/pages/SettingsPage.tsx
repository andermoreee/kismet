import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { deleteAccount, setMatchable, unblockUser } from '../lib/actions';
import { Btn, Modal, fmtDate } from '../components/ui';
import { useAuth } from '../state/auth';
import { useToast } from '../state/toast';

export default function SettingsPage() {
  const { user, profile, logout } = useAuth(); const toast = useToast();
  const [blocked, setBlocked] = useState<{ id: string; at?: number }[]>([]);
  const [del, setDel] = useState(false); const [typed, setTyped] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => onSnapshot(collection(db, 'blocks', user!.uid, 'blocked'), s => setBlocked(s.docs.map(d => ({ id: d.id, at: d.data().at?.toMillis?.() })))), [user]);

  const toggle = async (v: boolean) => { try { await setMatchable(user!.uid, v, profile!.country); toast(v ? 'You are in the matching pool.' : 'You will not be matched until you switch this back on.', 'info'); } catch { toast('Could not update.', 'error'); } };
  const unblock = async (id: string) => { try { await unblockUser(user!.uid, id); toast('Unblocked', 'success'); } catch (e: any) { toast(e.message, 'error'); } };
  const remove = async () => { setBusy(true); try { await deleteAccount(user!.uid, profile!.username.toLowerCase()); } catch (e: any) { toast(e.message, 'error'); setBusy(false); } };

  return (
    <div className="page page-narrow">
      <div className="eyebrow">Account</div><h1 className="page-title">Settings</h1>
      <div className="stack" style={{ marginTop: 34, gap: 28 }}>
        <section className="panel" style={{ padding: 22 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div><div style={{ fontWeight: 650 }}>Available for matching</div><div className="mute" style={{ fontSize: 13.5, maxWidth: 420 }}>Turn off to take a break. Your current connection continues; you just won't get a new one.</div></div>
            <label className="switch"><input type="checkbox" checked={!!profile?.matchable} onChange={e => toggle(e.target.checked)} aria-label="Available for matching" /><span /></label>
          </div>
        </section>
        <section className="panel" style={{ padding: 22 }}>
          <div style={{ fontWeight: 650, marginBottom: 4 }}>Signed in as</div><div className="mute">{user!.email}</div>
          <div className="mute" style={{ fontSize: 13, marginTop: 4 }}>Your email is never shown to other users.</div>
          <div style={{ marginTop: 16 }}><Btn variant="ghost" onClick={logout}>Sign out</Btn></div>
        </section>
        <section className="panel" style={{ padding: 22 }}>
          <div style={{ fontWeight: 650, marginBottom: 12 }}>Blocked people ({blocked.length})</div>
          {blocked.length === 0 ? <div className="mute">No one blocked.</div> : blocked.map(b => (
            <div className="row" key={b.id} style={{ justifyContent: 'space-between', padding: '8px 0', borderTop: '1px solid var(--line)' }}><span className="mute">Blocked {fmtDate(b.at)}</span><Btn size="sm" variant="ghost" onClick={() => unblock(b.id)}>Unblock</Btn></div>
          ))}
        </section>
        <section className="panel" style={{ padding: 22, borderColor: 'rgba(229,72,77,.3)' }}>
          <div style={{ fontWeight: 650 }}>Delete account</div><div className="mute" style={{ fontSize: 13.5, margin: '4px 0 14px' }}>Removes your profile, photo and username permanently. Reports about conduct are retained for safety.</div>
          <Btn variant="danger-ghost" onClick={() => setDel(true)}>Delete my account</Btn>
        </section>
        <p className="hint">Data retention: messages and media become unreadable 48 hours after a connection ends, and are deleted from the database when someone opens Kismet 7 days after it ends.</p>
      </div>
      <Modal open={del} onClose={() => setDel(false)} label="Delete account">
        <h2>Delete your account?</h2><p className="dim">This cannot be undone. Type <b>{profile?.username}</b> to confirm.</p>
        <input className="input" value={typed} onChange={e => setTyped(e.target.value)} aria-label="Type your username" />
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}><Btn variant="quiet" onClick={() => setDel(false)}>Cancel</Btn><Btn variant="danger" busy={busy} disabled={typed !== profile?.username} onClick={remove}>Delete forever</Btn></div>
      </Modal>
    </div>
  );
}
