import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { Connection } from '../lib/types';

/** Per-connection read cursors for me. */
export function useMyReadTimes(conns: Connection[] | null, uid: string) {
  const [map, setMap] = useState<Record<string, number>>({});
  const key = (conns ?? []).map(c => c.id).join(',');
  useEffect(() => {
    const unsubs = (conns ?? []).filter(c => !c.purged).map(c =>
      onSnapshot(doc(db, 'connections', c.id, 'reads', uid), s => setMap(m => ({ ...m, [c.id]: s.data()?.lastReadAt?.toMillis?.() ?? 0 })), () => undefined));
    return () => unsubs.forEach(u => u());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, uid]);
  return map;
}

export const isUnread = (c: Connection, uid: string, reads: Record<string, number>) =>
  !!c.lastMessage && c.lastMessage.senderId !== uid && (c.lastMessage.at?.toMillis?.() ?? Date.now()) > (reads[c.id] ?? 0);

export function useUnread(conns: Connection[] | null, uid: string) {
  const reads = useMyReadTimes(conns, uid);
  return (conns ?? []).filter(c => isUnread(c, uid, reads)).length;
}
