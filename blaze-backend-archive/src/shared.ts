import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { HttpsError, type CallableRequest, type CallableOptions } from 'firebase-functions/v2/https';

if (!getApps().length) {
  const project = process.env.GCLOUD_PROJECT ?? 'demo-kismet';
  initializeApp({ storageBucket: process.env.STORAGE_BUCKET ?? `${project}.appspot.com` });
}
export const db: Firestore = getFirestore();
export const auth = getAuth();
export const bucket = () => getStorage().bucket();
export { FieldValue, Timestamp, HttpsError };

export const IS_EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';

// App Check is enforced only when the deployment opts in (needs a reCAPTCHA key on the client).
export const callableOpts: CallableOptions = {
  region: 'us-central1',
  enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true',
  maxInstances: 20,
};

export const CONNECTION_MS = 24 * 60 * 60 * 1000;
export const RATING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const PROFILE_VISIBLE_AFTER_MS = 48 * 60 * 60 * 1000;
export const REMATCH_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;
export const MIN_AGE = 18;

export const RESERVED_ADMIN_USERNAMES = (process.env.ADMIN_USERNAMES ?? 'ander,angrymario')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

export type ModStatus = 'active' | 'suspended' | 'banned';
export interface ModerationDoc {
  status: ModStatus;
  type?: 'temporary' | 'permanent';
  reason?: string;
  actionAt?: Timestamp;
  until?: Timestamp | null;
  kickedAt?: Timestamp | null;
  kickReason?: string | null;
  appealContact?: string;
}

export function uidOf(req: CallableRequest): string {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in required.');
  return req.auth.uid;
}

/** Is this moderation record currently blocking access? */
export function isRestricted(m: ModerationDoc | undefined, now = Date.now()): boolean {
  if (!m) return false;
  if (m.status === 'banned') return true;
  if (m.status === 'suspended') return !m.until || m.until.toMillis() > now;
  return false;
}

/** Authenticated + in good standing. Server-side source of truth (reads moderation doc). */
export async function requireActiveUser(req: CallableRequest): Promise<string> {
  const uid = uidOf(req);
  const snap = await db.doc(`moderation/${uid}`).get();
  if (isRestricted(snap.data() as ModerationDoc | undefined)) {
    throw new HttpsError('permission-denied', 'Your account is restricted.');
  }
  return uid;
}

/** Admin check against the live Auth record, not just the (up to 1h stale) token claim. */
export async function requireAdmin(req: CallableRequest): Promise<{ uid: string; username: string }> {
  const uid = uidOf(req);
  if (req.auth?.token.admin !== true) throw new HttpsError('permission-denied', 'Administrators only.');
  const rec = await auth.getUser(uid);
  if (rec.customClaims?.admin !== true) throw new HttpsError('permission-denied', 'Administrators only.');
  const u = await db.doc(`users/${uid}`).get();
  return { uid, username: (u.data()?.username as string) ?? uid };
}

export async function audit(entry: {
  adminUid: string; adminUsername: string; action: string; targetUid?: string | null;
  reason?: string; metadata?: Record<string, unknown>;
}) {
  await db.collection('auditLogs').add({ ...entry, targetUid: entry.targetUid ?? null, reason: entry.reason ?? '', metadata: entry.metadata ?? {}, createdAt: FieldValue.serverTimestamp() });
}

export function str(v: unknown, max: number, field: string, { min = 0, trim = true } = {}): string {
  if (typeof v !== 'string') throw new HttpsError('invalid-argument', `${field} must be text.`);
  const s = trim ? v.trim() : v;
  if (s.length < min || s.length > max) throw new HttpsError('invalid-argument', `${field} must be ${min}–${max} characters.`);
  return s;
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);
