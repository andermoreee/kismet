import { randomUUID, createHash } from 'node:crypto';
import { onCall } from 'firebase-functions/v2/https';
import { db, bucket, FieldValue, HttpsError, callableOpts, requireActiveUser, str, isRestricted } from './shared.js';
import { sniff, normaliseImage } from './files.js';
import { moderateImage, ImageRejected } from './imageModeration.js';
const MAX_TEXT = 2000;
const MAX_VOICE_BYTES = 3 * 1024 * 1024;
const MAX_VOICE_MS = 120_000;
/** Fixed-window limits + duplicate-spam guard, enforced in a transaction. */
async function rateLimit(uid, kind, fingerprint) {
    const ref = db.doc(`rateLimits/${uid}`);
    const now = Date.now();
    await db.runTransaction(async (tx) => {
        const d = (await tx.get(ref)).data() ?? {};
        const win = (start, ms) => (start && now - start < ms ? start : now);
        const t10 = win(d.t10Start, 10_000), t60 = win(d.t60Start, 60_000), m300 = win(d.m300Start, 300_000);
        const c10 = t10 === d.t10Start ? d.t10 ?? 0 : 0, c60 = t60 === d.t60Start ? d.t60 ?? 0 : 0, cm = m300 === d.m300Start ? d.m300 ?? 0 : 0;
        if (kind === 'text') {
            if (c10 >= 8)
                throw new HttpsError('resource-exhausted', 'Slow down a little — too many messages in a few seconds.');
            if (c60 >= 40)
                throw new HttpsError('resource-exhausted', 'You are sending messages too quickly. Try again in a minute.');
        }
        else if (cm >= 8)
            throw new HttpsError('resource-exhausted', 'You are sharing media too quickly. Try again in a few minutes.');
        let dup = d.dupCount ?? 0;
        if (fingerprint) {
            if (d.lastFp === fingerprint && now - (d.lastFpAt ?? 0) < 60_000)
                dup++;
            else
                dup = 0;
            if (dup >= 3)
                throw new HttpsError('resource-exhausted', 'Repeated identical messages were blocked as spam.');
        }
        tx.set(ref, {
            t10Start: t10, t10: kind === 'text' ? c10 + 1 : c10, t60Start: t60, t60: kind === 'text' ? c60 + 1 : c60,
            m300Start: m300, m300: kind === 'media' ? cm + 1 : cm, lastFp: fingerprint ?? d.lastFp ?? null, lastFpAt: fingerprint ? now : d.lastFpAt ?? 0, dupCount: dup,
        });
    });
}
async function assertCanSend(uid, cid) {
    const cref = db.doc(`connections/${cid}`);
    const c = (await cref.get()).data();
    if (!c || !c.memberIds.includes(uid))
        throw new HttpsError('permission-denied', 'Not your connection.');
    const now = Date.now();
    if (c.status !== 'active' || c.expiresAt.toMillis() <= now)
        throw new HttpsError('failed-precondition', 'This connection has ended.');
    const other = c.memberIds.find(x => x !== uid);
    const [b1, b2, m] = await Promise.all([
        db.doc(`blocks/${uid}/blocked/${other}`).get(), db.doc(`blocks/${other}/blocked/${uid}`).get(), db.doc(`moderation/${other}`).get(),
    ]);
    if (b1.exists || b2.exists)
        throw new HttpsError('permission-denied', 'You cannot message this person.');
    if (isRestricted(m.data(), now))
        throw new HttpsError('failed-precondition', 'This connection has ended.');
    return { cref, other };
}
async function writeMessage(cref, uid, body, preview) {
    const mref = cref.collection('messages').doc();
    const batch = db.batch();
    batch.set(mref, { senderId: uid, createdAt: FieldValue.serverTimestamp(), status: 'sent', ...body });
    batch.update(cref, { [`msgCounts.${uid}`]: FieldValue.increment(1), lastMessage: { at: FieldValue.serverTimestamp(), senderId: uid, preview } });
    await batch.commit();
    return mref.id;
}
export const sendMessage = onCall(callableOpts, async (req) => {
    const uid = await requireActiveUser(req);
    const cid = str(req.data?.connectionId, 64, 'connectionId', { min: 1 });
    const text = str(req.data?.text, MAX_TEXT, 'Message', { min: 1 });
    const { cref } = await assertCanSend(uid, cid);
    await rateLimit(uid, 'text', createHash('sha1').update(text.toLowerCase()).digest('hex'));
    const id = await writeMessage(cref, uid, { type: 'text', text }, text.slice(0, 60));
    return { id };
});
export const sendMedia = onCall({ ...callableOpts, memory: '1GiB', timeoutSeconds: 90 }, async (req) => {
    const uid = await requireActiveUser(req);
    const cid = str(req.data?.connectionId, 64, 'connectionId', { min: 1 });
    const uploadPath = str(req.data?.uploadPath, 200, 'uploadPath');
    const kind = req.data?.kind;
    if (kind !== 'image' && kind !== 'voice')
        throw new HttpsError('invalid-argument', 'Unknown media kind.');
    if (!uploadPath.startsWith(`uploads/${uid}/`) || uploadPath.includes('..'))
        throw new HttpsError('invalid-argument', 'Bad upload path.');
    const file = bucket().file(uploadPath);
    try {
        const { cref } = await assertCanSend(uid, cid);
        await rateLimit(uid, 'media');
        const [exists] = await file.exists();
        if (!exists)
            throw new HttpsError('not-found', 'Upload not found.');
        const [buf] = await file.download();
        const s = sniff(buf);
        if (!s || s.kind !== kind)
            throw new HttpsError('invalid-argument', 'That file type is not supported.');
        const mid = randomUUID();
        if (kind === 'image') {
            let out;
            try {
                out = await normaliseImage(buf, { max: 1600 });
            }
            catch {
                throw new HttpsError('invalid-argument', 'That image could not be read.');
            }
            try {
                await moderateImage({ uid, context: 'chat', connectionId: cid, image: out.data });
            }
            catch (e) {
                if (e instanceof ImageRejected)
                    throw new HttpsError('failed-precondition', e.publicMessage, { code: 'IMAGE_REJECTED' });
                throw new HttpsError('unavailable', 'Image checks are temporarily unavailable, so the image was not sent. Please try again shortly.');
            }
            const path = `chat/${cid}/${mid}.webp`;
            await bucket().file(path).save(out.data, { contentType: 'image/webp', resumable: false });
            const id = await writeMessage(cref, uid, { type: 'image', mediaPath: path, width: out.width, height: out.height }, '📷 Photo');
            return { id };
        }
        if (buf.length > MAX_VOICE_BYTES)
            throw new HttpsError('invalid-argument', 'Voice note is too large.');
        const durationMs = Number(req.data?.durationMs);
        if (!Number.isFinite(durationMs) || durationMs < 500 || durationMs > MAX_VOICE_MS)
            throw new HttpsError('invalid-argument', 'Voice notes can be up to 2 minutes.');
        const wf = Array.isArray(req.data?.waveform) ? req.data.waveform.slice(0, 64).map(n => Math.max(0, Math.min(100, Math.round(Number(n) || 0)))) : [];
        const path = `chat/${cid}/${mid}.${s.ext}`;
        await bucket().file(path).save(buf, { contentType: s.mime, resumable: false });
        const id = await writeMessage(cref, uid, { type: 'voice', mediaPath: path, mime: s.mime, durationMs: Math.round(durationMs), waveform: wf }, '🎙 Voice note');
        return { id };
    }
    finally {
        await file.delete({ ignoreNotFound: true }).catch(() => undefined);
    }
});
//# sourceMappingURL=chat.js.map