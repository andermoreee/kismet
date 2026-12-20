import { describe, expect, it } from 'vitest';
import { computeScore, raterWeight } from './scoring.js';
const ctx = { accountAgeHours: 500, raterMessages: 20, partnerMessages: 20, raterRecentScores: [] };
describe('computeScore', () => {
    it('no ratings -> neutral prior', () => expect(computeScore([]).score).toBe(70));
    it('a single hostile 1 cannot wreck a score', () => expect(computeScore([{ score: 1, weight: 1 }]).score).toBeGreaterThanOrEqual(58));
    it('many consistent ratings converge', () => expect(computeScore(Array(40).fill({ score: 90, weight: 1 })).score).toBeGreaterThanOrEqual(87));
    it('one outlier among many is winsorised', () => {
        const base = Array(19).fill({ score: 85, weight: 1 });
        expect(computeScore([...base, { score: 1, weight: 1 }]).score).toBeGreaterThanOrEqual(82);
    });
    it('is provisional until enough weight', () => expect(computeScore([{ score: 80, weight: 1 }]).provisional).toBe(true));
    it('ignores invalid scores', () => expect(computeScore([{ score: 0, weight: 1 }, { score: 101, weight: 1 }, { score: NaN, weight: 1 }]).count).toBe(0));
});
describe('raterWeight', () => {
    it('full weight for established, engaged raters', () => expect(raterWeight(ctx)).toBe(1));
    it('brand-new accounts count less', () => expect(raterWeight({ ...ctx, accountAgeHours: 1 })).toBeLessThan(0.55));
    it('rating a barely-spoken-to person counts less', () => expect(raterWeight({ ...ctx, partnerMessages: 0 })).toBeLessThan(0.4));
    it('serial 1-star givers are down-weighted', () => expect(raterWeight({ ...ctx, raterRecentScores: [1, 2, 1, 5, 1, 3, 90] })).toBeLessThan(0.5));
});
//# sourceMappingURL=scoring.test.js.map