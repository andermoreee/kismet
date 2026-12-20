import { Timestamp, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';

/** Offset between Firestore's clock and this device's clock; never trust Date.now() alone for countdowns. */
let offset = 0;
export const serverNow = () => Date.now() + offset;

export async function syncClock(): Promise<void> {
  const uid = auth.currentUser?.uid; if (!uid) return;
  const samples: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    try {
      await setDoc(doc(db, 'clock', uid), { t: serverTimestamp() });
      const s = await getDoc(doc(db, 'clock', uid));
      const t1 = Date.now();
      const t = (s.data()?.t as Timestamp | undefined)?.toMillis();
      if (t) samples.push(t - (t0 + t1) / 2);
    } catch { /* offline: keep previous offset */ }
  }
  if (samples.length) offset = samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
}

export function fmtCountdown(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return { h, m, s, text: [h, m, s].map(n => String(n).padStart(2, '0')).join(':') };
}
