import { onCall } from 'firebase-functions/v2/https';
import { db, bucket, FieldValue, Timestamp, HttpsError, callableOpts, requireActiveUser, str, uidOf } from './shared.js';
async function endConnectionFor(uid, other, reason) {
    const u = (await db.doc(`users/${uid}`).get()).data();
    const cid = u?.activeConnectionId;
    if (!cid)
        return;
    const cref = db.doc(`connections/${cid}`);
    const c = (await cref.get()).data();
    if (c && c.memberIds.includes(other) && c.status === 'active') {
        await cref.update({ status: 'blocked', closedReason: reason, closedAt: FieldValue.serverTimestamp(), ratingOpen: true });
        await Promise.all([uid, other].map(id => db.doc(`users/${id}`).update({ activeConnectionId: null })));
    }
}
export const blockUser = onCall(callableOpts, async (req) => {
    const uid = await requireActiveUser(req);
    const target = str(req.data?.targetUid, 128, 'targetUid', { min: 1 });
    if (target === uid)
        throw new HttpsError('invalid-argument', 'You cannot block yourself.');
    if (!(await db.doc(`users/${target}`).get()).exists)
        throw new HttpsError('not-found', 'User not found.');
    await Promise.all([
        db.doc(`blocks/${uid}/blocked/${target}`).set({ at: FieldValue.serverTimestamp() }),
        db.doc(`blockedBy/${target}/by/${uid}`).set({ at: FieldValue.serverTimestamp() }),
        db.doc(`peers/${uid}/with/${target}`).delete(), // profile + avatar no longer readable
    ]);
    await endConnectionFor(uid, target, 'blocked');
    return { ok: true };
});
export const unblockUser = onCall(callableOpts, async (req) => {
    const uid = await requireActiveUser(req);
    const target = str(req.data?.targetUid, 128, 'targetUid', { min: 1 });
    await Promise.all([db.doc(`blocks/${uid}/blocked/${target}`).delete(), db.doc(`blockedBy/${target}/by/${uid}`).delete()]);
    return { ok: true };
});
const CATEGORIES = ['harassment', 'spam', 'inappropriate_image', 'inappropriate_behavior', 'suspicious_account', 'underage', 'other'];
/** Reports capture an immutable evidence snapshot so retention deletion cannot destroy it. */
export const submitReport = onCall(callableOpts, async (req) => {
    const uid = await requireActiveUser(req);
    const target = str(req.data?.targetUid, 128, 'targetUid', { min: 1 });
    const category = req.data?.category;
    if (!CATEGORIES.includes(category))
        throw new HttpsError('invalid-argument', 'Choose a report reason.');
    const reason = str(req.data?.details ?? '', 600, 'Details');
    if (target === uid)
        throw new HttpsError('invalid-argument', 'You cannot report yourself.');
    const recent = await db.collection('reports').where('reporterId', '==', uid).where('createdAt', '>', Timestamp.fromMillis(Date.now() - 3600_000)).count().get();
    if (recent.data().count >= 10)
        throw new HttpsError('resource-exhausted', 'Too many reports. Please try again later.');
    const connectionId = req.data?.connectionId ? str(req.data.connectionId, 64, 'connectionId') : null;
    const messageId = req.data?.messageId ? str(req.data.messageId, 64, 'messageId') : null;
    let evidence = { type: 'user' };
    const rref = db.collection('reports').doc();
    if (connectionId) {
        const c = (await db.doc(`connections/${connectionId}`).get()).data();
        if (!c || !c.memberIds.includes(uid) || !c.memberIds.includes(target))
            throw new HttpsError('permission-denied', 'You can only report people you were connected with.');
        if (messageId) {
            const m = (await db.doc(`connections/${connectionId}/messages/${messageId}`).get()).data();
            if (!m || m.senderId !== target)
                throw new HttpsError('invalid-argument', 'That message was not sent by the reported user.');
            evidence = { type: m.type, text: m.text ?? null, sentAt: m.createdAt ?? null, mediaCopy: null };
            if (m.mediaPath) {
                const dest = `reports/${rref.id}/${m.mediaPath.split('/').pop()}`;
                await bucket().file(m.mediaPath).copy(bucket().file(dest)).catch(() => undefined);
                evidence.mediaCopy = dest;
            }
        }
        else {
            // Last 20 messages from the conversation as context.
            const last = await db.collection(`connections/${connectionId}/messages`).orderBy('createdAt', 'desc').limit(20).get();
            evidence = { type: 'conversation', transcript: last.docs.reverse().map(d => ({ from: d.data().senderId, type: d.data().type, text: d.data().text ?? null })) };
        }
    }
    else if (!(await db.doc(`users/${target}`).get()).exists)
        throw new HttpsError('not-found', 'User not found.');
    await rref.set({ reporterId: uid, reportedId: target, category, reason, connectionId, messageId, evidence, status: 'pending', source: 'user', createdAt: FieldValue.serverTimestamp() });
    return { id: rref.id };
});
export const heartbeat = onCall(callableOpts, async (req) => {
    const uid = uidOf(req);
    await db.doc(`users/${uid}`).update({ lastSeenAt: FieldValue.serverTimestamp() }).catch(() => undefined);
    return { ok: true };
});
//# sourceMappingURL=safety.js.map