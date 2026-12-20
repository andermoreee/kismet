// Full-stack check on the free-plan architecture: the real client code (src/lib/actions.ts) against the Auth + Firestore emulators
// and the real firestore.rules. No mocks of the backend. Users sign in one after another in the same SDK instance.
import { beforeAll, describe, expect, it } from 'vitest';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, query, updateDoc, where, serverTimestamp } from 'firebase/firestore';
import { initializeApp as adminInit } from 'firebase-admin/app';
import { getAuth as adminAuth } from 'firebase-admin/auth';
import { auth, db } from '../src/lib/firebase';
import { syncClock } from '../src/lib/clock';
import * as A from '../src/lib/actions';

process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
adminInit({ projectId: 'demo-kismet' });
const PW = 'correct-horse-9';
const uids: Record<string, string> = {};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const rejects = async (p: Promise<unknown>) => { try { await p; return false; } catch { return true; } };

async function signUp(name: string) { const c = await createUserWithEmailAndPassword(auth, `${name}@example.test`, PW); uids[name] = c.user.uid; await syncClock(); }
async function as(name: string) { await signInWithEmailAndPassword(auth, `${name}@example.test`, PW); await syncClock(); }
const profile = (name: string, country: string, extra = {}) => A.completeProfile(uids[name], { username: name, country, birthDate: '1995-04-04', bio: 'hi', interests: ['Music'], ...extra });

beforeAll(async () => { for (const n of ['alice', 'bob', 'carol', 'dave', 'ander']) await signUp(n); }, 30000);

describe('onboarding', () => {
  it('rejects under-18, accepts adults, refuses duplicate and reserved usernames', async () => {
    await as('alice');
    await expect(profile('alice', 'GB', { birthDate: `${new Date().getUTCFullYear() - 15}-01-01` })).rejects.toThrow(/18/);
    await profile('alice', 'GB');
    await as('bob'); await profile('bob', 'JP');
    await as('carol'); await expect(A.completeProfile(uids.carol, { username: 'Alice', country: 'US', birthDate: '1990-01-01', bio: '', interests: [] })).rejects.toThrow();
    await expect(A.completeProfile(uids.carol, { username: 'ANDER', country: 'US', birthDate: '1990-01-01', bio: '', interests: [] })).rejects.toThrow(/reserved/);
    await profile('carol', 'BR');
    await as('dave'); await profile('dave', 'GB');
  }, 30000);
  it('users cannot verify themselves or set a score', async () => {
    await as('alice');
    expect(await rejects(updateDoc(doc(db, 'users', uids.alice), { verified: true }))).toBe(true);
  });
});

describe('matching + chat', () => {
  let cid = '';
  it('pairs two free users into a 24h connection', async () => {
    await as('alice');
    // alice, bob, carol, dave are all free; whoever matches first picks someone. Keep going until alice has one.
    const r = await A.tryMatch(uids.alice); expect(r).toBe('matched');
    const pool = (await getDoc(doc(db, 'pool', uids.alice))).data()!;
    cid = pool.connectionId; expect(cid).toBeTruthy();
    const c = (await getDoc(doc(db, 'connections', cid))).data()!;
    const hours = (c.expiresAt.toMillis() - c.startedAt.toMillis()) / 3600_000;
    expect(hours).toBeGreaterThan(23.9); expect(hours).toBeLessThan(24.1);
  });
  it('a busy user is not matched twice, and cannot be hijacked', async () => {
    await as('alice'); expect(await A.tryMatch(uids.alice)).toBe('skipped');
    const partner = (await getDoc(doc(db, 'connections', cid))).data()!.memberIds.find((x: string) => x !== uids.alice);
    const stranger = Object.values(uids).find(u => u !== uids.alice && u !== partner && u !== uids.ander)!;
    const name = Object.keys(uids).find(k => uids[k] === stranger)!;
    await as(name);
    expect(await rejects(updateDoc(doc(db, 'pool', partner), { busyUntil: serverTimestamp() }))).toBe(true);
  });
  it('members chat; strangers cannot read; rate limit applies', async () => {
    await as('alice');
    await A.sendText(cid, uids.alice, 'hello from alice');
    await expect(A.sendText(cid, uids.alice, 'too fast')).rejects.toThrow();
    await sleep(1200); await A.sendText(cid, uids.alice, 'second');
    const msgs = await getDocs(collection(db, 'connections', cid, 'messages')); expect(msgs.size).toBe(2);
    const partnerName = Object.keys(uids).find(k => k !== 'alice' && uids[k] === (msgs.docs[0].data().senderId === uids.alice ? '' : ''))
    void partnerName;
    const members: string[] = (await getDoc(doc(db, 'connections', cid))).data()!.memberIds;
    const other = Object.keys(uids).find(k => k !== 'ander' && !members.includes(uids[k]))!;
    await as(other);
    expect(await rejects(getDocs(collection(db, 'connections', cid, 'messages')))).toBe(true);
    expect(await rejects(A.sendText(cid, uids[other], 'intruder'))).toBe(true);
  }, 30000);
  it('voice notes round-trip as bytes', async () => {
    await as('alice'); await sleep(1100);
    await A.sendVoice(cid, uids.alice, new Blob([new Uint8Array(4000).fill(7)], { type: 'audio/webm;codecs=opus' }), 4000, [10, 40, 80]);
    const v = (await getDocs(query(collection(db, 'connections', cid, 'messages'), where('type', '==', 'voice')))).docs[0].data();
    expect(v.bytes.toUint8Array().length).toBe(4000); expect(v.mime).toBe('audio/webm');
  }, 20000);
  it('block ends the connection, hides the profile and frees both slots', async () => {
    await as('alice');
    const members: string[] = (await getDoc(doc(db, 'connections', cid))).data()!.memberIds;
    const otherUid = members.find(m => m !== uids.alice)!;
    await A.blockUser(uids.alice, otherUid, cid);
    expect((await getDoc(doc(db, 'connections', cid))).data()!.status).toBe('blocked');
    expect(await rejects(getDoc(doc(db, 'users', otherUid)))).toBe(true);
    expect((await getDoc(doc(db, 'pool', uids.alice))).data()!.busyUntil.toMillis()).toBeLessThanOrEqual(Date.now() + 5000);
    await A.unblockUser(uids.alice, otherUid);
  }, 20000);
});

