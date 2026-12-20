import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Timestamp, collection, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { adminBan, adminKick, adminSetVerified, adminSuspend, adminUnban, adminWarn } from '../../lib/actions';
import { scoreFromBuckets } from '../../lib/scoring';
import { useAuth } from '../../state/auth';
import { countryName, flag } from '../../lib/countries';
import { Btn, Modal, Skeleton, Verified, fmtDate, fmtDateTime } from '../../components/ui';
import { useToast } from '../../state/toast';

type Action = 'warn' | 'kick' | 'suspend' | 'ban' | 'unban';
const WARN_CATS = ['harassment', 'spam', 'inappropriate_content', 'impersonation', 'underage', 'other'];

export default function UsersAdmin() {
  const { uid } = useParams(); const nav = useNavigate();
  const [q, setQ] = useState(''); const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      const s = q.trim().toLowerCase();
      const qq = s ? query(collection(db, 'users'), where('usernameLower', '>=', s), where('usernameLower', '<=', s + '\uf8ff'), orderBy('usernameLower'), limit(25)) : query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(25));
      getDocs(qq).then(r => setRows(r.docs.map(d => ({ uid: d.id, ...d.data() })))).catch(() => setRows([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <>
      <div className="eyebrow">Admin</div><h1 className="page-title">Users</h1>
      <div className="split" style={{ marginTop: 26 }}>
        <section>
          <div className="field" style={{ position: 'relative', marginBottom: 14 }}><Search size={16} style={{ position: 'absolute', left: 14, top: 15, color: 'var(--mute)' }} /><input className="input" style={{ paddingLeft: 40 }} placeholder="Search username…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search users" /></div>
          <div className="panel" style={{ overflow: 'auto', maxHeight: '65vh' }}>
            {!rows ? <div style={{ padding: 16 }}><Skeleton h={100} /></div> : <table className="tbl"><tbody>
              {rows.map(u => <tr key={u.uid} className="click" style={uid === u.uid ? { background: 'var(--ink-3)' } : undefined} onClick={() => nav(`/admin/users/${u.uid}`)}>
                <td><span className="row" style={{ gap: 6 }}>{u.username}{u.verified && <Verified size={14} />}</span><span className="mute" style={{ fontSize: 12.5 }}>{flag(u.country)} {countryName(u.country)}</span></td>
                </tr>)}
              {rows.length === 0 && <tr><td className="mute" style={{ textAlign: 'center', padding: 30 }}>No matches</td></tr>}
            </tbody></table>}
          </div>
        </section>
        {uid ? <Detail uid={uid} key={uid} /> : <div className="panel mute" style={{ padding: 40, textAlign: 'center' }}>Select a user to see their account.</div>}
      </div>
    </>
  );
}

function Detail({ uid }: { uid: string }) {
  const toast = useToast(); const { user, profile: me } = useAuth(); const admin = { uid: user!.uid, username: me!.username };
  const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  const [act, setAct] = useState<Action | null>(null);
  const [reason, setReason] = useState(''); const [hours, setHours] = useState(24); const [cat, setCat] = useState('harassment'); const [sev, setSev] = useState('medium'); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const ms = (t: any) => t?.toMillis?.() ?? null;
      const [u, mod, sc, pool, warns, hist, against, filed] = await Promise.all([
        getDoc(doc(db, 'users', uid)), getDoc(doc(db, 'moderation', uid)), getDoc(doc(db, 'scores', uid)), getDoc(doc(db, 'pool', uid)),
        getDocs(query(collection(db, 'warnings'), where('uid', '==', uid))),
        getDocs(query(collection(db, 'auditLogs'), where('targetUid', '==', uid), orderBy('createdAt', 'desc'), limit(30))),
        getCountFromServer(query(collection(db, 'reports'), where('reportedId', '==', uid))), getCountFromServer(query(collection(db, 'reports'), where('reporterId', '==', uid))),
      ]);
      if (!u.exists()) { setErr('This account no longer exists.'); return; }
      const score = scoreFromBuckets(sc.data() as any); const m: any = mod.data() ?? { status: 'active' };
      setD({
        uid, profile: { ...u.data(), createdAt: ms(u.data().createdAt), lastSeenAt: ms(pool.data()?.beat), score: score.score, ratingsCount: score.count },
        moderation: { ...m, until: ms(m.until) },
        warnings: warns.docs.map(w => ({ id: w.id, ...w.data(), createdAt: ms(w.data().createdAt), acknowledgedAt: ms(w.data().acknowledgedAt) })).sort((a: any, b: any) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
        history: hist.docs.map(h => ({ id: h.id, ...h.data(), createdAt: ms(h.data().createdAt) })),
        reportsAgainst: against.data().count, reportsFiled: filed.data().count,
      });
    } catch (e: any) { setErr(e.message); }
  }, [uid]);
  useEffect(() => { load(); }, [load]);

  const run = async () => {
    setBusy(true);
    try {
      const r = reason.trim() || (act === 'kick' ? 'Signed out by a moderator.' : 'Restriction lifted.');
      if (act === 'warn') await adminWarn(admin, uid, { category: cat, severity: sev, explanation: r });
      else if (act === 'kick') await adminKick(admin, uid, r);
      else if (act === 'suspend') await adminSuspend(admin, uid, r, new Date(Date.now() + Math.min(2160, Math.max(1, hours)) * 3600_000));
      else if (act === 'ban') await adminBan(admin, uid, r);
      else await adminUnban(admin, uid, r);
      toast(`${act} applied`, 'success'); setAct(null); setReason(''); load();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const toggleVerify = async () => {
    try { await adminSetVerified(admin, uid, !d.profile.verified); toast(d.profile.verified ? 'Badge removed' : 'Verified', 'success'); load(); } catch (e: any) { toast(e.message, 'error'); }
  };
  if (err) return <div className="panel err" style={{ padding: 24 }}>{err}</div>;
  if (!d) return <Skeleton h={300} />;
  const p = d.profile, m = d.moderation, restricted = m.status !== 'active';
  const titles: Record<Action, string> = { warn: 'Issue warning', kick: 'Kick user', suspend: 'Suspend user', ban: 'Permanently ban', unban: 'Lift restriction' };
  return (
    <section className="panel" style={{ padding: 24 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div><h2 className="serif" style={{ fontSize: 40, margin: 0, lineHeight: 1 }}>{p.username} {p.verified && <Verified size={24} />}</h2><div className="mute" style={{ marginTop: 6 }}>{flag(p.country)} {countryName(p.country)}</div></div>
        <span className={`status ${m.status}`}>{m.status}</span>
      </div>
      <dl className="kv" style={{ margin: '18px 0' }}>
        <dt>UID</dt><dd className="mono" style={{ fontSize: 12.5, wordBreak: 'break-all' }}>{d.uid}</dd><dt>Joined</dt><dd>{fmtDate(p.createdAt)}</dd><dt>Last seen</dt><dd>{fmtDateTime(p.lastSeenAt)}</dd>
        <dt>Score</dt><dd>{p.score ?? '—'} <span className="mute">({p.ratingsCount} ratings)</span></dd><dt>Reports</dt><dd>{d.reportsAgainst} against · {d.reportsFiled} filed</dd>        <dt>Bio</dt><dd>{p.bio || <span className="mute">—</span>}</dd>
        {restricted && <><dt>Sanction</dt><dd>{m.reason} <span className="mute">· {m.type}{m.until ? ` until ${fmtDateTime(m.until)}` : ''}</span></dd></>}
      </dl>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <Btn size="sm" variant="ghost" onClick={toggleVerify}>{p.verified ? 'Remove badge' : 'Give verified badge'}</Btn>
        <Btn size="sm" variant="ghost" onClick={() => setAct('warn')}>Warn</Btn><Btn size="sm" variant="ghost" onClick={() => setAct('kick')}>Kick</Btn>
        {restricted ? <Btn size="sm" onClick={() => setAct('unban')}>Unban / lift</Btn> : <><Btn size="sm" variant="danger-ghost" onClick={() => setAct('suspend')}>Suspend</Btn><Btn size="sm" variant="danger" onClick={() => setAct('ban')}>Ban</Btn></>}
      </div>
      <hr className="divider" style={{ margin: '24px 0' }} />
      <div className="eyebrow" style={{ marginBottom: 12 }}>Warnings ({d.warnings.length})</div>
      {d.warnings.length === 0 ? <span className="mute">None.</span> : d.warnings.map((w: any) => <div key={w.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}><span className={`mono sev-${w.severity}`} style={{ fontSize: 11.5, textTransform: 'uppercase' }}>{w.severity} · {w.category.replace('_', ' ')}</span><div>{w.explanation}</div><div className="mute" style={{ fontSize: 12 }}>{w.issuedBy} · {fmtDateTime(w.createdAt)} · {w.acknowledgedAt ? 'acknowledged' : 'not yet acknowledged'}</div></div>)}
      <div className="eyebrow" style={{ margin: '24px 0 12px' }}>Account history</div>
      {d.history.length === 0 ? <span className="mute">No moderation history.</span> : <div className="tl">{d.history.map((h: any) => <div className="tl-item" key={h.id}><b>{h.action.replace('_', ' ')}</b> <span className="mute">by {h.adminUsername} · {fmtDateTime(h.createdAt)}</span>{h.reason && <div className="dim" style={{ fontSize: 13.5 }}>{h.reason}</div>}</div>)}</div>}

      <Modal open={!!act} onClose={() => setAct(null)} label={act ? titles[act] : ''}>
        {act && <div className="stack">
          <h2>{titles[act]}: {p.username}</h2>
          {act === 'warn' && <><div className="field"><label>Category</label><select className="select" value={cat} onChange={e => setCat(e.target.value)}>{WARN_CATS.map(c => <option key={c} value={c}>{c.replace('_', ' ')}</option>)}</select></div>
            <div className="field"><label>Severity</label><select className="select" value={sev} onChange={e => setSev(e.target.value)}><option>low</option><option>medium</option><option>high</option></select></div></>}
          {act === 'suspend' && <div className="field"><label>Duration (hours, max 2160)</label><input className="input" type="number" min={1} max={2160} value={hours} onChange={e => setHours(+e.target.value)} /></div>}
          <div className="field"><label htmlFor="ar">{act === 'warn' ? 'Explanation (shown to the user)' : 'Reason'}{act === 'ban' || act === 'suspend' ? ' (shown to the user)' : ''}</label><textarea id="ar" className="textarea" value={reason} onChange={e => setReason(e.target.value)} maxLength={600} /></div>
          {(act === 'ban' || act === 'suspend' || act === 'kick') && <p className="hint">Their live connection ends and all sessions are signed out immediately. Logged in the audit trail.</p>}
          <div className="row" style={{ justifyContent: 'flex-end' }}><Btn variant="quiet" onClick={() => setAct(null)}>Cancel</Btn><Btn variant={act === 'ban' ? 'danger' : 'primary'} busy={busy} disabled={(act !== 'kick' && act !== 'unban' && reason.trim().length < 5)} onClick={run}>Confirm</Btn></div>
        </div>}
      </Modal>
    </section>
  );
}
