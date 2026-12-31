import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ onSnapshot: vi.fn(), where: vi.fn(), call: vi.fn() }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), limit: vi.fn(), query: vi.fn(), where: mocks.where, onSnapshot: mocks.onSnapshot }));
vi.mock('./callable', () => ({ call: mocks.call }));

import { AWARDS, AWARD_GROUPS, mergeAwards, parseAwardRecord, rebaseAward, subscribeTeamAwards, targetsMet, updateTeamAward } from './awards';

const reach = { awardId: 'reach', summary: 'Mentored two teams.', version: 3, metrics: [{ id: 'm1', label: 'Teams mentored', current: '2', target: '2', achieved: true }] };

describe('awards', () => {
  beforeEach(() => vi.clearAllMocks());

  it('puts every award in a listed group and ships no results with the starter measures', () => {
    expect(AWARDS).toHaveLength(9);
    for (const award of AWARDS) {
      expect(AWARD_GROUPS.map((group) => group.id)).toContain(award.group);
      expect(award.starterMetrics.every((metric) => !('current' in metric))).toBe(true);
    }
  });

  it('uses the saved record where there is one and starter measures elsewhere', () => {
    const merged = mergeAwards([reach]);
    expect(merged.map((award) => award.id)).toEqual(AWARDS.map((award) => award.id));
    expect(merged.find((award) => award.id === 'reach')).toMatchObject({ summary: reach.summary, version: 3, metrics: reach.metrics });
    const think = merged.find((award) => award.id === 'think');
    expect(think?.version).toBe(0);
    expect(think?.metrics.every((metric) => metric.current === '' && !metric.achieved)).toBe(true);
  });

  it('keeps a saved award with every measure removed empty', () => {
    expect(mergeAwards([{ ...reach, metrics: [] }]).find((award) => award.id === 'reach')?.metrics).toEqual([]);
  });

  it('counts targets from the measures', () => {
    expect(targetsMet([{ metrics: [{ ...reach.metrics[0] }, { ...reach.metrics[0], id: 'm2', achieved: false }] }])).toEqual({ met: 1, total: 2 });
    expect(targetsMet([])).toEqual({ met: 0, total: 0 });
  });

  it('survives malformed records', () => {
    expect(parseAwardRecord({ awardId: 'reach', metrics: [null, { id: 'x', achieved: 'yes' }] })).toEqual({
      awardId: 'reach', summary: '', version: 0, metrics: [{ id: 'x', label: '', current: '', target: '', achieved: false }]
    });
    expect(parseAwardRecord({}).metrics).toEqual([]);
  });

  it('moves a draft onto a newer save without losing either person\'s work', () => {
    const measure = (id: string, current = '') => ({ id, label: id, current, target: '5', achieved: false });
    const base = { summary: 'Old', metrics: [measure('a'), measure('b'), measure('c'), measure('d'), measure('e')] };
    const draft = { summary: 'Old', metrics: [measure('a', '1'), measure('b'), measure('d', '4'), measure('e'), measure('mine', '7')] };
    const latest = { summary: 'New', metrics: [{ ...measure('a', '9'), target: '6' }, measure('b', '2'), measure('c'), measure('theirs', '8')] };
    const next = rebaseAward(base, draft, latest);
    expect(next.summary).toBe('New');
    // a: both edited the result, so the draft's stays; c: removed here; d: removed there but edited here; e: removed there.
    expect(next.metrics.map(({ id, current, target }) => [id, current, target])).toEqual([
      ['a', '1', '6'], ['b', '2', '5'], ['theirs', '8', '5'], ['d', '4', '5'], ['mine', '7', '5']
    ]);
  });

  it('does not keep a target met when the merged result is blank', () => {
    const met = { id: 'a', label: 'A', current: '1', target: '1', achieved: true };
    const blank = { ...met, current: '', achieved: false };
    expect(rebaseAward({ summary: '', metrics: [met] }, { summary: '', metrics: [blank] }, { summary: '', metrics: [{ ...met, label: 'B' }] }).metrics)
      .toEqual([{ ...blank, label: 'B' }]);
  });

  it('subscribes to one team and writes through the callable', () => {
    const onNext = vi.fn();
    mocks.onSnapshot.mockImplementation((_query, next) => { next({ docs: [{ data: () => reach }] }); return () => undefined; });
    subscribeTeamAwards({} as never, 'team-1', onNext, vi.fn());
    expect(mocks.where).toHaveBeenCalledWith('teamId', '==', 'team-1');
    expect(onNext.mock.calls[0][0]).toHaveLength(9);
    const input = { teamId: 'team-1', awardId: 'reach' as const, operationId: 'op', expectedVersion: 3, summary: '', metrics: [] };
    void updateTeamAward(input);
    expect(mocks.call).toHaveBeenCalledWith('updateTeamAward', input);
  });
});
