import { createContext, createElement, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, where, type Timestamp } from 'firebase/firestore';
import { scoreFromBuckets } from '../lib/scoring';
import { previewOf } from '../lib/actions';
import { db } from '../lib/firebase';
import type { Connection, Message, Profile } from '../lib/types';

/** Live profile of another user (users doc + their public score histogram). `denied` if rules refuse (blocked / no longer visible). */
export function usePeerProfile(uid?: string) {
  const [state, setState] = useState<{ profile: Profile | null; denied: boolean; loading: boolean }>({ profile: null, denied: false, loading: !!uid });
  useEffect(() => {
    if (!uid) { setState({ profile: null, denied: false, loading: false }); return; }
    setState(s => ({ ...s, loading: true }));
    let base: any = null, scores: any = null, ok = false, bad = false;
    const emit = () => {
      if (bad) return setState({ profile: null, denied: true, loading: false });
      if (!ok) return;
      const sc = scoreFromBuckets(scores);
      setState({ profile: base ? { ...base, score: sc.score, ratingsCount: sc.count, provisional: sc.provisional, matchable: true } : null, denied: false, loading: false });
    };
    const u1 = onSnapshot(doc(db, 'users', uid), s => { base = s.exists() ? s.data() : null; ok = true; bad = false; emit(); }, () => { bad = true; emit(); });
    const u2 = onSnapshot(doc(db, 'scores', uid), s => { scores = s.exists() ? s.data() : null; emit(); }, () => undefined);
    return () => { u1(); u2(); };
  }, [uid]);
  return state;
}

/** Connections for this user, with the last message, per-person message counts and my own rating joined in (recent ones only, to stay inside free read quotas). */
export function useConnections(uid?: string) {
  const [conns, setConns] = useState<Connection[] | null>(null);
  const [extra, setExtra] = useState<Record<string, Partial<Connection>>>({});
  useEffect(() => {
    if (!uid) return;
    return onSnapshot(
      query(collection(db, 'connections'), where('memberIds', 'array-contains', uid), orderBy('startedAt', 'desc'), limit(12)),
      s => setConns(s.docs.map(d => ({ id: d.id, ratedBy: {}, msgCounts: {}, lastMessage: null, ...(d.data() as object) }) as Connection)),
      () => setConns([]));
  }, [uid]);
  const recent = (conns ?? []).slice(0, 4).map(c => c.id).join(',');
  useEffect(() => {
    if (!uid || !recent) return;
    const patch = (id: string, p: Partial<Connection>) => setExtra(m => ({ ...m, [id]: { ...m[id], ...p } }));
    const unsubs = recent.split(',').flatMap(id => [
      onSnapshot(query(collection(db, 'connections', id, 'messages'), orderBy('createdAt', 'desc'), limit(1)), s => {
        const m = s.docs[0]?.data({ serverTimestamps: 'estimate' }) as any;
        patch(id, { lastMessage: m ? { at: m.createdAt as Timestamp, senderId: m.senderId, preview: previewOf(m) } : null });
      }, () => patch(id, { purged: true })),
      onSnapshot(collection(db, 'connections', id, 'members'), s => patch(id, { msgCounts: Object.fromEntries(s.docs.map(d => [d.id, d.data().count as number])) }), () => undefined),
      onSnapshot(doc(db, 'ratings', `${id}_${uid}`), s => patch(id, { ratedBy: { [uid]: s.exists() } }), () => undefined),
    ]);
    return () => unsubs.forEach(u => u());
  }, [uid, recent]);
  return useMemo(() => conns && conns.map(c => ({ ...c, ...extra[c.id] }) as Connection), [conns, extra]);
}

export function useMessages(cid?: string) {
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    setMsgs(null); setError(false);
    if (!cid) return;
    return onSnapshot(
      query(collection(db, 'connections', cid, 'messages'), orderBy('createdAt', 'asc'), limit(500)),
      { includeMetadataChanges: false },
      s => setMsgs(s.docs.map(d => ({ id: d.id, ...(d.data({ serverTimestamps: 'estimate' }) as object) }) as Message)),
      () => { setError(true); setMsgs([]); });
  }, [cid]);
  return { msgs, error };
}

export function useReads(cid?: string, uid?: string) {
  const [other, setOther] = useState<number>(0);
  const [mine, setMine] = useState<number>(0);
  useEffect(() => {
    if (!cid) return;
    return onSnapshot(collection(db, 'connections', cid, 'reads'), s => {
      s.docs.forEach(d => {
        const t = d.data().lastReadAt?.toMillis?.() ?? 0;
        if (d.id === uid) setMine(t); else setOther(t);
      });
    }, () => undefined);
  }, [cid, uid]);
  return { otherReadAt: other, myReadAt: mine };
}

/** Unread counts for each connection derived from message docs would be heavy; use lastMessage + read cursor instead. */
export function useNow(intervalMs = 1000, now: () => number = Date.now) {
  const [t, setT] = useState(now());
  useEffect(() => { const i = setInterval(() => setT(now()), intervalMs); return () => clearInterval(i); }, [intervalMs, now]);
  return t;
}

const ConnCtx = createContext<Connection[] | null>(null);
export function ConnectionsProvider({ uid, children }: { uid: string; children: ReactNode }) {
  const conns = useConnections(uid);
  return createElement(ConnCtx.Provider, { value: conns }, children);
}
export const useConns = () => useContext(ConnCtx);
