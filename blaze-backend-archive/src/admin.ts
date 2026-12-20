import { onCall } from 'firebase-functions/v2/https';
import { db, auth, FieldValue, Timestamp, HttpsError, callableOpts, requireAdmin, audit, str, type ModerationDoc } from './shared.js';

const APPEAL_CONTACT = process.env.APPEAL_CONTACT ?? '';   // e.g. appeals@yourdomain.com — omitted from ban screen if unset
const SEVERITIES = ['low', 'medium', 'high'] as const;
const WARN_CATEGORIES = ['harassment', 'spam', 'inappropriate_content', 'impersonation', 'underage', 'other'] as const;

async function targetOf(req: { data?: any }, admin: { uid: string }) {
  const uid = str(req.data?.uid, 128, 'uid', { min: 1 });
  if (uid === admin.uid) throw new HttpsError('invalid-argument', 'You cannot act on your own account.');
  const rec = await auth.getUser(uid).catch(() => { throw new HttpsError('not-found', 'User not found.'); });
  if (rec.customClaims?.admin === true) throw new HttpsError('permission-denied', 'Administrators cannot be sanctioned here.');
  const u = (await db.doc(`users/${uid}`).get()).data();
  return { uid, user: u };
}

/** Ends the target's live connection and frees the partner for the next match. */
async function dropActiveConnection(uid: string, reason: string) {
  const u = (await db.doc(`users/${uid}`).get()).data();
  const cid = u?.activeConnectionId as string | undefined;
  if (!cid) return;
  const cref = db.doc(`connections/${cid}`);
  const c = (await cref.get()).data();
  if (c?.status === 'active') {
    await cref.update({ status: 'closed', closedReason: reason, closedAt: FieldValue.serverTimestamp(), ratingOpen: false });
    await Promise.all((c.memberIds as string[]).map(id => db.doc(`users/${id}`).update({ activeConnectionId: null })));
  }
}

async function setStanding(uid: string, patch: Partial<ModerationDoc> & Record<string, unknown>) {
  await db.doc(`moderation/${uid}`).set(patch, { merge: true });
}

export const adminStats = onCall(callableOpts, async req => {
  await requireAdmin(req);
  const day = Timestamp.fromMillis(Date.now() - 24 * 3600_000);
  const c = async (q: FirebaseFirestore.Query) => (await q.count().get()).data().count;
  const [users, active, conns, reportsTotal, reportsPending, banned, suspended] = await Promise.all([
    c(db.collection('users')), c(db.collection('users').where('lastSeenAt', '>=', day)),
    c(db.collection('connections').where('status', '==', 'active')), c(db.collection('reports')),
    c(db.collection('reports').where('status', '==', 'pending')),
    c(db.collection('moderation').where('status', '==', 'banned')), c(db.collection('moderation').where('status', '==', 'suspended')),
  ]);
  const recent = await db.collection('users').orderBy('createdAt', 'desc').limit(8).get();
  return {
    users, active, activeConnections: conns, reportsTotal, reportsPending, banned, suspended,
    recentUsers: recent.docs.map(d => ({ uid: d.id, username: d.data().username, country: d.data().country, verified: d.data().verified, createdAt: (d.data().createdAt as Timestamp)?.toMillis() ?? null })),
  };
});

export const adminSearchUsers = onCall(callableOpts, async req => {
  await requireAdmin(req);
  const q = str(req.data?.query ?? '', 40, 'query').toLowerCase().replace(/^@/, '');
  const snap = q
    ? await db.collection('users').where('usernameLower', '>=', q).where('usernameLower', '<=', q + '\uf8ff').limit(25).get()
    : await db.collection('users').orderBy('createdAt', 'desc').limit(25).get();
  const mods = await Promise.all(snap.docs.map(d => db.doc(`moderation/${d.id}`).get()));
  return snap.docs.map((d, i) => ({
    uid: d.id, username: d.data().username, country: d.data().country, verified: !!d.data().verified, score: d.data().score ?? null,
    status: (mods[i].data() as ModerationDoc | undefined)?.status ?? 'active', createdAt: (d.data().createdAt as Timestamp)?.toMillis() ?? null,
  }));
});

export const adminGetUser = onCall(callableOpts, async req => {
  await requireAdmin(req);
  const uid = str(req.data?.uid, 128, 'uid', { min: 1 });
  const [u, m, warns, logs, against, by, priv] = await Promise.all([
    db.doc(`users/${uid}`).get(), db.doc(`moderation/${uid}`).get(),
    db.collection('warnings').where('uid', '==', uid).orderBy('createdAt', 'desc').limit(20).get(),
    db.collection('auditLogs').where('targetUid', '==', uid).orderBy('createdAt', 'desc').limit(30).get(),
    db.collection('reports').where('reportedId', '==', uid).count().get(), db.collection('reports').where('reporterId', '==', uid).count().get(),
    db.doc(`userPrivate/${uid}`).get(),
  ]);
  if (!u.exists) throw new HttpsError('not-found', 'User not found.');
  const rec = await auth.getUser(uid);
  const ms = (t: any) => (t?.toMillis ? t.toMillis() : null);
  return {
    uid, profile: { ...u.data(), createdAt: ms(u.data()!.createdAt), lastSeenAt: ms(u.data()!.lastSeenAt) },
    moderation: { ...(m.data() ?? { status: 'active' }), actionAt: ms(m.data()?.actionAt), until: ms(m.data()?.until), kickedAt: ms(m.data()?.kickedAt) },
    warnings: warns.docs.map(d => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt), acknowledgedAt: ms(d.data().acknowledgedAt) })),
    history: logs.docs.map(d => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) })),
    reportsAgainst: against.data().count, reportsFiled: by.data().count,
    account: { provider: rec.providerData.map(p => p.providerId), disabled: rec.disabled, signedUpAt: priv.exists ? ms(priv.data()!.createdAt) : null },
  };
});

