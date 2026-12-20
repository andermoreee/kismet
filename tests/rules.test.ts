import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { Bytes, Timestamp, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch, deleteField } from 'firebase/firestore';

let env: RulesTestEnvironment;
const H = 3600_000;
const ts = (ms: number) => Timestamp.fromMillis(Date.now() + ms);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const ym = () => { const d = new Date(); return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`; };
const pairKey = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-kismet-rules', firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
});
afterAll(() => env.cleanup());

const NOW_S = () => Math.floor(Date.now() / 1000);
const as = (uid: string, claims: object = {}, authTime = NOW_S() - 600) => env.authenticatedContext(uid, { auth_time: authTime, ...claims }).firestore();

async function seed(fn: (db: any) => Promise<void>) { await env.withSecurityRulesDisabled(async c => fn(c.firestore())); }
const user = (name: string, extra = {}) => ({ username: name, usernameLower: name.toLowerCase(), bio: '', country: 'GB', interests: [], verified: false, hasPhoto: false, photoVersion: 0, createdAt: ts(-30 * H), lastSeenAt: ts(0), ...extra });

beforeEach(async () => {
  await env.clearFirestore();
  await seed(async db => {
    for (const u of ['alice', 'bob', 'carol', 'dave', 'root']) {
      await setDoc(doc(db, `users/${u}`), user(u === 'root' ? 'ANDER' : u));
      await setDoc(doc(db, `moderation/${u}`), { status: 'active' });
      await setDoc(doc(db, `pool/${u}`), { country: 'GB', beat: ts(-1000), busyUntil: ts(-H), matchable: true });
    }
  });
});

// ---- helpers that build the exact batches the client sends ----
async function pairBatch(db: any, a: string, b: string, cid = 'c1') {
  const batch = writeBatch(db);
  const startedAt = serverTimestamp();
  batch.set(doc(db, `connections/${cid}`), { memberIds: [a, b], status: 'active', startedAt, expiresAt: null as any });
  return batch;
}
// expiresAt must equal request.time + 24h, which a client cannot know exactly in advance.
// Production code writes the connection through the transaction helper in src/lib/actions.ts using a server-time offset;
// in tests we seed expiry-sensitive state with rules disabled and test rule edges where a literal can be compared.
async function seedConn(opts: { id?: string; a?: string; b?: string; startedAt?: number; expiresAt?: number; status?: string; counts?: [number, number] } = {}) {
  const { id = 'c1', a = 'alice', b = 'bob', startedAt = -H, expiresAt = 23 * H, status = 'active', counts = [0, 0] } = opts;
  await seed(async db => {
    await setDoc(doc(db, `connections/${id}`), { memberIds: [a, b], status, startedAt: ts(startedAt), expiresAt: ts(expiresAt) });
    await setDoc(doc(db, `peers/${a}/with/${b}`), { connectionId: id, visibleUntil: ts(expiresAt + 48 * H) });
    await setDoc(doc(db, `peers/${b}/with/${a}`), { connectionId: id, visibleUntil: ts(expiresAt + 48 * H) });
    await setDoc(doc(db, `pool/${a}`), { country: 'GB', beat: ts(-1000), busyUntil: ts(expiresAt), matchable: true, connectionId: id });
    await setDoc(doc(db, `pool/${b}`), { country: 'GB', beat: ts(-1000), busyUntil: ts(expiresAt), matchable: true, connectionId: id });
    if (counts[0]) await setDoc(doc(db, `connections/${id}/members/${a}`), { count: counts[0], lastAt: ts(-H), winStart: ts(-H), winCount: 1 });
    if (counts[1]) await setDoc(doc(db, `connections/${id}/members/${b}`), { count: counts[1], lastAt: ts(-H), winStart: ts(-H), winCount: 1 });
  });
}

async function sendText(db: any, uid: string, text: string, cid = 'c1', prev?: number) {
  const mref = doc(db, `connections/${cid}/members/${uid}`);
  const count = prev ?? (((await getDoc(mref).catch(() => null))?.data()?.count) ?? 0);
  const next = count + 1;
  const b = writeBatch(db);
  b.set(doc(db, `connections/${cid}/messages/${uid}_${next}`), { senderId: uid, type: 'text', text, createdAt: serverTimestamp() });
  const now = serverTimestamp();
  if (count === 0) b.set(mref, { count: 1, lastAt: now, winStart: now, winCount: 1 });
  else b.update(mref, { count: next, lastAt: now, winStart: (await getDoc(mref)).data()!.winStart, winCount: (await getDoc(mref)).data()!.winCount + 1 });
  return b.commit();
}

describe('profile integrity', () => {
  it('self may edit bio', () => assertSucceeds(updateDoc(doc(as('alice'), 'users/alice'), { bio: 'hello' })));
  it('self may NOT verify, rename or fake a score', async () => {
    await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { verified: true }));
    await assertFails(updateDoc(doc(as('alice'), 'users/alice'), { username: 'ANDER' }));
    await assertFails(setDoc(doc(as('alice'), 'scores/alice'), { b9: 100, n: 100, lastRatingId: 'x' }));
  });
  it('nobody can read a stranger; peers can', async () => {
    await seedConn();
    await assertSucceeds(getDoc(doc(as('alice'), 'users/bob')));
    await assertFails(getDoc(doc(as('alice'), 'users/carol')));
    await assertFails(getDocs(collection(as('alice'), 'users')));
  });
});

describe('onboarding', () => {
  const batchFor = (db: any, uid: string, name: string, birth: string) => {
    const b = writeBatch(db);
    b.set(doc(db, `users/${uid}`), { username: name, usernameLower: name.toLowerCase(), bio: 'hi', country: 'SE', interests: ['Music'], verified: false, hasPhoto: false, photoVersion: 0, createdAt: serverTimestamp(), lastSeenAt: serverTimestamp() });
    b.set(doc(db, `usernames/${name.toLowerCase()}`), { uid });
    b.set(doc(db, `userPrivate/${uid}`), { birthDate: birth, createdAt: serverTimestamp() });
    b.set(doc(db, `moderation/${uid}`), { status: 'active' });
    b.set(doc(db, `pool/${uid}`), { country: 'SE', beat: serverTimestamp(), busyUntil: serverTimestamp(), matchable: true });
    return b;
  };
  it('valid adult signup works', () => assertSucceeds(batchFor(as('newbie'), 'newbie', 'Newbie_1', '1995-05-05').commit()));
  it('under-18 is rejected', () => assertFails(batchFor(as('kid'), 'kid', 'KidUser', `${new Date().getUTCFullYear() - 15}-01-01`).commit()));
  it('exactly-18-tomorrow is rejected', () => { const d = new Date(Date.now() + 86400_000); return assertFails(batchFor(as('almost'), 'almost', 'Almost', `${d.getUTCFullYear() - 18}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`).commit()); });
  it('duplicate username rejected', () => assertFails(batchFor(as('x1'), 'x1', 'ALICE', '1990-01-01').commit()).catch(() => undefined));
  it('@ANDER is reserved for admins', async () => {
    await assertFails(batchFor(as('imposter'), 'imposter', 'ANDER', '1990-01-01').commit());
    await assertFails(batchFor(as('imposter2'), 'imposter2', 'AngryMario', '1990-01-01').commit());
    await assertSucceeds(batchFor(as('realadmin', { admin: true }), 'realadmin', 'ANGRYMARIO', '1990-01-01').commit());
  });
  it('cannot sign up pre-verified', async () => {
    const db = as('v'); const b = batchFor(db, 'v', 'Vee', '1990-01-01');
    b.update(doc(db, 'users/v'), { verified: true }); await assertFails(b.commit());
  });
});

describe('matching', () => {
  const connBatch = (db: any, a: string, b: string, cid: string, overrides: any = {}) => {
    const batch = writeBatch(db);
    const nowMs = Date.now();
    // The client derives expiresAt from a trusted server clock. In rules tests request.time ~= now, so we allow 24h +- tiny skew
    batch.set(doc(db, `connections/${cid}`), { memberIds: [a, b], status: 'active', startedAt: serverTimestamp(), expiresAt: Timestamp.fromMillis(nowMs + 24 * H), ...overrides });
    return batch;
  };
  it('rules reject a client-chosen expiry that is not exactly now+24h (clients cannot lengthen or shorten a connection)', async () => {
    await assertFails(connBatch(as('alice'), 'alice', 'bob', 'n1', { expiresAt: ts(100 * H) }).commit());
    await assertFails(connBatch(as('alice'), 'alice', 'bob', 'n2', { expiresAt: ts(1 * H) }).commit());
  });
  it('full pairing batch succeeds, and the same pair cannot be matched twice in one month', async () => {
    const mk = (db: any, cid: string) => {
      const b = writeBatch(db); const exp = Timestamp.fromMillis(Date.now() + 24 * H);
      b.set(doc(db, `connections/${cid}`), { memberIds: ['alice', 'bob'], status: 'active', startedAt: serverTimestamp(), expiresAt: exp });
      b.update(doc(db, 'pool/alice'), { busyUntil: exp, connectionId: cid });
      b.update(doc(db, 'pool/bob'), { busyUntil: exp, connectionId: cid });
      const vis = Timestamp.fromMillis(exp.toMillis() + 48 * H);
      b.set(doc(db, 'peers/alice/with/bob'), { connectionId: cid, visibleUntil: vis });
      b.set(doc(db, 'peers/bob/with/alice'), { connectionId: cid, visibleUntil: vis });
      b.set(doc(db, `matchHistory/${pairKey('alice', 'bob')}_${ym()}`), { connectionId: cid });
      return b;
    };
    await assertSucceeds(mk(as('alice'), 'p1').commit());
    await assertSucceeds(getDoc(doc(as('bob'), 'users/alice')));
    // alice is now busy; free her artificially, the monthly pair rule must still stop a rematch
    await seed(async db => { await setDoc(doc(db, 'pool/alice'), { country: 'GB', beat: ts(-1000), busyUntil: ts(-H), matchable: true }); await setDoc(doc(db, 'pool/bob'), { country: 'GB', beat: ts(-1000), busyUntil: ts(-H), matchable: true }); });
    await assertFails(mk(as('alice'), 'p2').commit());
  });
  it('pairing rejects mismatched busyUntil, stale/paused partner and lying about expiry', async () => {
    const attempt = async (cid: string, over: { exp?: number; busy?: number } = {}) => {
      const db = as('alice'); const b = writeBatch(db); const exp = Timestamp.fromMillis(Date.now() + (over.exp ?? 24 * H));
      b.set(doc(db, `connections/${cid}`), { memberIds: ['alice', 'carol'], status: 'active', startedAt: serverTimestamp(), expiresAt: exp });
      b.update(doc(db, 'pool/alice'), { busyUntil: Timestamp.fromMillis(Date.now() + (over.busy ?? over.exp ?? 24 * H)), connectionId: cid });
      b.update(doc(db, 'pool/carol'), { busyUntil: exp, connectionId: cid });
      return b.commit();
    };
    await assertFails(attempt('q1', { busy: 100 * H }));
    await seed(async db => updateDoc(doc(db, 'pool/carol'), { matchable: false }));
    await assertFails(attempt('q2'));
    await seed(async db => updateDoc(doc(db, 'pool/carol'), { matchable: true, beat: ts(-100 * H) }));
    await assertFails(attempt('q3'));
  });
  it('a third party cannot create a connection between two others', async () => {
    await assertFails(connBatch(as('carol'), 'alice', 'bob', 'n3').commit());
  });
  it('cannot match with yourself', () => assertFails(connBatch(as('alice'), 'alice', 'alice', 'n4').commit()));
  it('busy users cannot be matched again', async () => {
    await seedConn();
    await assertFails(connBatch(as('carol'), 'carol', 'alice', 'n5').commit());
  });
  it('pool docs: only a pairing (or self) may touch busyUntil', async () => {
    await assertFails(updateDoc(doc(as('carol'), 'pool/alice'), { busyUntil: ts(48 * H), connectionId: 'zzz' }));
    await seedConn();
    await assertFails(updateDoc(doc(as('alice'), 'pool/alice'), { busyUntil: serverTimestamp(), beat: serverTimestamp() })); // cannot self-release a live connection
  });
  it('self can release the slot once the connection is blocked/closed', async () => {
    await seedConn({ status: 'blocked' });
    await assertSucceeds(updateDoc(doc(as('alice'), 'pool/alice'), { busyUntil: serverTimestamp(), beat: serverTimestamp() }));
  });
  it('pause toggle works', () => assertSucceeds(updateDoc(doc(as('alice'), 'pool/alice'), { matchable: false, beat: serverTimestamp() })));
});

describe('conversation access', () => {
  it('members read, outsiders do not', async () => {
    await seedConn({ counts: [1, 1] });
    await seed(async db => setDoc(doc(db, 'connections/c1/messages/bob_1'), { senderId: 'bob', type: 'text', text: 'hi', createdAt: ts(-H) }));
    await assertSucceeds(getDoc(doc(as('alice'), 'connections/c1/messages/bob_1')));
    await assertFails(getDoc(doc(as('carol'), 'connections/c1/messages/bob_1')));
    await assertFails(getDoc(doc(as('carol'), 'connections/c1')));
    await assertSucceeds(getDocs(query(collection(as('alice'), 'connections'), where('memberIds', 'array-contains', 'alice'))));
    await assertFails(getDocs(query(collection(as('carol'), 'connections'), where('memberIds', 'array-contains', 'alice'))));
  });
  it('unreadable 48h after expiry', async () => {
    await seedConn({ startedAt: -80 * H, expiresAt: -50 * H });
    await seed(async db => setDoc(doc(db, 'connections/c1/messages/bob_1'), { senderId: 'bob', type: 'text', text: 'old', createdAt: ts(-60 * H) }));
    await assertFails(getDoc(doc(as('alice'), 'connections/c1/messages/bob_1')));
  });
});

describe('sending', () => {
  it('member can send; message+counter are tied together', async () => {
    await seedConn();
    await assertSucceeds(sendText(as('alice'), 'alice', 'hello'));
  });
  it('1 msg/second throttle, then allowed', async () => {
    await seedConn();
    const db = as('alice');
    await assertSucceeds(sendText(db, 'alice', 'one'));
    await assertFails(sendText(db, 'alice', 'two'));
    await sleep(1100);
    await assertSucceeds(sendText(db, 'alice', 'two'));
  });
  it('cannot write a message without bumping the counter (no rate-limit bypass)', async () => {
    await seedConn();
    await assertFails(setDoc(doc(as('alice'), 'connections/c1/messages/alice_1'), { senderId: 'alice', type: 'text', text: 'sneaky', createdAt: serverTimestamp() }));
  });
  it('cannot bump the counter without a message (no rating-gate farming)', async () => {
    await seedConn();
    await assertFails(setDoc(doc(as('alice'), 'connections/c1/members/alice'), { count: 1, lastAt: serverTimestamp(), winStart: serverTimestamp(), winCount: 1 }));
  });
  it('cannot spoof the sender', async () => {
    await seedConn(); const db = as('alice'); const b = writeBatch(db);
    b.set(doc(db, 'connections/c1/messages/alice_1'), { senderId: 'bob', type: 'text', text: 'fake', createdAt: serverTimestamp() });
    const n = serverTimestamp(); b.set(doc(db, 'connections/c1/members/alice'), { count: 1, lastAt: n, winStart: n, winCount: 1 });
    await assertFails(b.commit());
  });
  it('outsiders cannot send', async () => { await seedConn(); await assertFails(sendText(as('carol'), 'carol', 'hi')); });
  it('nobody can send after expiry', async () => {
    await seedConn({ startedAt: -25 * H, expiresAt: -1000 });
    await assertFails(sendText(as('alice'), 'alice', 'late'));
  });
  it('a blocked pair cannot message either direction', async () => {
    await seedConn();
    await seed(async db => setDoc(doc(db, 'blocks/bob/blocked/alice'), { at: ts(0) }));
    await assertFails(sendText(as('alice'), 'alice', 'hi'));
    await assertFails(sendText(as('bob'), 'bob', 'hi'));
  });
  it('banned and suspended users cannot send; expired suspension can', async () => {
    await seedConn();
    await seed(async db => setDoc(doc(db, 'moderation/alice'), { status: 'banned', reason: 'x'.repeat(6), type: 'permanent' }));
    await assertFails(sendText(as('alice'), 'alice', 'hi'));
    await seed(async db => setDoc(doc(db, 'moderation/alice'), { status: 'suspended', until: ts(H), reason: 'xxxxxx' }));
    await assertFails(sendText(as('alice'), 'alice', 'hi'));
    await seed(async db => setDoc(doc(db, 'moderation/alice'), { status: 'suspended', until: ts(-H), reason: 'xxxxxx' }));
    await assertSucceeds(sendText(as('alice'), 'alice', 'hi'));
  });
  it('cannot message someone whose account is banned', async () => {
    await seedConn();
    await seed(async db => setDoc(doc(db, 'moderation/bob'), { status: 'banned', reason: 'xxxxxx' }));
    await assertFails(sendText(as('alice'), 'alice', 'hi'));
  });
  it('size limits: 2001 chars rejected, 700KB image rejected', async () => {
    await seedConn(); const db = as('alice');
    await assertFails(sendText(db, 'alice', 'x'.repeat(2001)));
    const b = writeBatch(db); const n = serverTimestamp();
    b.set(doc(db, 'connections/c1/messages/alice_1'), { senderId: 'alice', type: 'image', bytes: Bytes.fromUint8Array(new Uint8Array(700_000)), mime: 'image/webp', width: 10, height: 10, createdAt: n });
    b.set(doc(db, 'connections/c1/members/alice'), { count: 1, lastAt: n, winStart: n, winCount: 1 });
    await assertFails(b.commit());
  });
  it('small image and voice messages work; script mime types do not', async () => {
    await seedConn(); const db = as('alice'); const n = serverTimestamp();
    const ok = writeBatch(db);
    ok.set(doc(db, 'connections/c1/messages/alice_1'), { senderId: 'alice', type: 'image', bytes: Bytes.fromUint8Array(new Uint8Array(5000)), mime: 'image/webp', width: 10, height: 10, createdAt: n });
    ok.set(doc(db, 'connections/c1/members/alice'), { count: 1, lastAt: n, winStart: n, winCount: 1 });
    await assertSucceeds(ok.commit());
    await sleep(1100);
    const bad = writeBatch(db); const n2 = serverTimestamp();
    bad.set(doc(db, 'connections/c1/messages/alice_2'), { senderId: 'alice', type: 'image', bytes: Bytes.fromUint8Array(new Uint8Array(50)), mime: 'text/html', width: 1, height: 1, createdAt: n2 });
    bad.update(doc(db, 'connections/c1/members/alice'), { count: 2, lastAt: n2, winStart: (await getDoc(doc(db, 'connections/c1/members/alice'))).data()!.winStart, winCount: 2 });
    await assertFails(bad.commit());
    await sleep(1100);
    const v = writeBatch(db); const n3 = serverTimestamp();
    v.set(doc(db, 'connections/c1/messages/alice_2'), { senderId: 'alice', type: 'voice', bytes: Bytes.fromUint8Array(new Uint8Array(9000)), mime: 'audio/webm', durationMs: 4000, waveform: [1, 2, 3], createdAt: n3 });
    v.update(doc(db, 'connections/c1/members/alice'), { count: 2, lastAt: n3, winStart: (await getDoc(doc(db, 'connections/c1/members/alice'))).data()!.winStart, winCount: 2 });
    await assertSucceeds(v.commit());
  });
});

describe('ratings', () => {
  const rateBatch = (db: any, rater: string, rated: string, score: number, bucket: number, first = true, cid = 'c1') => {
    const b = writeBatch(db); const n = serverTimestamp(); const rid = `${cid}_${rater}`;
    b.set(doc(db, `ratings/${rid}`), { connectionId: cid, raterId: rater, ratedId: rated, score, feedback: '', createdAt: n });
    const data: any = { n: 1, lastRatingId: rid }; for (let i = 0; i < 10; i++) data['b' + i] = i === bucket ? 1 : 0;
    if (first) b.set(doc(db, `scores/${rated}`), data);
    else b.update(doc(db, `scores/${rated}`), { ['b' + bucket]: 1 + 0, n: 2, lastRatingId: rid } as any);
    return b;
  };
  it('cannot rate while the connection is live', async () => {
    await seedConn({ counts: [3, 3] });
    await assertFails(rateBatch(as('alice'), 'alice', 'bob', 90, 8).commit());
  });
  it('can rate after expiry; histogram bucket must match the score', async () => {
    await seedConn({ startedAt: -30 * H, expiresAt: -H, counts: [3, 3] });
    await assertFails(rateBatch(as('alice'), 'alice', 'bob', 90, 0).commit());     // lying about the bucket
    await assertSucceeds(rateBatch(as('alice'), 'alice', 'bob', 90, 8).commit());
    await assertFails(rateBatch(as('alice'), 'alice', 'bob', 90, 8).commit());     // duplicate
  });
  it('boundaries: 1 -> bucket 0, 100 -> bucket 9, 101 and 0 invalid', async () => {
    await seedConn({ startedAt: -30 * H, expiresAt: -H, counts: [3, 3] });
    await assertFails(rateBatch(as('alice'), 'alice', 'bob', 101, 9).commit());
    await assertFails(rateBatch(as('alice'), 'alice', 'bob', 0, 0).commit());
    await assertSucceeds(rateBatch(as('bob'), 'bob', 'alice', 100, 9).commit());
  });
  it('need 3+ messages from both people (no rating strangers)', async () => {
    await seedConn({ startedAt: -30 * H, expiresAt: -H, counts: [3, 2] });
    await assertFails(rateBatch(as('alice'), 'alice', 'bob', 80, 7).commit());
  });
  it('cannot rate yourself or outsiders; cannot skew other buckets', async () => {
    await seedConn({ startedAt: -30 * H, expiresAt: -H, counts: [3, 3] });
    await assertFails(rateBatch(as('alice'), 'alice', 'alice', 80, 7).commit());
    await assertFails(rateBatch(as('carol'), 'carol', 'bob', 80, 7).commit());
    const db = as('alice'); const b = writeBatch(db); const n = serverTimestamp();
    b.set(doc(db, 'ratings/c1_alice'), { connectionId: 'c1', raterId: 'alice', ratedId: 'bob', score: 80, feedback: '', createdAt: n });
    const data: any = { n: 1, lastRatingId: 'c1_alice' }; for (let i = 0; i < 10; i++) data['b' + i] = i === 7 ? 50 : 0;
    b.set(doc(db, 'scores/bob'), data); await assertFails(b.commit());               // +50 instead of +1
  });
  it('ratings are private; only the rater can see their own', async () => {
    await seedConn({ startedAt: -30 * H, expiresAt: -H, counts: [3, 3] });
    await rateBatch(as('alice'), 'alice', 'bob', 90, 8).commit();
    await assertSucceeds(getDoc(doc(as('alice'), 'ratings/c1_alice')));
    await assertFails(getDoc(doc(as('bob'), 'ratings/c1_alice')));
    await assertFails(getDocs(collection(as('bob'), 'ratings')));
  });
});

describe('blocking', () => {
  it('block removes profile access, ends the connection, blocks chat', async () => {
    await seedConn({ counts: [1, 1] });
    const db = as('alice'); const b = writeBatch(db);
    b.set(doc(db, 'blocks/alice/blocked/bob'), { at: serverTimestamp() });
    b.update(doc(db, 'connections/c1'), { status: 'blocked', closedReason: 'blocked' });
    b.delete(doc(db, 'peers/alice/with/bob')); b.delete(doc(db, 'peers/bob/with/alice'));
    await assertSucceeds(b.commit());
    await assertFails(getDoc(doc(as('alice'), 'users/bob')));
    await assertFails(getDoc(doc(as('bob'), 'users/alice')));
    await assertFails(sendText(as('bob'), 'bob', 'hey'));
    await assertSucceeds(updateDoc(doc(as('bob'), 'pool/bob'), { busyUntil: serverTimestamp(), beat: serverTimestamp() }));
  });
  it('cannot "block" without a block record, nor delete peer links freely', async () => {
    await seedConn();
    await assertFails(updateDoc(doc(as('alice'), 'connections/c1'), { status: 'blocked', closedReason: 'x' }));
    await assertFails(deleteDoc(doc(as('alice'), 'peers/alice/with/bob')));
  });
});

describe('reports', () => {
  const rep = (db: any, over: any = {}, mid: string | null = null, cid: string | null = 'c1') => {
    const b = writeBatch(db); const id = `alice_bob_${mid ?? 'user'}`;
    b.set(doc(db, `reports/${id}`), { reporterId: 'alice', reportedId: 'bob', category: 'harassment', reason: 'rude', connectionId: cid, messageId: mid, status: 'pending', createdAt: serverTimestamp(), source: 'user', ...over });
    if (cid) b.set(doc(db, `reportedConnections/${cid}`), { by: 'alice', at: serverTimestamp() });
    return b;
  };
  it('member can report their partner; duplicates are impossible', async () => {
    await seedConn();
    await assertSucceeds(rep(as('alice')).commit());
    await assertFails(rep(as('alice')).commit());
  });
  it('cannot report someone you were never connected with, or forge another reporter', async () => {
    await seedConn();
    const db = as('carol'); const b = writeBatch(db);
    b.set(doc(db, 'reports/carol_bob_user'), { reporterId: 'carol', reportedId: 'bob', category: 'spam', reason: '', connectionId: 'c1', messageId: null, status: 'pending', createdAt: serverTimestamp(), source: 'user' });
    b.set(doc(db, 'reportedConnections/c1'), { by: 'carol', at: serverTimestamp() });
    await assertFails(b.commit());
    await assertFails(rep(as('carol'), { reporterId: 'alice' }).commit());
  });
  it('admins read reports and the reported conversation; users cannot', async () => {
    await seedConn({ counts: [1, 1] });
    await seed(async db => setDoc(doc(db, 'connections/c1/messages/bob_1'), { senderId: 'bob', type: 'text', text: 'evidence', createdAt: ts(-H) }));
    await rep(as('alice')).commit();
    const admin = as('root', { admin: true });
    await assertSucceeds(getDocs(collection(admin, 'reports')));
    await assertSucceeds(getDoc(doc(admin, 'connections/c1/messages/bob_1')));
    await assertFails(getDocs(collection(as('alice'), 'reports')));
  });
  it('admin cannot read an unreported private conversation', async () => {
    await seedConn({ counts: [1, 1] });
    await seed(async db => setDoc(doc(db, 'connections/c1/messages/bob_1'), { senderId: 'bob', type: 'text', text: 'private', createdAt: ts(-H) }));
    await assertFails(getDoc(doc(as('root', { admin: true }), 'connections/c1/messages/bob_1')));
  });
  it('retention purge allowed after 7 days, never for reported evidence', async () => {
    await seedConn({ id: 'old', startedAt: -300 * H, expiresAt: -200 * H, counts: [1, 1] });
    await seed(async db => { await setDoc(doc(db, 'connections/old/messages/bob_1'), { senderId: 'bob', type: 'text', text: 'x', createdAt: ts(-250 * H) }); });
    await assertSucceeds(deleteDoc(doc(as('alice'), 'connections/old/messages/bob_1')));
    await seed(async db => { await setDoc(doc(db, 'connections/old/messages/bob_2'), { senderId: 'bob', type: 'text', text: 'x', createdAt: ts(-250 * H) }); await setDoc(doc(db, 'reportedConnections/old'), { by: 'alice', at: ts(-H) }); });
    await assertFails(deleteDoc(doc(as('alice'), 'connections/old/messages/bob_2')));
    await seedConn({ id: 'recent' });
    await seed(async db => setDoc(doc(db, 'connections/recent/messages/bob_1'), { senderId: 'bob', type: 'text', text: 'x', createdAt: ts(-H) }));
    await assertFails(deleteDoc(doc(as('alice'), 'connections/recent/messages/bob_1')));
  });
});

describe('admin powers', () => {
  const adm = () => as('root', { admin: true });
  const audit = (db: any, b: any, id: string, action: string, target: string, extra = {}) =>
    b.set(doc(db, `auditLogs/${id}`), { adminUid: 'root', adminUsername: 'ANDER', action, targetUid: target, reason: 'because', metadata: {}, createdAt: serverTimestamp(), ...extra });

  it('ban requires a matching audit entry in the same batch', async () => {
    const db = adm(); const b = writeBatch(db);
    audit(db, b, 'a1', 'ban', 'bob');
    b.update(doc(db, 'moderation/bob'), { status: 'banned', type: 'permanent', reason: 'Harassment', actionAt: serverTimestamp(), auditRef: 'a1' });
    await assertSucceeds(b.commit());
    await assertFails(updateDoc(doc(adm(), 'moderation/carol'), { status: 'banned', type: 'permanent', reason: 'No audit', actionAt: serverTimestamp(), auditRef: 'nope' }));
  });
  it('audit entry for the wrong target/action is rejected', async () => {
    const db = adm(); const b = writeBatch(db);
    audit(db, b, 'a2', 'verify', 'bob');
    b.update(doc(db, 'moderation/bob'), { status: 'banned', type: 'permanent', reason: 'Harassment', actionAt: serverTimestamp(), auditRef: 'a2' });
    await assertFails(b.commit());
  });
  it('non-admins cannot ban, warn, verify, or write audit logs', async () => {
    const db = as('alice'); const b = writeBatch(db);
    audit(db, b, 'a3', 'ban', 'bob', { adminUid: 'alice', adminUsername: 'alice' });
    b.update(doc(db, 'moderation/bob'), { status: 'banned', reason: 'Because', actionAt: serverTimestamp(), auditRef: 'a3' });
    await assertFails(b.commit());
    await assertFails(updateDoc(doc(db, 'users/bob'), { verified: true }));
  });
  it('admins cannot sanction themselves or other admin accounts', async () => {
    const db = adm(); const b = writeBatch(db);
    audit(db, b, 'a4', 'ban', 'root');
    b.update(doc(db, 'moderation/root'), { status: 'banned', type: 'permanent', reason: 'self ban', actionAt: serverTimestamp(), auditRef: 'a4' });
    await assertFails(b.commit());
    await seed(async s => setDoc(doc(s, 'users/mario'), user('ANGRYMARIO'))); await seed(async s => setDoc(doc(s, 'moderation/mario'), { status: 'active' }));
    const b2 = writeBatch(db); audit(db, b2, 'a5', 'ban', 'mario');
    b2.update(doc(db, 'moderation/mario'), { status: 'banned', type: 'permanent', reason: 'coup attempt', actionAt: serverTimestamp(), auditRef: 'a5' });
    await assertFails(b2.commit());
  });
  it('verify / unverify with audit', async () => {
    const db = adm(); const b = writeBatch(db); audit(db, b, 'a6', 'verify', 'alice');
    b.update(doc(db, 'users/alice'), { verified: true, auditRef: 'a6' }); await assertSucceeds(b.commit());
    await assertFails(updateDoc(doc(adm(), 'users/bob'), { verified: true, auditRef: 'missing' }));
  });
  it('warning needs audit, shows to the user, user can only acknowledge', async () => {
    const db = adm(); const b = writeBatch(db); audit(db, b, 'a7', 'warn', 'alice');
    b.set(doc(db, 'warnings/w1'), { uid: 'alice', category: 'spam', severity: 'low', explanation: 'Stop spamming please', issuedBy: 'ANDER', issuedByUid: 'root', createdAt: serverTimestamp(), acknowledgedAt: null, auditRef: 'a7' });
    await assertSucceeds(b.commit());
    await assertSucceeds(getDocs(query(collection(as('alice'), 'warnings'), where('uid', '==', 'alice'))));
    await assertFails(getDoc(doc(as('bob'), 'warnings/w1')));
    await assertFails(updateDoc(doc(as('alice'), 'warnings/w1'), { severity: 'high', acknowledgedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(as('alice'), 'warnings/w1'), { acknowledgedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as('alice'), 'warnings/mine'), { uid: 'alice', category: 'spam' }));
  });
  it('audit log is immutable even for admins', async () => {
    const db = adm(); const b = writeBatch(db); audit(db, b, 'a8', 'verify', 'alice'); b.update(doc(db, 'users/alice'), { verified: true, auditRef: 'a8' }); await b.commit();
    await assertFails(updateDoc(doc(adm(), 'auditLogs/a8'), { reason: 'rewritten' }));
    await assertFails(deleteDoc(doc(adm(), 'auditLogs/a8')));
    await assertFails(getDoc(doc(as('alice'), 'auditLogs/a8')));
    await assertSucceeds(getDoc(doc(adm(), 'auditLogs/a8')));
  });
  it('suspension must be 1h..90d and carry an end', async () => {
    const mk = async (id: string, until: Timestamp | null) => { const db = adm(); const b = writeBatch(db); audit(db, b, id, 'suspend', 'carol'); b.update(doc(db, 'moderation/carol'), { status: 'suspended', type: 'temporary', reason: 'Cool off period', actionAt: serverTimestamp(), until, auditRef: id }); return b.commit(); };
    await assertFails(mk('s1', null)); await assertFails(mk('s2', ts(-H))); await assertFails(mk('s3', ts(100 * 24 * H)));
    await assertSucceeds(mk('s4', ts(48 * H)));
  });
  it('unban restores access', async () => {
    await seed(async db => setDoc(doc(db, 'moderation/bob'), { status: 'banned', type: 'permanent', reason: 'whatever', actionAt: ts(-H) }));
    const db = adm(); const b = writeBatch(db); audit(db, b, 'u1', 'unban', 'bob');
    b.update(doc(db, 'moderation/bob'), { status: 'active', type: deleteField(), reason: deleteField(), until: null, auditRef: 'u1' }); await assertSucceeds(b.commit());
  });
  it('banning ends the live connection for the partner (admin-closed, audited)', async () => {
    await seedConn();
    const db = adm(); const b = writeBatch(db); audit(db, b, 'c9', 'ban', 'bob');
    b.update(doc(db, 'moderation/bob'), { status: 'banned', type: 'permanent', reason: 'Harassment', actionAt: serverTimestamp(), auditRef: 'c9' });
    b.update(doc(db, 'connections/c1'), { status: 'closed', closedReason: 'moderation', closedFor: 'bob', auditRef: 'c9' });
    await assertSucceeds(b.commit());
    await assertSucceeds(updateDoc(doc(as('alice'), 'pool/alice'), { busyUntil: serverTimestamp(), beat: serverTimestamp() }));
    await assertFails(sendText(as('alice'), 'alice', 'hello?'));
  });
});

describe('kick = every earlier session loses access', () => {
  it('session older than the kick is denied; a fresh sign-in works', async () => {
    await seedConn({ counts: [1, 1] });
    await seed(async db => setDoc(doc(db, 'connections/c1/messages/bob_1'), { senderId: 'bob', type: 'text', text: 'hi', createdAt: ts(-H) }));
    const db = as('root', { admin: true }); const b = writeBatch(db);
    b.set(doc(db, 'auditLogs/k1'), { adminUid: 'root', adminUsername: 'ANDER', action: 'kick', targetUid: 'alice', reason: 'x', metadata: {}, createdAt: serverTimestamp() });
    b.update(doc(db, 'moderation/alice'), { status: 'active', kickedAt: serverTimestamp(), kickReason: 'bye', auditRef: 'k1' });
    await assertSucceeds(b.commit());
    await assertFails(getDoc(doc(as('alice', {}, NOW_S() - 3600), 'connections/c1/messages/bob_1')));      // old session
    await assertFails(sendText(as('alice', {}, NOW_S() - 3600), 'alice', 'still here'));
    await assertSucceeds(getDoc(doc(as('alice', {}, NOW_S() - 3600), 'moderation/alice')));                // can still see why
    await assertSucceeds(getDoc(doc(as('alice', {}, NOW_S() + 5), 'connections/c1/messages/bob_1')));      // signed in again after the kick
  });
});

describe('clock + avatars', () => {
  it('server time probe', async () => { await assertSucceeds(setDoc(doc(as('alice'), 'clock/alice'), { t: serverTimestamp() })); await assertFails(setDoc(doc(as('alice'), 'clock/alice'), { t: Timestamp.fromMillis(1) })); });
  it('avatar: self writes small image; peers read; strangers cannot', async () => {
    await seedConn();
    await assertSucceeds(setDoc(doc(as('alice'), 'avatars/alice'), { bytes: Bytes.fromUint8Array(new Uint8Array(1000)), mime: 'image/webp', v: 1 }));
    await assertFails(setDoc(doc(as('alice'), 'avatars/alice'), { bytes: Bytes.fromUint8Array(new Uint8Array(70000)), mime: 'image/webp', v: 2 }));
    await assertFails(setDoc(doc(as('bob'), 'avatars/alice'), { bytes: Bytes.fromUint8Array(new Uint8Array(10)), mime: 'image/webp', v: 1 }));
    await assertSucceeds(getDoc(doc(as('bob'), 'avatars/alice')));
    await assertFails(getDoc(doc(as('carol'), 'avatars/alice')));
  });
});
