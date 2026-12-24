import { calculateScore } from './score.js';

describe('calculateScore', () => {
  it.each([
    [[], 100],
    [['PERSONAL_DATA'], 100], // only information
    [['AUTH_NOT_ENFORCED', 'TOKEN_EXPOSED', 'AUTH_CRASH'], 55],
    [['AUTH_CRASH', 'AUTH_CRASH'], 90], // on two endpoints
    [['CORS_ANY_WEBSITE', 'NO_HSTS'], 83], // about the whole API
    [Array<string>(5).fill('SECRET_EXPOSED'), 0],
    [['OLD_RULE'], 100], // we no longer have it
  ])('gives %j a score of %i', (rules, score) => {
    expect(calculateScore(rules)).toBe(score);
  });
});