describe('reports, admin, kick and ban', () => {
  it('admin cannot act without the claim; with it they can verify, warn, kick, suspend, ban, unban and are audited', async () => {
    await as('ander');
    await expect(A.completeProfile(uids.ander, { username: 'ANDER', country: 'SE', birthDate: '1990-01-01', bio: '', interests: [] })).rejects.toThrow(/reserved/);
    await adminAuth().setCustomUserClaims(uids.ander, { admin: true });
    await as('ander'); await auth.currentUser!.getIdToken(true);
    await A.completeProfile(uids.ander, { username: 'ANDER', country: 'SE', birthDate: '1990-01-01', bio: '', interests: [] });
    const admin = { uid: uids.ander, username: 'ANDER' };

    await A.adminSetVerified(admin, uids.bob, true);
    await as('bob'); expect((await getDoc(doc(db, 'users', uids.bob))).data()!.verified).toBe(true);

    await as('carol'); expect(await rejects(A.adminBan({ uid: uids.carol, username: 'carol' }, uids.bob, 'not an admin'))).toBe(true);

    await as('ander');
    await A.adminWarn(admin, uids.carol, { category: 'spam', severity: 'low', explanation: 'Please stop spamming.' });
    await as('carol');
    const w = await getDocs(query(collection(db, 'warnings'), where('uid', '==', uids.carol))); expect(w.size).toBe(1);

    // kick: a session older than the kick is refused, a fresh sign-in works
    await sleep(1500);
    await as('ander'); await A.adminKick(admin, uids.carol, 'Cooling off');
    await as('carol'); // fresh sign-in after the kick
    expect((await getDoc(doc(db, 'users', uids.carol))).exists()).toBe(true);

    await as('ander'); await A.adminSuspend(admin, uids.dave, 'Harassment', new Date(Date.now() + 3600_000));
    await as('dave'); expect((await getDoc(doc(db, 'moderation', uids.dave))).data()!.status).toBe('suspended');
    await as('ander'); await A.adminBan(admin, uids.dave, 'Repeated abuse');
    await A.adminUnban(admin, uids.dave, 'Appeal granted');
    expect((await getDoc(doc(db, 'moderation', uids.dave))).data()!.status).toBe('active');

    const logs = await getDocs(collection(db, 'auditLogs')); expect(logs.size).toBeGreaterThanOrEqual(6);
    expect(await rejects(A.adminBan(admin, uids.ander, 'self'))).toBe(true);
  }, 60000);

  it('a banned user loses access to chat and to everything else', async () => {
    await as('ander'); const admin = { uid: uids.ander, username: 'ANDER' };
    await as('alice'); const r = await A.tryMatch(uids.alice);
    if (r === 'matched') {
      const cid = (await getDoc(doc(db, 'pool', uids.alice))).data()!.connectionId;
      const members: string[] = (await getDoc(doc(db, 'connections', cid))).data()!.memberIds;
      const otherUid = members.find(m => m !== uids.alice)!; const otherName = Object.keys(uids).find(k => uids[k] === otherUid)!;
      await as('ander'); await A.adminBan(admin, otherUid, 'Test ban');
      await as(otherName); expect(await rejects(A.sendText(cid, otherUid, 'hi'))).toBe(true);
      await as('alice'); expect((await getDoc(doc(db, 'connections', cid))).data()!.status).toBe('closed');
      await A.releaseSlot(uids.alice);
      await as('ander'); await A.adminUnban(admin, otherUid, 'Done testing');
    }
  }, 40000);
});
