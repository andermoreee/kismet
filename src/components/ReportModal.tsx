import { useState } from 'react';
import { Flag } from 'lucide-react';
import { submitReport } from '../lib/actions';
import { useAuth } from '../state/auth';
import { Btn, Modal } from './ui';
import { useToast } from '../state/toast';

const CATS = [
  ['harassment', 'Harassment or bullying'], ['inappropriate_behavior', 'Inappropriate behavior'], ['inappropriate_image', 'Inappropriate image'],
  ['spam', 'Spam or scams'], ['suspicious_account', 'Suspicious or fake account'], ['underage', 'Appears to be under 18'], ['other', 'Something else'],
];

export default function ReportModal({ open, onClose, targetUid, connectionId, messageId, subject }: { open: boolean; onClose: () => void; targetUid: string; connectionId?: string; messageId?: string; subject: string }) {
  const toast = useToast(); const { user } = useAuth();
  const [cat, setCat] = useState(''); const [details, setDetails] = useState(''); const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await submitReport(user!.uid, { targetUid, category: cat, details, connectionId, messageId });
      toast('Report sent. A moderator will review it.', 'success'); setCat(''); setDetails(''); onClose();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} label="Report">
      <h2><Flag size={22} style={{ verticalAlign: '-3px', color: 'var(--ember)' }} /> Report {subject}</h2>
      <p className="mute" style={{ marginTop: 0 }}>{messageId ? 'Moderators can read this conversation, and it is kept past the normal deletion date.' : 'Moderators can read this conversation.'} The person is not told who reported them.</p>
      <div className="stack">
        <div className="stack" style={{ gap: 8 }}>
          {CATS.map(([k, label]) => (
            <label key={k} className="row" style={{ padding: '11px 14px', borderRadius: 11, border: `1px solid ${cat === k ? 'var(--ember)' : 'var(--line-2)'}`, background: cat === k ? 'var(--ember-dim)' : 'transparent', cursor: 'pointer', transition: 'all .2s' }}>
              <input type="radio" name="cat" checked={cat === k} onChange={() => setCat(k)} style={{ accentColor: '#ff6a3d' }} />{label}
            </label>
          ))}
        </div>
        <div className="field"><label htmlFor="rd">Details <span className="mute">(optional)</span></label><textarea id="rd" className="textarea" maxLength={600} value={details} onChange={e => setDetails(e.target.value)} placeholder="Anything that helps us understand." /></div>
        <div className="row" style={{ justifyContent: 'flex-end' }}><Btn variant="quiet" onClick={onClose}>Cancel</Btn><Btn busy={busy} disabled={!cat} onClick={send}>Send report</Btn></div>
      </div>
    </Modal>
  );
}
