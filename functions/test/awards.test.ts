import { describe, expect, it } from 'vitest';
import { AWARD_IDS, MAX_AWARD_METRICS, nextAwardVersion, requireAwardId, validateAwardMetrics } from '../src/awards.js';
import { AWARDS } from '../../src/lib/awards';

const metric = { id: 'robot_weight', label: 'Robot weight', current: ' 28 lbs ', target: '<30 lbs', achieved: true };

describe('award validation', () => {
  it('accepts exactly the awards the client lists', () => {
    expect([...AWARD_IDS].sort()).toEqual(AWARDS.map((award) => award.id).sort());
    expect(requireAwardId('reach')).toBe('reach');
    expect(() => requireAwardId('champion')).toThrow('Award is invalid.');
  });

  it('accepts every starter measure as the client sends it', () => {
    for (const award of AWARDS) {
      const metrics = award.starterMetrics.map((entry) => ({ ...entry, current: '', achieved: false }));
      expect(validateAwardMetrics(metrics)).toEqual(metrics);
    }
  });

  it('trims text, allows a slash and a blank result, and drops unknown fields', () => {
    expect(validateAwardMetrics([{ ...metric, extra: 1 }])).toEqual([{ ...metric, current: '28 lbs' }]);
    expect(validateAwardMetrics([{ ...metric, current: '15 / 15 pages' }])[0].current).toBe('15 / 15 pages');
    expect(validateAwardMetrics([{ ...metric, current: '', achieved: false }])[0].current).toBe('');
  });

  it('refuses a met target with no result, duplicates, a blank name and too many', () => {
    expect(() => validateAwardMetrics([{ ...metric, current: '' }])).toThrow('Enter a result');
    expect(() => validateAwardMetrics([metric, metric])).toThrow('own ID');
    expect(() => validateAwardMetrics([{ ...metric, label: ' ' }])).toThrow('Measure name');
    expect(() => validateAwardMetrics([{ ...metric, achieved: 'yes' }])).toThrow('yes or no');
    expect(() => validateAwardMetrics(Array.from({ length: MAX_AWARD_METRICS + 1 }, (_, i) => ({ ...metric, id: `m${i}` })))).toThrow('up to');
    expect(() => validateAwardMetrics(undefined)).toThrow('up to');
  });

  it('versions from nothing saved, and refuses a stale edit', () => {
    expect(nextAwardVersion(undefined, 0)).toBe(1);
    expect(nextAwardVersion(3, 3)).toBe(4);
    expect(() => nextAwardVersion(3, 2)).toThrow('changed while you were editing');
    expect(() => nextAwardVersion(1, 0)).toThrow('changed while you were editing');
    expect(() => nextAwardVersion(undefined, undefined)).toThrow('Expected version');
  });
});
