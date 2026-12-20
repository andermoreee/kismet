import { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Link } from 'react-router-dom';
import { db } from '../../lib/firebase';
import { fmtDateTime } from '../../components/ui';

export default function AuditLog() {
  const [logs, setLogs] = useState<any[] | null>(null);
  useEffect(() => onSnapshot(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(200)), s => setLogs(s.docs.map(d => ({ id: d.id, ...d.data() })))), []);
  return (
    <>
      <div className="eyebrow">Admin</div><h1 className="page-title">Audit log</h1>
      <p className="mute">Append-only. Entries are created together with the action they describe, and the database rules refuse any edit or delete, even by admins.</p>
      <div className="panel" style={{ marginTop: 24, overflow: 'auto' }}>
        <table className="tbl"><thead><tr><th>Time</th><th>Admin</th><th>Action</th><th>Target</th><th className="hide-s">Reason</th></tr></thead><tbody>
          {logs?.map(l => <tr key={l.id}><td className="mono mute" style={{ fontSize: 12.5 }}>{l.createdAt ? fmtDateTime(l.createdAt.toMillis()) : '…'}</td><td>{l.adminUsername}</td><td><span className="status">{String(l.action).replace('_', ' ')}</span></td><td>{l.targetUid ? <Link to={`/admin/users/${l.targetUid}`} className="mono" style={{ fontSize: 12.5, textDecoration: 'underline' }}>{l.targetUid.slice(0, 8)}…</Link> : '—'}</td><td className="hide-s dim">{l.reason || '—'}</td></tr>)}
          {logs?.length === 0 && <tr><td colSpan={5} className="mute" style={{ textAlign: 'center', padding: 40 }}>No actions recorded yet.</td></tr>}
        </tbody></table>
      </div>
    </>
  );
}
