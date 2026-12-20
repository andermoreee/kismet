import { onCall } from 'firebase-functions/v2/https';
import { db, FieldValue, HttpsError, callableOpts, requireActiveUser, str, RATING_WINDOW_MS } from './shared.js';
import { computeScore, raterWeight } from './scoring.js';
export const submitRating = onCall(callableOpts, async (req) => {
    const uid = await requireActiveUser(req);
    const cid = str(req.data?.connectionId, 64, 'connectionId', { min: 1 });
    const score = Number(req.data?.score);
    if (!Number.isInteger(score) || score < 1 || score > 100)
        throw new HttpsError('invalid-argument', 'Score must be a whole number from 1 to 100.');
    const feedback = str(req.data?.feedback ?? '', 280, 'Feedback');
    const cref = db.doc(`connections/${cid}`);
    const c = (await cref.get()).data();
    if (!c || !c.memberIds.includes(uid))
        throw new HttpsError('permission-denied', 'Not your connection.');
    if (c.status === 'active')
        throw new HttpsError('failed-precondition', 'You can rate once the connection ends.');
    const ratedId = c.memberIds.find(x => x !== uid);
    if (ratedId === uid)
        throw new HttpsError('invalid-argument', 'You cannot rate yourself.');
    const endedAt = (c.expiredAt ?? c.closedAt ?? c.expiresAt).toMillis();
    if (Date.now() - endedAt > RATING_WINDOW_MS)
        throw new HttpsError('failed-precondition', 'The rating window has closed.');
    const [me, past] = await Promise.all([
        db.doc(`users/${uid}`).get(),
        db.collection('ratings').where('raterId', '==', uid).orderBy('createdAt', 'desc').limit(10).get(),
    ]);
    const ageH = (Date.now() - (me.data()?.createdAt?.toMillis() ?? Date.now())) / 3600_000;
    const weight = raterWeight({
        accountAgeHours: ageH, raterMessages: c.msgCounts?.[uid] ?? 0, partnerMessages: c.msgCounts?.[ratedId] ?? 0,
        raterRecentScores: past.docs.map(d => d.data().score),
    });
    // One rating per (connection, rater): the deterministic doc id + create() makes duplicates impossible.
    const rref = db.doc(`ratings/${cid}_${uid}`);
    try {
        await rref.create({ connectionId: cid, raterId: uid, ratedId, score, feedback, weight, createdAt: FieldValue.serverTimestamp() });
    }
    catch {
        throw new HttpsError('already-exists', 'You have already rated this connection.');
    }
    await cref.update({ [`ratedBy.${uid}`]: true });
    // Recompute the rated user's score from all their ratings (bounded query; see README for aggregation at scale).
    const all = await db.collection('ratings').where('ratedId', '==', ratedId).orderBy('createdAt', 'desc').limit(500).get();
    const res = computeScore(all.docs.map(d => ({ score: d.data().score, weight: d.data().weight })));
    await db.doc(`users/${ratedId}`).update({ score: res.score, ratingsCount: res.count, provisional: res.provisional });
    return { ok: true };
});
//# sourceMappingURL=ratings.js.map