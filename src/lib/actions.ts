// Every write the app makes. There is no server code on the free plan: each function here builds a batch that
// firestore.rules re-validates. If a rule rejects it, Firestore refuses the write, whatever this file says.
import {
  Bytes, Timestamp, collection, deleteDoc, deleteField, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { deleteUser } from 'firebase/auth';
import { auth, db, friendly } from './firebase';
import { serverNow } from './clock';
import { compressImage } from './media';
import type { Moderation } from './types';

const H = 3600_000;
const pairKey = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const monthKey = () => { const d = new Date(serverNow()); return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`; };
const otherOf = (ids: string[], me: string) => ids.find(x => x !== me)!;

// ------------------------------------------------------------------ account
const AGE_OK = (b: string) => {
  const [y, m, d] = b.split('-').map(Number); const t = new Date();
  const ty = t.getUTCFullYear() - 18, tm = t.getUTCMonth() + 1, td = t.getUTCDate();
  return y < ty || (y === ty && (m < tm || (m === tm && d <= td)));
};

export async function completeProfile(uid: string, f: { username: string; country: string; birthDate: string; bio: string; interests: string[] }) {
  if (!/^[A-Za-z0-9_]{3,20}$/.test(f.username)) throw new Error('Username must be 3–20 letters, numbers or underscores.');
  if (!AGE_OK(f.birthDate)) throw new Error('You must be 18 or older to use Kismet.');
  const lower = f.username.toLowerCase();
  const taken = await getDoc(doc(db, 'usernames', lower)).catch(() => null);
  if (taken?.exists()) throw new Error('That username is taken.');
  const b = writeBatch(db);
  b.set(doc(db, 'users', uid), { username: f.username, usernameLower: lower, bio: f.bio.trim().slice(0, 160), country: f.country, interests: f.interests.slice(0, 6), verified: false, hasPhoto: false, photoVersion: 0, createdAt: serverTimestamp(), lastSeenAt: serverTimestamp() });
  b.set(doc(db, 'usernames', lower), { uid });
  b.set(doc(db, 'userPrivate', uid), { birthDate: f.birthDate, createdAt: serverTimestamp() });
  b.set(doc(db, 'moderation', uid), { status: 'active' });
  b.set(doc(db, 'pool', uid), { country: f.country, beat: serverTimestamp(), busyUntil: serverTimestamp(), matchable: true });
  try { await b.commit(); }
  catch (e: any) {
    if (['ander', 'angrymario'].includes(lower)) throw new Error('That username is reserved.');
    throw new Error(friendly(e, 'Could not create your profile. That username may be taken or reserved.'));
  }
}

export async function setAvatar(uid: string, file: Blob) {
  const img = await compressImage(file, { maxDim: 384, maxBytes: 55_000 });
  const v = Date.now();
  const b = writeBatch(db);
  b.set(doc(db, 'avatars', uid), { bytes: Bytes.fromUint8Array(img.bytes), mime: img.mime, v });
  b.update(doc(db, 'users', uid), { hasPhoto: true, photoVersion: v, lastSeenAt: serverTimestamp() });
  await b.commit().catch(e => { throw new Error(friendly(e, 'Photo could not be saved.')); });
}

export async function updateProfile(uid: string, d: { bio: string; country: string; interests: string[] }) {
  const b = writeBatch(db);
  b.update(doc(db, 'users', uid), { bio: d.bio.slice(0, 160), country: d.country, interests: d.interests.slice(0, 6) });
  b.update(doc(db, 'pool', uid), { country: d.country, matchable: (await getDoc(doc(db, 'pool', uid))).data()?.matchable ?? true, beat: serverTimestamp() });
  await b.commit();
}

export const setMatchable = (uid: string, on: boolean, country: string) => updateDoc(doc(db, 'pool', uid), { matchable: on, country, beat: serverTimestamp() });
export const heartbeat = (uid: string, country: string) => updateDoc(doc(db, 'pool', uid), { beat: serverTimestamp(), country }).catch(() => undefined);

export async function deleteAccount(uid: string, usernameLower: string) {
  // Reports and the moderation record stay (safety); everything personal goes.
  await Promise.all([deleteDoc(doc(db, 'avatars', uid)), deleteDoc(doc(db, 'userPrivate', uid)), deleteDoc(doc(db, 'pool', uid))]);
  await deleteDoc(doc(db, 'users', uid));
  await deleteDoc(doc(db, 'usernames', usernameLower)).catch(() => undefined);
  try { await deleteUser(auth.currentUser!); }
  catch (e: any) {
    if (e?.code === 'auth/requires-recent-login') throw new Error('Your data is removed. For security, sign out and back in once, then press delete again to remove the login itself.');
    throw e;
  }
}

// ------------------------------------------------------------------ matching
/**
 * Pair me with someone free. Runs in the browser, so it is validated by rules: both people must be free, matchable,
 * recently active, in good standing, unblocked, not matched this month, and the clock is 24h ± 5 min server time.
 * Nobody can be paired with a third party, and nobody can be made busy without a real connection document.
 */
export async function tryMatch(me: string): Promise<'matched' | 'none' | 'skipped'> {
  const mine = await getDoc(doc(db, 'pool', me));
  const now = serverNow();
  if (!mine.exists() || !mine.data().matchable || mine.data().busyUntil.toMillis() > now) return 'skipped';
  const [free, blocks] = await Promise.all([
    getDocs(query(collection(db, 'pool'), where('busyUntil', '<=', Timestamp.fromMillis(now - 300)), limit(60))),
    getDocs(collection(db, 'blocks', me, 'blocked')),
  ]);
  const blocked = new Set(blocks.docs.map(d => d.id));
  const cands = free.docs.filter(d => d.id !== me && !blocked.has(d.id) && d.data().matchable === true && d.data().beat?.toMillis() > now - 70 * H);
  // crypto shuffle, then prefer someone from another country
  for (let i = cands.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [cands[i], cands[j]] = [cands[j], cands[i]]; }
  const myCountry = mine.data().country;
  cands.sort((a, b) => Number(a.data().country === myCountry) - Number(b.data().country === myCountry));
  for (const c of cands.slice(0, 8)) {
    const them = c.id; const cid = `${pairKey(me, them)}_${monthKey()}`;
    const expires = Timestamp.fromMillis(serverNow() + 24 * H);
    const vis = Timestamp.fromMillis(expires.toMillis() + 48 * H);
    const b = writeBatch(db);
    b.set(doc(db, 'connections', cid), { memberIds: [me, them], status: 'active', startedAt: serverTimestamp(), expiresAt: expires });
    b.update(doc(db, 'pool', me), { busyUntil: expires, connectionId: cid });
    b.update(doc(db, 'pool', them), { busyUntil: expires, connectionId: cid });
    b.set(doc(db, 'peers', me, 'with', them), { connectionId: cid, visibleUntil: vis });
    b.set(doc(db, 'peers', them, 'with', me), { connectionId: cid, visibleUntil: vis });
    b.set(doc(db, 'matchHistory', `${pairKey(me, them)}_${monthKey()}`), { connectionId: cid });
    try { await b.commit(); return 'matched'; } catch { /* someone else got them first, or they are restricted: try the next */ }
  }
  return 'none';
}

/** If my live connection was ended for me (block / moderation), free my slot so I can be matched again. */
export async function releaseSlot(me: string) {
  await updateDoc(doc(db, 'pool', me), { busyUntil: serverTimestamp(), beat: serverTimestamp() }).catch(() => undefined);
}

// ------------------------------------------------------------------ chat
const previewOf = (m: { type: string; text?: string }) => (m.type === 'text' ? m.text! : m.type === 'image' ? 'Photo' : 'Voice note');

async function send(cid: string, me: string, payload: Record<string, unknown>) {
  const mref = doc(db, 'connections', cid, 'members', me);
  const cur = (await getDoc(mref).catch(() => null))?.data();
  const next = (cur?.count ?? 0) + 1;
  const b = writeBatch(db);
  b.set(doc(db, 'connections', cid, 'messages', `${me}_${next}`), { senderId: me, createdAt: serverTimestamp(), ...payload });
  const now = serverTimestamp();
  if (!cur) b.set(mref, { count: 1, lastAt: now, winStart: now, winCount: 1 });
  else {
    const fresh = cur.winStart.toMillis() + 60_000 < serverNow();
    b.update(mref, { count: next, lastAt: now, winStart: fresh ? now : cur.winStart, winCount: fresh ? 1 : cur.winCount + 1 });
  }
  try { await b.commit(); }
  catch (e: any) { throw new Error(friendly(e, 'Not sent. You may be sending too fast, or this connection has ended.')); }
}
export const sendText = (cid: string, me: string, text: string) => send(cid, me, { type: 'text', text });
export async function sendImage(cid: string, me: string, file: Blob) {
  const img = await compressImage(file, { maxDim: 1280, maxBytes: 480_000 });
  await send(cid, me, { type: 'image', bytes: Bytes.fromUint8Array(img.bytes), mime: img.mime, width: img.width, height: img.height });
}
export async function sendVoice(cid: string, me: string, blob: Blob, durationMs: number, waveform: number[]) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length > 600_000) throw new Error('That voice note is too long for the free plan. Keep it under about a minute.');
  const mime = blob.type.split(';')[0] || 'audio/webm';
  await send(cid, me, { type: 'voice', bytes: Bytes.fromUint8Array(bytes), mime, durationMs: Math.round(durationMs), waveform: waveform.slice(0, 64) });
}
export const markRead = (cid: string, me: string) => setDoc(doc(db, 'connections', cid, 'reads', me), { lastReadAt: serverTimestamp() }).catch(() => undefined);
export { previewOf };

/** Anyone in a finished conversation may purge it after the 7-day retention window (reported ones are kept). */
export async function purgeExpired(cid: string, expiresAtMs: number) {
  if (serverNow() < expiresAtMs + 7 * 24 * H + 60_000) return;
  const snap = await getDocs(collection(db, 'connections', cid, 'messages')).catch(() => null);
  if (!snap) return;
  for (let i = 0; i < snap.docs.length; i += 400) {
    const b = writeBatch(db); snap.docs.slice(i, i + 400).forEach(d => b.delete(d.ref));
    await b.commit().catch(() => undefined);
  }
}

// ------------------------------------------------------------------ safety
export async function blockUser(me: string, target: string, cid?: string) {
  const b = writeBatch(db);
  b.set(doc(db, 'blocks', me, 'blocked', target), { at: serverTimestamp() });
  if (cid) b.update(doc(db, 'connections', cid), { status: 'blocked', closedReason: 'blocked' });
  b.delete(doc(db, 'peers', me, 'with', target)); b.delete(doc(db, 'peers', target, 'with', me));
  try { await b.commit(); } catch (e: any) { throw new Error(friendly(e, 'Could not block. Try again.')); }
  await releaseSlot(me);
}
export const unblockUser = (me: string, target: string) => deleteDoc(doc(db, 'blocks', me, 'blocked', target));

export async function submitReport(me: string, d: { targetUid: string; category: string; details: string; connectionId?: string; messageId?: string }) {
  const id = `${me}_${d.targetUid}_${d.messageId ?? 'user'}`;
  const b = writeBatch(db);
  b.set(doc(db, 'reports', id), { reporterId: me, reportedId: d.targetUid, category: d.category, reason: d.details.slice(0, 600), connectionId: d.connectionId ?? null, messageId: d.messageId ?? null, status: 'pending', createdAt: serverTimestamp(), source: 'user' });
  if (d.connectionId) b.set(doc(db, 'reportedConnections', d.connectionId), { by: me, at: serverTimestamp() });
  try { await b.commit(); } catch (e: any) { throw new Error(e?.code?.includes('permission') ? 'You have already reported this.' : friendly(e)); }
}

// ------------------------------------------------------------------ ratings
export async function submitRating(me: string, c: { id: string; memberIds: string[] }, score: number, feedback: string) {
  const rated = otherOf(c.memberIds, me); const rid = `${c.id}_${me}`;
  const existing = await getDoc(doc(db, 'scores', rated)).catch(() => null);
  const b = writeBatch(db);
  b.set(doc(db, 'ratings', rid), { connectionId: c.id, raterId: me, ratedId: rated, score, feedback: feedback.slice(0, 280), createdAt: serverTimestamp() });
  const key = 'b' + Math.floor((score - 1) / 10);
  if (!existing?.exists()) {
    const d: Record<string, unknown> = { n: 1, lastRatingId: rid }; for (let i = 0; i < 10; i++) d['b' + i] = 'b' + i === key ? 1 : 0;
    b.set(doc(db, 'scores', rated), d);
  } else b.update(doc(db, 'scores', rated), { [key]: (existing.data()[key] ?? 0) + 1, n: (existing.data().n ?? 0) + 1, lastRatingId: rid });
  try { await b.commit(); }
  catch (e: any) { throw new Error(e?.code?.includes('permission') ? 'This rating could not be saved. You may have already rated, or you both need to exchange at least 3 messages each.' : friendly(e)); }
}

// ------------------------------------------------------------------ admin (rules require the admin claim AND a matching audit entry)
type Batch = ReturnType<typeof writeBatch>;
async function audited(admin: { uid: string; username: string }, action: string, target: string, reason: string, metadata: Record<string, unknown>, build: (b: Batch, auditId: string) => void) {
  const aref = doc(collection(db, 'auditLogs'));
  const b = writeBatch(db);
  b.set(aref, { adminUid: admin.uid, adminUsername: admin.username, action, targetUid: target, reason: reason.slice(0, 600), metadata, createdAt: serverTimestamp() });
  build(b, aref.id);
  try { await b.commit(); } catch (e: any) { throw new Error(friendly(e, 'Refused by the security rules. You may lack the admin claim, or the target is an admin.')); }
}
type Admin = { uid: string; username: string };

export const adminSetVerified = (a: Admin, target: string, on: boolean) =>
  audited(a, on ? 'verify' : 'unverify', target, on ? 'Verified' : 'Verification removed', {}, (b, id) => b.update(doc(db, 'users', target), { verified: on, auditRef: id }));

export const adminWarn = (a: Admin, target: string, w: { category: string; severity: string; explanation: string }) =>
  audited(a, 'warn', target, w.explanation, { category: w.category, severity: w.severity }, (b, id) =>
    b.set(doc(collection(db, 'warnings')), { uid: target, category: w.category, severity: w.severity, explanation: w.explanation, issuedBy: a.username, issuedByUid: a.uid, createdAt: serverTimestamp(), acknowledgedAt: null, auditRef: id }));

async function liveConnectionOf(target: string): Promise<string | null> {
  const p = await getDoc(doc(db, 'pool', target)).catch(() => null);
  return (p?.data()?.connectionId as string | undefined) ?? null;
}
export async function adminKick(a: Admin, target: string, reason: string) {
  await audited(a, 'kick', target, reason, {}, (b, id) => b.update(doc(db, 'moderation', target), { kickedAt: serverTimestamp(), kickReason: reason, auditRef: id }));
}
export async function adminSuspend(a: Admin, target: string, reason: string, until: Date) {
  const cid = await liveConnectionOf(target);
  await audited(a, 'suspend', target, reason, { until: until.toISOString() }, (b, id) => {
    b.update(doc(db, 'moderation', target), { status: 'suspended', type: 'temporary', reason, actionAt: serverTimestamp(), until: Timestamp.fromDate(until), auditRef: id });
    if (cid) b.update(doc(db, 'connections', cid), { status: 'closed', closedReason: 'moderation', closedFor: target, auditRef: id });
  });
}
export async function adminBan(a: Admin, target: string, reason: string) {
  const cid = await liveConnectionOf(target);
  await audited(a, 'ban', target, reason, {}, (b, id) => {
    b.update(doc(db, 'moderation', target), { status: 'banned', type: 'permanent', reason, actionAt: serverTimestamp(), until: deleteField(), auditRef: id });
    if (cid) b.update(doc(db, 'connections', cid), { status: 'closed', closedReason: 'moderation', closedFor: target, auditRef: id });
  });
}
export const adminUnban = (a: Admin, target: string, reason: string) =>
  audited(a, 'unban', target, reason, {}, (b, id) =>
    b.update(doc(db, 'moderation', target), { status: 'active', type: deleteField(), reason: deleteField(), until: deleteField(), actionAt: deleteField(), auditRef: id }));

export const adminHandleReport = (a: Admin, report: { id: string; reportedId: string }, status: 'investigating' | 'resolved' | 'dismissed', note: string) =>
  audited(a, `report_${status}`, report.reportedId, note || status, { reportId: report.id }, (b, id) =>
    b.update(doc(db, 'reports', report.id), { status, resolutionNote: note, handledBy: a.username, handledAt: serverTimestamp(), auditRef: id }));

export type { Moderation };
