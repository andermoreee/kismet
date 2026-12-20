import { randomInt } from 'node:crypto';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall } from 'firebase-functions/v2/https';
import { db, FieldValue, Timestamp, HttpsError, IS_EMULATOR, callableOpts, uidOf, CONNECTION_MS, PROFILE_VISIBLE_AFTER_MS, REMATCH_COOLDOWN_MS, pairKey, isRestricted } from './shared.js';
const ACTIVE_WITHIN_MS = 72 * 3600 * 1000; // only match people seen in the last 3 days
const POOL_LIMIT = 2000; // see README "Scaling" for sharded pools beyond this
function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}
/** 1) Expire finished connections. Idempotent; safe to run concurrently. */
export async function expireConnections(now = Date.now()) {
    const snap = await db.collection('connections').where('status', '==', 'active').where('expiresAt', '<=', Timestamp.fromMillis(now)).limit(500).get();
    let n = 0;
    for (const doc of snap.docs) {
        await db.runTransaction(async (tx) => {
            const c = await tx.get(doc.ref);
            if (!c.exists || c.data().status !== 'active')
                return;
            const members = c.data().memberIds;
            const us = await Promise.all(members.map(id => tx.get(db.doc(`users/${id}`))));
            tx.update(doc.ref, { status: 'expired', expiredAt: FieldValue.serverTimestamp(), ratingOpen: true });
            us.forEach(u => { if (u.exists && u.data().activeConnectionId === doc.id)
                tx.update(u.ref, { activeConnectionId: null }); });
            n++;
        });
    }
    return n;
}
async function compatible(a, b) {
    if (a.uid === b.uid)
        return false;
    const [blk1, blk2, hist] = await Promise.all([
        db.doc(`blocks/${a.uid}/blocked/${b.uid}`).get(),
        db.doc(`blocks/${b.uid}/blocked/${a.uid}`).get(),
        db.doc(`matchHistory/${a.uid}/with/${b.uid}`).get(),
    ]);
    if (blk1.exists || blk2.exists)
        return false;
    if (hist.exists && Date.now() - hist.data().at.toMillis() < REMATCH_COOLDOWN_MS)
        return false;
    return true;
}
/** Create one connection transactionally; aborts if either side changed state meanwhile. */
async function createConnection(a, b) {
    const cref = db.collection('connections').doc();
    const now = Date.now();
    const ok = await db.runTransaction(async (tx) => {
        const refs = [a, b].map(id => ({ u: db.doc(`users/${id}`), m: db.doc(`moderation/${id}`) }));
        const snaps = await Promise.all(refs.flatMap(r => [tx.get(r.u), tx.get(r.m)]));
        for (let i = 0; i < 2; i++) {
            const u = snaps[i * 2], m = snaps[i * 2 + 1];
            if (!u.exists || u.data().activeConnectionId || u.data().matchable !== true || u.data().status !== 'active')
                return false;
            if (isRestricted(m.data(), now))
                return false;
        }
        const startedAt = Timestamp.fromMillis(now);
        const expiresAt = Timestamp.fromMillis(now + CONNECTION_MS);
        tx.set(cref, {
            memberIds: [a, b], pair: pairKey(a, b), status: 'active', startedAt, expiresAt, ratedBy: {}, msgCounts: { [a]: 0, [b]: 0 },
            lastMessage: null, createdAt: FieldValue.serverTimestamp(),
        });
        const visibleUntil = Timestamp.fromMillis(now + CONNECTION_MS + PROFILE_VISIBLE_AFTER_MS);
        for (const [me, other] of [[a, b], [b, a]]) {
            tx.update(db.doc(`users/${me}`), { activeConnectionId: cref.id });
            tx.set(db.doc(`peers/${me}/with/${other}`), { connectionId: cref.id, visibleUntil });
            tx.set(db.doc(`matchHistory/${me}/with/${other}`), { at: startedAt, connectionId: cref.id });
        }
        return true;
    });
    return ok ? cref.id : null;
}
/** Suspensions end on their own: restore standing + matching eligibility once `until` has passed. */
export async function liftExpiredSuspensions() {
    const snap = await db.collection('moderation').where('status', '==', 'suspended').where('until', '<=', Timestamp.now()).limit(200).get();
    for (const d of snap.docs) {
        await d.ref.update({ status: 'active', type: FieldValue.delete(), reason: FieldValue.delete(), until: null });
        await db.doc(`users/${d.id}`).update({ status: 'active', matchable: true }).catch(() => undefined);
    }
    return snap.size;
}
/** 2) Randomly pair everyone waiting. Prefers cross-country pairs, falls back to same-country. */
export async function runMatching() {
    const since = Timestamp.fromMillis(Date.now() - ACTIVE_WITHIN_MS);
    const snap = await db.collection('users')
        .where('matchable', '==', true).where('activeConnectionId', '==', null).where('status', '==', 'active')
        .where('lastSeenAt', '>=', since).limit(POOL_LIMIT).get();
    const pool = shuffle(snap.docs.map(d => ({ uid: d.id, country: d.data().country })));
    const used = new Set();
    let matched = 0;
    for (const a of pool) {
        if (used.has(a.uid))
            continue;
        const rest = pool.filter(x => !used.has(x.uid) && x.uid !== a.uid);
        const ordered = [...rest.filter(x => x.country !== a.country), ...rest.filter(x => x.country === a.country)];
        for (const b of ordered) {
            if (!(await compatible(a, b)))
                continue;
            const id = await createConnection(a.uid, b.uid);
            if (id) {
                used.add(a.uid);
                used.add(b.uid);
                matched++;
                break;
            }
        }
    }
    return { matched, waiting: pool.length - used.size };
}
async function lease() {
    const ref = db.doc('system/matcher');
    return db.runTransaction(async (tx) => {
        const s = await tx.get(ref);
        const until = s.exists ? s.data().leaseUntil : 0;
        if (until > Date.now())
            return false;
        tx.set(ref, { leaseUntil: Date.now() + 50_000 });
        return true;
    });
}
/** Runs every minute: expire, then match. Works with every browser closed. */
export const matchmaker = onSchedule({ schedule: 'every 1 minutes', region: 'us-central1', timeoutSeconds: 120, memory: '512MiB' }, async () => {
    if (!(await lease()))
        return;
    const expired = await expireConnections();
    await liftExpiredSuspensions();
    const r = await runMatching();
    console.log('matchmaker', { expired, ...r });
});
/** Emulator-only: scheduled functions don't fire locally, so the UI can nudge the engine. */
export const devRunMatching = onCall(callableOpts, async (req) => {
    uidOf(req);
    if (!IS_EMULATOR)
        throw new HttpsError('permission-denied', 'Emulator only.');
    const expired = await expireConnections();
    await liftExpiredSuspensions();
    return { expired, ...(await runMatching()) };
});
//# sourceMappingURL=matching.js.map