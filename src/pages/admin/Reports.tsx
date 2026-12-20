import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Link } from 'react-router-dom';
import { db } from '../../lib/firebase';
import { adminHandleReport } from '../../lib/actions';
import { bytesUrl } from '../../lib/media';
import { useAuth } from '../../state/auth';
import { Btn, Empty, Modal, Skeleton, fmtDateTime } from '../../components/ui';
import { useToast } from '../../state/toast';

const FILTERS = ['pending', 'investigating', 'resolved', 'dismissed', 'all'] as const;

/** Admins can read a reported conversation (rules: only when a report marks it). */
function Evidence({ r }: { r: any }) {
  const [msgs, setMsgs] = useState<any[] | null>(null); const [bad, setBad] = useState(false);
  useEffect(() => {
    if (!r.connectionId) { setMsgs([]); return; }
    return onSnapshot(query(collection(db, 'connections', r.connectionId, 'messages'), orderBy('createdAt', 'asc'), limit(80)), s => setMsgs(s.docs.map(d => ({ id: d.id, ...d.data() }))), () => setBad(true));
  }, [r.connectionId]);
  return (
    <div className="panel" style={{ padding: 14, background: 'var(--ink-2)' }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Conversation evidence{r.messageId ? ' · reported message highlighted' : ''}</div>
      {bad && <span className="mute">Conversation is gone (deleted after its retention period).</span>}
      {!bad && msgs === null && <Skeleton h={80} />}
      {msgs && !msgs.length && !bad && <span className="mute">No conversation attached (profile report).</span>}
      <div className="stack" style={{ gap: 6, maxHeight: 280, overflow: 'auto' }}>
        {msgs?.map(m => (
          <div key={m.id} style={{ fontSize: 13.5, padding: m.id === r.messageId ? 6 : 0, borderRadius: 8, background: m.id === r.messageId ? 'var(--ember-dim)' : undefined }}>
            <span className={m.senderId === r.reportedId ? '' : 'mute'} style={{ fontWeight: m.senderId === r.reportedId ? 700 : 400 }}>{m.senderId === r.reportedId ? 'REPORTED' : 'reporter'}:</span>{' '}
            {m.type === 'text' ? m.text : m.type === 'image' && m.bytes ? <img src={bytesUrl(`adm-${m.id}`, m.bytes, m.mime)} alt="Reported content" style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 10, display: 'block', marginTop: 4 }} /> : `[${m.type}]`}
          </div>))}
      </div>
    </div>
  );
}

export default function Reports() {
  const toast = useToast(); const { user, profile } = useAuth();
  const [rows, setRows] = useState<any[] | null>(null); const [f, setF] = useState<(typeof FILTERS)[number]>('pending');
  const [open, setOpen] = useState<any>(null); const [note, setNote] = useState(''); const [busy, setBusy] = useState('');
  useEffect(() => onSnapshot(query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(200)), s => setRows(s.docs.map(d => ({ id: d.id, ...d.data() }))), () => setRows([])), []);
  const shown = rows?.filter(r => f === 'all' || r.status === f);
  const act = async (status: string) => {
    setBusy(status);
    try { await adminHandleReport({ uid: user!.uid, username: profile!.username }, open, status as any, note); toast(`Report ${status}`, 'success'); setOpen(null); setNote(''); }
    catch (e: any) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  const cur = open && rows?.find(r => r.id === open.id) || open;
  return (
    <>
      <div className="eyebrow">Admin</div><h1 className="page-title">Reports</h1>
      <div className="tabs" style={{ margin: '24px 0' }}>{FILTERS.map(x => <button key={x} className={f === x ? 'on' : ''} onClick={() => setF(x)}>{x[0].toUpperCase() + x.slice(1)}{x !== 'all' && rows ? ` ${rows.filter(r => r.status === x).length}` : ''}</button>)}</div>
      <div className="panel" style={{ overflow: 'auto' }}>
        {!rows ? <div style={{ padding: 20 }}><Skeleton h={120} /></div> : shown!.length === 0 ? <Empty title="Nothing here">No {f === 'all' ? '' : f} reports.</Empty> : (
          <table className="tbl"><thead><tr><th>Report</th><th>Reason</th><th className="hide-s">Reported</th><th className="hide-s">By</th><th>Status</th><th className="hide-s">When</th></tr></thead><tbody>
            {shown!.map(r => <tr key={r.id} className="click" onClick={() => { setOpen(r); setNote(r.resolutionNote ?? ''); }}>
              <td className="mono" style={{ fontSize: 12 }}>{r.id.slice(0, 8)}</td><td>{String(r.category).replace(/_/g, ' ')}{r.source === 'auto' && <span className="kbd-tag" style={{ marginLeft: 8 }}>auto</span>}</td>
              <td className="hide-s mono" style={{ fontSize: 12 }}>{r.reportedId.slice(0, 8)}…</td><td className="hide-s mono" style={{ fontSize: 12 }}>{r.reporterId === 'system' ? 'system' : r.reporterId.slice(0, 8) + '…'}</td>
              <td><span className={`status ${r.status}`}>{r.status}</span></td><td className="hide-s mute" style={{ fontSize: 12.5 }}>{r.createdAt ? fmtDateTime(r.createdAt.toMillis()) : '…'}</td></tr>)}
          </tbody></table>)}
      </div>
      <Modal open={!!open} onClose={() => setOpen(null)} label="Report detail">
        {cur && <div className="stack">
          <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>Report</h2><span className={`status ${cur.status}`}>{cur.status}</span></div>
          <dl className="kv" style={{ margin: 0 }}>
            <dt>Report ID</dt><dd className="mono" style={{ fontSize: 12.5, wordBreak: 'break-all' }}>{cur.id}</dd><dt>Reason</dt><dd>{String(cur.category).replace(/_/g, ' ')}</dd>
            <dt>Reported</dt><dd><Link to={`/admin/users/${cur.reportedId}`} style={{ textDecoration: 'underline' }} className="mono">{cur.reportedId}</Link></dd>
            <dt>Reporter</dt><dd className="mono" style={{ fontSize: 12.5 }}>{cur.reporterId}</dd><dt>Content ref</dt><dd className="mono" style={{ fontSize: 12.5 }}>{cur.messageId ?? cur.connectionId ?? '—'}</dd>
            <dt>Filed</dt><dd>{cur.createdAt ? fmtDateTime(cur.createdAt.toMillis()) : '…'}</dd>{cur.handledBy && <><dt>Handled by</dt><dd>{cur.handledBy}</dd></>}
          </dl>
          {cur.reason && <div><div className="eyebrow" style={{ marginBottom: 6 }}>Reporter's details</div>{cur.reason}</div>}
          <Evidence r={cur} />
          <div className="field"><label htmlFor="rn">Moderator note</label><textarea id="rn" className="textarea" value={note} maxLength={600} onChange={e => setNote(e.target.value)} /></div>
          <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <Btn variant="quiet" busy={busy === 'dismissed'} onClick={() => act('dismissed')}>Dismiss</Btn>
            <Btn variant="ghost" busy={busy === 'investigating'} onClick={() => act('investigating')}>Investigate</Btn>
            <Btn busy={busy === 'resolved'} onClick={() => act('resolved')}>Resolve</Btn>
          </div>
          <Link to={`/admin/users/${cur.reportedId}`}><Btn variant="danger-ghost" block>Open user to sanction…</Btn></Link>
        </div>}
      </Modal>
    </>
  );
}
