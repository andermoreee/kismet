import { useCallback, useEffect, useState } from 'react';
import { Timestamp, collection, getCountFromServer, getDocs, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { Link } from 'react-router-dom';
import { db } from '../../lib/firebase';
import { serverNow } from '../../lib/clock';
import { Skeleton, Verified, fmtDateTime } from '../../components/ui';
import { countryName, flag } from '../../lib/countries';

interface Stats { users: number; active: number; activeConnections: number; reportsTotal: number; reportsPending: number; banned: number; suspended: number; recentUsers: { uid: string; username: string; country: string; verified: boolean; createdAt: number }[] }

export default function Overview() {
  const [s, setS] = useState<Stats | null>(null); const [err, setErr] = useState('');
  const [logs, setLogs] = useState<any[]>([]); const [tick, setTick] = useState(0);
  const load = useCallback(async () => {
    try {
      const n = async (q: any) => (await getCountFromServer(q)).data().count;
      const now = serverNow(); const day = Timestamp.fromMillis(now - 86400_000);
      const [users, active, busy, reportsTotal, reportsPending, banned, suspended, recent] = await Promise.all([
        n(collection(db, 'users')), n(query(collection(db, 'pool'), where('beat', '>', day))), n(query(collection(db, 'pool'), where('busyUntil', '>', Timestamp.fromMillis(now)))),
        n(collection(db, 'reports')), n(query(collection(db, 'reports'), where('status', '==', 'pending'))),
        n(query(collection(db, 'moderation'), where('status', '==', 'banned'))), n(query(collection(db, 'moderation'), where('status', '==', 'suspended'))),
        getDocs(query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(6))),
      ]);
      setS({ users, active, activeConnections: Math.round(busy / 2), reportsTotal, reportsPending, banned, suspended,
        recentUsers: recent.docs.map(d => ({ uid: d.id, username: d.data().username, country: d.data().country, verified: d.data().verified, createdAt: d.data().createdAt?.toMillis?.() ?? 0 })) });
      setErr('');
    } catch (e: any) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); const i = setInterval(load, 15_000); return () => clearInterval(i); }, [load]);
  // Reports/audit changes push fresh numbers immediately.
  useEffect(() => onSnapshot(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(8)), q => { setLogs(q.docs.map(d => ({ id: d.id, ...d.data() }))); setTick(t => t + 1); }), []);
  useEffect(() => { if (tick > 1) load(); }, [tick, load]);
  useEffect(() => onSnapshot(query(collection(db, 'reports'), limit(1)), () => load()), [load]);

  const cells: [string, number | undefined, boolean?][] = [['Registered users', s?.users], ['Active (24h)', s?.active], ['Live connections', s?.activeConnections], ['Total reports', s?.reportsTotal], ['Pending reports', s?.reportsPending, true], ['Banned', s?.banned], ['Suspended', s?.suspended]];
  return (
    <>
      <div className="eyebrow">Admin</div><h1 className="page-title">Overview</h1>
      {err && <p className="err">{err}</p>}
      <div className="stat-grid" style={{ margin: '30px 0' }}>
        {cells.map(([k, v, a]) => <div key={k} className={`stat ${a && v ? 'alert' : ''}`}><div className="eyebrow">{k}</div><div className="n">{v ?? <Skeleton w={60} h={40} />}</div></div>)}
      </div>
      <div className="split">
        <section className="panel" style={{ padding: 20 }}>
          <div className="eyebrow" style={{ marginBottom: 12 }}>Recently registered</div>
          {!s ? <Skeleton h={120} /> : s.recentUsers.map(u => (
            <Link key={u.uid} to={`/admin/users/${u.uid}`} className="row" style={{ padding: '10px 0', borderTop: '1px solid var(--line)', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
              <span className="row" style={{ gap: 6 }}>{u.username}{u.verified && <Verified size={14} />}<span className="mute" style={{ whiteSpace: 'nowrap' }}>{flag(u.country)} {countryName(u.country)}</span></span><span className="mute" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{fmtDateTime(u.createdAt)}</span>
            </Link>))}
        </section>
        <section className="panel" style={{ padding: 20 }}>
          <div className="eyebrow" style={{ marginBottom: 14 }}>Recent moderation actions</div>
          {logs.length === 0 ? <span className="mute">No actions yet.</span> : <div className="tl">{logs.map(l => (
            <div className="tl-item" key={l.id}><div><b>{l.adminUsername}</b> <span className="dim">{String(l.action).replace('_', ' ')}</span></div><div className="mute" style={{ fontSize: 12.5 }}>{l.createdAt ? fmtDateTime(l.createdAt.toMillis()) : 'now'}{l.reason ? ` · ${l.reason}` : ''}</div></div>))}</div>}
        </section>
      </div>
    </>
  );
}
