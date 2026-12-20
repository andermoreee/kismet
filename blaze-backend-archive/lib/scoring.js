/**
 * Community score. Goals:
 *  - few ratings -> pulled toward a neutral prior (one hostile 1/100 cannot wreck a new account)
 *  - many ratings -> reflect reality; extremes are winsorised so a lone outlier loses leverage
 *  - ratings from unreliable raters (brand-new account, near-empty chat, serial 1-star giver) count less
 */
export const PRIOR_MEAN = 70;
export const PRIOR_WEIGHT = 6; // "pseudo-ratings" of the prior
export function raterWeight(c) {
    let w = 1;
    if (c.accountAgeHours < 72)
        w *= 0.5 + 0.5 * Math.max(0, c.accountAgeHours) / 72;
    // Rating someone you barely talked to (or who barely talked) is weak evidence.
    if (c.raterMessages < 3 || c.partnerMessages < 3)
        w *= 0.3;
    // Serial hostile raters: >=70% of last 10 scores <= 15, at least 5 given.
    const recent = c.raterRecentScores.slice(0, 10);
    if (recent.length >= 5 && recent.filter(s => s <= 15).length / recent.length >= 0.7)
        w *= 0.4;
    return Math.round(w * 1000) / 1000;
}
function winsorise(values) {
    if (values.length < 5)
        return values;
    const sorted = values.map(v => v.score).sort((a, b) => a - b);
    const k = Math.max(1, Math.floor(values.length * 0.1));
    const lo = sorted[k], hi = sorted[sorted.length - 1 - k];
    return values.map(v => ({ ...v, score: Math.min(hi, Math.max(lo, v.score)) }));
}
export function computeScore(ratings) {
    const clean = ratings.filter(r => Number.isFinite(r.score) && r.score >= 1 && r.score <= 100 && r.weight > 0);
    const adj = winsorise(clean);
    const wSum = adj.reduce((s, r) => s + r.weight, 0);
    const sum = adj.reduce((s, r) => s + r.score * r.weight, 0);
    const score = (PRIOR_MEAN * PRIOR_WEIGHT + sum) / (PRIOR_WEIGHT + wSum);
    return { score: Math.round(score), count: clean.length, provisional: wSum < 3 };
}
//# sourceMappingURL=scoring.js.map