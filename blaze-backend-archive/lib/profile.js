import { onCall } from 'firebase-functions/v2/https';
import { db, auth, bucket, FieldValue, HttpsError, callableOpts, uidOf, requireActiveUser, str, MIN_AGE, RESERVED_ADMIN_USERNAMES, isRestricted } from './shared.js';
import { sniff, normaliseImage } from './files.js';
import { moderateImage, ImageRejected } from './imageModeration.js';
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;
function cleanInterests(v) {
    if (v == null)
        return [];
    if (!Array.isArray(v) || v.length > 6)
        throw new HttpsError('invalid-argument', 'Up to 6 interests.');
    return [...new Set(v.map(x => str(x, 24, 'interest', { min: 1 })))];
}
/** Server-side clock for client countdowns (client computes offset using round-trip midpoint). */
export const getServerTime = onCall(callableOpts, async () => ({ now: Date.now() }));
export const completeProfile = onCall(callableOpts, async (req) => {
    const uid = uidOf(req);
    const d = (req.data ?? {});
    const display = str(d.username, 20, 'Username', { min: 3 });
    const lower = display.toLowerCase();
    if (!USERNAME_RE.test(lower))
        throw new HttpsError('invalid-argument', 'Usernames use letters, numbers and underscores (3–20).');
    const country = str(d.country, 2, 'Country', { min: 2 }).toUpperCase();
    if (!COUNTRY_RE.test(country))
        throw new HttpsError('invalid-argument', 'Pick a country.');
    const bio = str(d.bio ?? '', 160, 'Bio');
    const interests = cleanInterests(d.interests);
    if (d.acceptedTerms !== true)
        throw new HttpsError('failed-precondition', 'You must accept the terms and confirm you are 18 or older.');
    const birth = new Date(str(d.birthDate, 10, 'Birth date', { min: 10 }) + 'T00:00:00Z');
    if (Number.isNaN(birth.getTime()))
        throw new HttpsError('invalid-argument', 'Invalid birth date.');
    const age = (Date.now() - birth.getTime()) / (365.25 * 24 * 3600 * 1000);
    if (age < MIN_AGE)
        throw new HttpsError('failed-precondition', `Kismet is for people ${MIN_AGE} and older.`);
    // Admin usernames are reserved: only an account that already holds the server-granted admin claim may take them.
    if (RESERVED_ADMIN_USERNAMES.includes(lower)) {
        const rec = await auth.getUser(uid);
        if (rec.customClaims?.admin !== true) {
            throw new HttpsError('permission-denied', 'That username is reserved.');
        }
    }
    await db.runTransaction(async (tx) => {
        const userRef = db.doc(`users/${uid}`);
        const nameRef = db.doc(`usernames/${lower}`);
        const [u, n] = await Promise.all([tx.get(userRef), tx.get(nameRef)]);
        if (u.exists)
            throw new HttpsError('already-exists', 'Profile already created.');
        if (n.exists)
            throw new HttpsError('already-exists', 'That username is taken.');
        tx.set(nameRef, { uid, createdAt: FieldValue.serverTimestamp() });
        tx.set(userRef, {
            username: display, usernameLower: lower, bio, country, interests,
            createdAt: FieldValue.serverTimestamp(), verified: false, score: null, ratingsCount: 0, provisional: true,
            hasPhoto: false, photoVersion: 0, status: 'active', matchable: true, activeConnectionId: null, lastSeenAt: FieldValue.serverTimestamp(),
        });
        tx.set(db.doc(`userPrivate/${uid}`), { birthDate: d.birthDate, createdAt: FieldValue.serverTimestamp() });
        tx.set(db.doc(`moderation/${uid}`), { status: 'active', kickedAt: null }, { merge: true });
    });
    return { ok: true };
});
export const setAvatar = onCall({ ...callableOpts, memory: '512MiB' }, async (req) => {
    const uid = await requireActiveUser(req);
    const uploadPath = str((req.data ?? {}).uploadPath, 200, 'uploadPath');
    if (!uploadPath.startsWith(`uploads/${uid}/`) || uploadPath.includes('..'))
        throw new HttpsError('invalid-argument', 'Bad upload path.');
    const file = bucket().file(uploadPath);
    try {
        const [exists] = await file.exists();
        if (!exists)
            throw new HttpsError('not-found', 'Upload not found.');
        const [buf] = await file.download();
        const s = sniff(buf);
        if (!s || s.kind !== 'image')
            throw new HttpsError('invalid-argument', 'That file is not a supported image.');
        let out;
        try {
            out = await normaliseImage(buf, { max: 512, square: true });
        }
        catch {
            throw new HttpsError('invalid-argument', 'That image could not be read.');
        }
        try {
            await moderateImage({ uid, context: 'avatar', image: out.data });
        }
        catch (e) {
            if (e instanceof ImageRejected)
                throw new HttpsError('failed-precondition', e.publicMessage, { code: 'IMAGE_REJECTED' });
            throw new HttpsError('unavailable', 'Image checks are temporarily unavailable. Please try again later.');
        }
        await bucket().file(`avatars/${uid}/avatar.webp`).save(out.data, { contentType: 'image/webp', resumable: false });
        await db.doc(`users/${uid}`).update({ hasPhoto: true, photoVersion: FieldValue.increment(1) });
        return { ok: true };
    }
    finally {
        await file.delete({ ignoreNotFound: true }).catch(() => undefined);
    }
});
/** Account deletion: removes profile, username claim, avatar, auth user. Reports stay (safety evidence). */
export const deleteAccount = onCall(callableOpts, async (req) => {
    const uid = uidOf(req);
    const m = (await db.doc(`moderation/${uid}`).get()).data();
    if (isRestricted(m))
        throw new HttpsError('permission-denied', 'Restricted accounts cannot be deleted while a sanction is active.');
    const u = (await db.doc(`users/${uid}`).get()).data();
    if (u?.activeConnectionId) {
        await db.doc(`connections/${u.activeConnectionId}`).update({ status: 'closed', closedReason: 'partner_left', closedAt: FieldValue.serverTimestamp() }).catch(() => undefined);
        const c = (await db.doc(`connections/${u.activeConnectionId}`).get()).data();
        for (const id of (c?.memberIds ?? []))
            if (id !== uid)
                await db.doc(`users/${id}`).update({ activeConnectionId: null }).catch(() => undefined);
    }
    if (u?.usernameLower)
        await db.doc(`usernames/${u.usernameLower}`).delete();
    await Promise.all([db.doc(`users/${uid}`).delete(), db.doc(`userPrivate/${uid}`).delete()]);
    await bucket().deleteFiles({ prefix: `avatars/${uid}/` }).catch(() => undefined);
    await auth.deleteUser(uid);
    return { ok: true };
});
//# sourceMappingURL=profile.js.map