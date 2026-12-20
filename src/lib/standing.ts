import type { Moderation } from './types';
/** Mirror of the rules' okStatus(): banned, or suspended with `until` still in the future. */
export function isRestricted(m: Moderation | null, now = Date.now()) {
  if (!m) return false;
  if (m.status === 'banned') return true;
  if (m.status === 'suspended') return !m.until || m.until.toMillis() > now;
  return false;
}