export const adminSetVerified = onCall(callableOpts, async req => {
  const admin = await requireAdmin(req);
  const uid = str(req.data?.uid, 128, 'uid', { min: 1 });
  const verified = req.data?.verified === true;
  if (!(await db.doc(`users/${uid}`).get()).exists) throw new HttpsError('not-found', 'User not found.');
  await db.doc(`users/${uid}`).update({ verified });
  await audit({ adminUid: admin.uid, adminUsername: admin.username, action: verified ? 'verify' : 'unverify', targetUid: uid });
  return { ok: true };
});

export const adminWarn = onCall(callableOpts, async req => {
  const admin = await requireAdmin(req);
  const { uid } = await targetOf(req, admin);
  const category = req.data?.category, severity = req.data?.severity;
  if (!WARN_CATEGORIES.includes(category) || !SEVERITIES.includes(severity)) throw new HttpsError('invalid-argument', 'Choose a category and severity.');
  const explanation = str(req.data?.explanation, 600, 'Explanation', { min: 5 });
  const ref = await db.collection('warnings').add({ uid, category, severity, explanation, issuedBy: admin.username, issuedByUid: admin.uid, createdAt: FieldValue.serverTimestamp(), acknowledgedAt: null });
  await audit({ adminUid: admin.uid, adminUsername: admin.username, action: 'warn', targetUid: uid, reason: explanation, metadata: { category, severity, warningId: ref.id } });
  return { id: ref.id };
});

export const adminKick = onCall(callableOpts, async req => {
  const admin = await requireAdmin(req);
  const { uid } = await targetOf(req, admin);
  const reason = str(req.data?.reason ?? '', 300, 'Reason');
  await setStanding(uid, { kickedAt: FieldValue.serverTimestamp() as never, kickReason: reason || null });
  await auth.revokeRefreshTokens(uid);                 // existing sessions cannot mint new ID tokens
  await audit({ adminUid: admin.uid, adminUsername: admin.username, action: 'kick', targetUid: uid, reason });
  return { ok: true };
});

async function sanction(req: { data?: any; auth?: any }, admin: { uid: string; username: string }, kind: 'ban' | 'suspend') {
  const { uid } = await targetOf(req, admin);
  const reason = str(req.data?.reason, 500, 'Reason', { min: 5 });
  let until: Timestamp | null = null;
  if (kind === 'suspend') {
    const hours = Number(req.data?.hours);
    if (!Number.isFinite(hours) || hours < 1 || hours > 24 * 90) throw new HttpsError('invalid-argument', 'Suspension must be 1 hour to 90 days.');
    until = Timestamp.fromMillis(Date.now() + hours * 3600_000);
  }
  await setStanding(uid, {
    status: kind === 'ban' ? 'banned' : 'suspended', type: kind === 'ban' ? 'permanent' : 'temporary', reason,
    actionAt: FieldValue.serverTimestamp() as never, until, appealContact: APPEAL_CONTACT,
  });
  await db.doc(`users/${uid}`).update({ status: kind === 'ban' ? 'banned' : 'suspended', matchable: false });
  await dropActiveConnection(uid, 'moderation');
  await auth.revokeRefreshTokens(uid);
  await audit({ adminUid: admin.uid, adminUsername: admin.username, action: kind, targetUid: uid, reason, metadata: until ? { until: until.toMillis() } : {} });
  return { ok: true };
}
export const adminSuspend = onCall(callableOpts, async req => sanction(req, await requireAdmin(req), 'suspend'));
export const adminBan = onCall(callableOpts, async req => sanction(req, await requireAdmin(req), 'ban'));

export const adminUnban = onCall(callableOpts, async req => {
  const admin = await requireAdmin(req);
  const uid = str(req.data?.uid, 128, 'uid', { min: 1 });
  const reason = str(req.data?.reason ?? '', 300, 'Reason');
  await setStanding(uid, { status: 'active', type: FieldValue.delete() as never, reason: FieldValue.delete() as never, until: null });
  await db.doc(`users/${uid}`).update({ status: 'active', matchable: true });
  await audit({ adminUid: admin.uid, adminUsername: admin.username, action: 'unban', targetUid: uid, reason });
  return { ok: true };
});

export const adminResolveReport = onCall(callableOpts, async req => {
  const admin = await requireAdmin(req);
  const id = str(req.data?.reportId, 128, 'reportId', { min: 1 });
  const status = req.data?.status;
  if (!['investigating', 'resolved', 'dismissed'].includes(status)) throw new HttpsError('invalid-argument', 'Invalid status.');
  const note = str(req.data?.note ?? '', 600, 'Note');
  const ref = db.doc(`reports/${id}`);
  const r = await ref.get();
  if (!r.exists) throw new HttpsError('not-found', 'Report not found.');
  await ref.update({ status, resolutionNote: note, handledBy: admin.username, handledAt: FieldValue.serverTimestamp() });
  await audit({ adminUid: admin.uid, adminUsername: admin.username, action: `report_${status}`, targetUid: r.data()!.reportedId, reason: note, metadata: { reportId: id } });
  return { ok: true };
});
