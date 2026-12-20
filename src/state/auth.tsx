import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { syncClock } from '../lib/clock';
import { heartbeat } from '../lib/actions';
import { scoreFromBuckets } from '../lib/scoring';
import type { Moderation, PoolDoc, Profile, Warning } from '../lib/types';

interface AuthState {
  user: User | null; ready: boolean; isAdmin: boolean;
  profile: Profile | null; profileReady: boolean; pool: PoolDoc | null;
  moderation: Moderation | null; kicked: boolean; sessionStart: number;
  warnings: Warning[];
  logout: () => Promise<void>; dismissKick: () => Promise<void>; refreshClaims: () => Promise<void>;
}
const Ctx = createContext<AuthState>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [sessionStart, setSessionStart] = useState(0);
  const [base, setBase] = useState<Omit<Profile, 'score' | 'ratingsCount' | 'provisional' | 'matchable'> | null>(null);
  const [scores, setScores] = useState<Record<string, number> | null>(null);
  const [pool, setPool] = useState<PoolDoc | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [moderation, setModeration] = useState<Moderation | null>(null);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [kickAcked, setKickAcked] = useState(false);
  const country = useRef('');

  const loadClaims = async (u: User, force = false) => {
    const t = await u.getIdTokenResult(force);
    setIsAdmin(t.claims.admin === true);
    setSessionStart(Number(t.claims.auth_time ?? 0) * 1000);
  };

  useEffect(() => onAuthStateChanged(auth, async u => {
    setUser(u); setBase(null); setScores(null); setPool(null); setProfileReady(false); setModeration(null); setWarnings([]); setKickAcked(false);
    if (u) { await loadClaims(u).catch(() => undefined); syncClock(); }
    else { setIsAdmin(false); }
    setReady(true);
  }), []);

  useEffect(() => {
    if (!user) return;
    const uid = user.uid;
    const unsubs = [
      onSnapshot(doc(db, 'users', uid), s => { setBase(s.exists() ? (s.data() as never) : null); country.current = s.data()?.country ?? ''; setProfileReady(true); }, () => setProfileReady(true)),
      onSnapshot(doc(db, 'scores', uid), s => setScores(s.exists() ? (s.data() as Record<string, number>) : null), () => undefined),
      onSnapshot(doc(db, 'pool', uid), s => setPool(s.exists() ? (s.data() as PoolDoc) : null), () => undefined),
      onSnapshot(doc(db, 'moderation', uid), s => setModeration(s.exists() ? (s.data() as Moderation) : { status: 'active' })),
      onSnapshot(query(collection(db, 'warnings'), where('uid', '==', uid)), s =>
        setWarnings(s.docs.map(d => ({ id: d.id, ...(d.data() as object) }) as Warning).filter(w => !w.acknowledgedAt && w.createdAt))),
    ];
    // Presence: lets matching skip people who have long gone.
    const iv = setInterval(() => country.current && heartbeat(uid, country.current), 5 * 60_000);
    return () => { unsubs.forEach(u => u()); clearInterval(iv); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const profile = useMemo<Profile | null>(() => {
    if (!base) return null;
    const sc = scoreFromBuckets(scores);
    return { ...base, score: sc.score, ratingsCount: sc.count, provisional: sc.provisional, matchable: pool?.matchable ?? true };
  }, [base, scores, pool]);

  // A kick is a timestamp on the moderation doc newer than this session's sign-in.
  const kicked = useMemo(() => {
    const k = moderation?.kickedAt?.toMillis?.();
    return !!k && k > sessionStart && !kickAcked;
  }, [moderation, sessionStart, kickAcked]);

  const value: AuthState = {
    user, ready, isAdmin, profile, profileReady, pool, moderation, kicked, sessionStart, warnings,
    logout: () => signOut(auth),
    dismissKick: async () => { setKickAcked(true); await signOut(auth); },
    refreshClaims: async () => { if (user) await loadClaims(user, true); },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
