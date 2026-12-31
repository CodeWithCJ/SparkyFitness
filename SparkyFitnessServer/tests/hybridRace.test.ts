import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compareSplits,
  hybridRaceParts,
  splitPartKind,
  targetDeltaSeconds,
  targetPartEnds,
  isHybridRaceShape,
} from '@workspace/shared';
import hybridRaceRepository from '../models/hybridRaceRepository.js';
import { findLastAttempt } from '../services/hybridRaceService.js';

vi.mock('../models/hybridRaceRepository.js', () => ({
  default: { getRecentSplitSessionSets: vi.fn() },
}));
vi.mock('../services/workoutProgramService.js', () => ({
  importWorkoutProgram: vi.fn(),
}));

describe('race templates', () => {
  it.each([
    ['full', 16],
    ['half', 8],
    ['single', 8],
  ] as const)('%s alternates runs and stations', (template, length) => {
    const parts = hybridRaceParts(template, 'men_open', 'row');
    expect(parts).toHaveLength(length);
    expect(
      isHybridRaceShape(
        parts.map((p) => splitPartKind(p.exercise.name, p.exercise.category))
      )
    ).toBe(true);
  });

  it('takes weights from the division', () => {
    const sled = (division: 'women_open' | 'men_pro') =>
      hybridRaceParts('full', division).find(
        (p) => p.exercise.key === 'sled_push'
      )?.set.weight;
    expect(sled('women_open')).toBe(102);
    expect(sled('men_pro')).toBe(202);
  });
});

describe('targets', () => {
  const kinds = ['run', 'station', 'run', 'station'] as const;

  it('spreads the goal like the last attempt', () => {
    expect(targetPartEnds(600, kinds, [100, 50, 100, 50])).toEqual([
      200, 300, 500, 600,
    ]);
  });

  it('gives the runs a little over half without one', () => {
    expect(targetPartEnds(1000, kinds)).toEqual([260, 500, 760, 1000]);
  });

  it('judges the last part, then the overrun of the current one', () => {
    const ends = [200, 300, 500, 600];
    expect(targetDeltaSeconds(ends, 0, 0, 50)).toBeNull();
    expect(targetDeltaSeconds(ends, 1, 190, 220)).toBe(-10);
    expect(targetDeltaSeconds(ends, 1, 190, 330)).toBe(30);
  });

  it('compares part by part', () => {
    expect(
      compareSplits([{ seconds: 90 }, { seconds: 70 }], [{ seconds: 100 }])
    ).toEqual([-10, null]);
  });
});

describe('findLastAttempt', () => {
  const at = (s: number) => new Date(1_700_000_000_000 + s * 1000);
  const row = (session: string, name: string, from: number, to: number) => ({
    session_id: session,
    entry_date: '2026-12-01',
    exercise_name: name,
    category: name === 'Run' ? 'cardio' : 'strength',
    started_at: at(from),
    completed_at: at(to),
  });

  beforeEach(() => {
    vi.mocked(hybridRaceRepository.getRecentSplitSessionSets).mockResolvedValue(
      [
        row('other', 'Run', 0, 10),
        row('unfinished', 'Run', 0, 10),
        { ...row('unfinished', 'Row', 10, 20), completed_at: null as never },
        row('match', 'Run', 0, 300),
        row('match', 'Row', 300, 500),
      ]
    );
  });

  it('takes the newest finished workout with the same parts', async () => {
    const { attempt } = await findLastAttempt('user', {
      partNames: ['Run', 'Row'],
    });
    expect(attempt?.totalSeconds).toBe(500);
    expect(attempt?.splits.map((s) => s.seconds)).toEqual([300, 200]);
  });

  it('answers null when nothing matches', async () => {
    await expect(
      findLastAttempt('user', { partNames: ['Row', 'Run'] })
    ).resolves.toEqual({ attempt: null });
  });
});
