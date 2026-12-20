import { useEffect, useRef } from 'react';
import { releaseSlot, tryMatch, heartbeat, purgeExpired } from '../lib/actions';
import { serverNow } from '../lib/clock';
import { useAuth } from './auth';
import { useConns } from './data';

/**
 * Free plan: there is no scheduler, so matching happens while someone has Kismet open.
 * Every minute (and whenever their connection ends) a free, available user looks for another free user and pairs them,
 * through the same rules-checked batch any client would use.
 */
export function useMatchmaker() {
  const { user, pool, profile, moderation } = useAuth();
  const conns = useConns();
  const busy = useRef(false);
  const uid = user?.uid;
  const country = profile?.country;
  const restricted = moderation?.status !== 'active' && moderation?.status !== undefined;

  // keep presence fresh on load
  useEffect(() => { if (uid && country) heartbeat(uid, country); }, [uid, country]);

  // free my slot if my connection was closed by a block or by moderation
  useEffect(() => {
    if (!uid || !pool || !conns) return;
    const mine = conns.find(c => c.id === pool.connectionId);
    if (mine && mine.status !== 'active' && pool.busyUntil.toMillis() > serverNow()) releaseSlot(uid);
  }, [uid, pool, conns]);

  // best-effort tidy-up of conversations past the 7-day retention window
  useEffect(() => { conns?.filter(c => !c.purged).forEach(c => purgeExpired(c.id, c.expiresAt.toMillis())); }, [conns]);

  useEffect(() => {
    if (!uid || restricted) return;
    const run = async () => {
      if (busy.current || document.hidden) return;
      busy.current = true;
      try { await tryMatch(uid); } catch { /* offline or quota: try again next tick */ } finally { busy.current = false; }
    };
    const first = setTimeout(run, 1500);
    const iv = setInterval(run, 60_000);
    return () => { clearTimeout(first); clearInterval(iv); };
  }, [uid, restricted]);
}
