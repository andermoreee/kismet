import { onSchedule } from 'firebase-functions/v2/scheduler';
import { db, bucket, Timestamp, RETENTION_MS } from './shared.js';
/** Daily: delete message history + media of connections that ended more than 7 days ago. Reports keep their own evidence copy. */
export const retentionSweep = onSchedule({ schedule: 'every 24 hours', region: 'us-central1', timeoutSeconds: 540, memory: '512MiB' }, async () => {
    const cutoff = Timestamp.fromMillis(Date.now() - RETENTION_MS);
    const snap = await db.collection('connections').where('status', 'in', ['expired', 'closed', 'blocked']).where('expiresAt', '<=', cutoff).limit(200).get();
    for (const c of snap.docs) {
        if (c.data().purged)
            continue;
        await db.recursiveDelete(c.ref.collection('messages'));
        await db.recursiveDelete(c.ref.collection('reads'));
        await bucket().deleteFiles({ prefix: `chat/${c.id}/` }).catch(() => undefined);
        await c.ref.update({ purged: true, lastMessage: null });
    }
    // Stale rate-limit docs
    const old = await db.collection('rateLimits').where('m300Start', '<', Date.now() - 24 * 3600_000).limit(300).get();
    await Promise.all(old.docs.map(d => d.ref.delete()));
});
//# sourceMappingURL=retention.js.map