import { createHash } from 'node:crypto';
import { db, FieldValue, IS_EMULATOR } from './shared.js';

/**
 * Pluggable image moderation. Swap `provider` to upgrade (Hive, Sightengine, Azure, a custom model...).
 * LIMITS: SafeSearch-style classifiers are a coarse first filter. They miss context, text-in-image abuse,
 * and adversarial content. They do NOT replace human review; the report flow is the second layer.
 */
export interface ModerationVerdict {
  allowed: boolean;
  provider: string;
  skipped?: boolean;
  labels: Record<string, string>;
  reason?: string;
}
export interface ModerationProvider {
  name: string;
  check(image: Buffer): Promise<ModerationVerdict>;
}

const RANK: Record<string, number> = { UNKNOWN: 0, VERY_UNLIKELY: 1, UNLIKELY: 2, POSSIBLE: 3, LIKELY: 4, VERY_LIKELY: 5 };
// Stricter than "LIKELY" for adult/violence; racy is only blocked at VERY_LIKELY to limit false positives.
const THRESHOLDS: Record<string, number> = { adult: RANK.POSSIBLE, violence: RANK.LIKELY, racy: RANK.VERY_LIKELY };

class VisionProvider implements ModerationProvider {
  name = 'google-vision-safesearch';
  async check(image: Buffer): Promise<ModerationVerdict> {
    const { ImageAnnotatorClient } = await import('@google-cloud/vision');
    const client = new ImageAnnotatorClient();
    const [res] = await client.safeSearchDetection({ image: { content: image } });
    const s = res.safeSearchAnnotation;
    if (!s) throw new Error('Vision returned no annotation');
    const labels: Record<string, string> = {
      adult: String(s.adult), violence: String(s.violence), racy: String(s.racy), medical: String(s.medical), spoof: String(s.spoof),
    };
    const hit = Object.entries(THRESHOLDS).find(([k, t]) => (RANK[labels[k]] ?? 0) >= t);
    return { allowed: !hit, provider: this.name, labels, reason: hit ? `${hit[0]} content` : undefined };
  }
}

/** Development stand-in: the emulator has no Vision API. Never active in production. */
class EmulatorPassthrough implements ModerationProvider {
  name = 'emulator-passthrough';
  async check(): Promise<ModerationVerdict> {
    return { allowed: true, skipped: true, provider: this.name, labels: {}, reason: 'NOT MODERATED (emulator)' };
  }
}

export function getProvider(): ModerationProvider {
  if (process.env.MODERATION_PROVIDER === 'vision') return new VisionProvider();
  if (IS_EMULATOR && process.env.MODERATION_PROVIDER !== 'vision') return new EmulatorPassthrough();
  // Production default: Vision. If it fails/unavailable, callers FAIL CLOSED.
  return new VisionProvider();
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export class ImageRejected extends Error {
  constructor(public publicMessage: string) { super(publicMessage); }
}

/**
 * Full gate. Throws ImageRejected (safe to show the sender) or a generic Error if the checker is down (fail closed).
 * Records every outcome in moderationLogs (admin-read only).
 */
export async function moderateImage(opts: { uid: string; context: 'chat' | 'avatar'; connectionId?: string; image: Buffer }): Promise<ModerationVerdict & { hash: string }> {
  const hash = sha256(opts.image);
  const log = (outcome: string, v?: ModerationVerdict) =>
    db.collection('moderationLogs').add({
      uid: opts.uid, context: opts.context, connectionId: opts.connectionId ?? null, hash, outcome,
      provider: v?.provider ?? null, labels: v?.labels ?? {}, reason: v?.reason ?? null, createdAt: FieldValue.serverTimestamp(),
    });

  const banned = await db.doc(`blockedImageHashes/${hash}`).get();
  if (banned.exists) {
    await log('rejected_known_hash');
    await strike(opts.uid, hash);
    throw new ImageRejected('This image was previously rejected by our safety checks and cannot be sent.');
  }

  let verdict: ModerationVerdict;
  try {
    verdict = await getProvider().check(opts.image);
  } catch (e) {
    await log('error_failed_closed');
    console.error('Image moderation unavailable, failing closed', e);
    throw new Error('MODERATION_UNAVAILABLE');
  }

  if (!verdict.allowed) {
    await log('rejected', verdict);
    await db.doc(`blockedImageHashes/${hash}`).set({ createdAt: FieldValue.serverTimestamp(), reason: verdict.reason });
    await strike(opts.uid, hash);
    throw new ImageRejected('This image was blocked by our safety checks and was not sent. Repeated attempts may lead to a suspension.');
  }
  await log(verdict.skipped ? 'skipped_dev' : 'allowed', verdict);
  return { ...verdict, hash };
}

/** 3 rejections in 24h -> automatic report for human review. */
async function strike(uid: string, hash: string) {
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const q = await db.collection('moderationLogs').where('uid', '==', uid).where('outcome', 'in', ['rejected', 'rejected_known_hash']).where('createdAt', '>=', since).count().get();
  if (q.data().count >= 3) {
    const id = `auto_${uid}_${new Date().toISOString().slice(0, 10)}`;
    const ref = db.doc(`reports/${id}`);
    if (!(await ref.get()).exists) {
      await ref.set({
        reporterId: 'system', reportedId: uid, category: 'inappropriate_image', reason: 'Automatic: 3+ images rejected by moderation in 24h',
        connectionId: null, messageId: null, evidence: { type: 'auto', hash }, status: 'pending', createdAt: FieldValue.serverTimestamp(), source: 'auto',
      });
    }
  }
}
