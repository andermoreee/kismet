/** Score from the public 10-bucket histogram (1-10, 11-20 … 91-100). Bayesian-shrunk toward 70 so one rating cannot define anyone. */
export const PRIOR = 70, PRIOR_STRENGTH = 6, PROVISIONAL_BELOW = 5;
export function scoreFromBuckets(d?: Record<string, number> | null) {
  const n = d?.n ?? 0;
  if (!d || n === 0) return { score: null as number | null, count: 0, provisional: true };
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (d['b' + i] ?? 0) * (i * 10 + 5.5);   // bucket midpoint
  const mean = sum / n;
  return { score: Math.round((PRIOR * PRIOR_STRENGTH + mean * n) / (PRIOR_STRENGTH + n)), count: n, provisional: n < PROVISIONAL_BELOW };
}
export const bucketOf = (score: number) => Math.floor((score - 1) / 10);
