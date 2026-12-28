import { describe, expect, it } from 'vitest';
import {
  applyHeartRateTargets,
  findProgram,
  planMinutes,
  programActivity,
  programOutline,
  rideStepWatts,
  rideStepZone,
  RUN_PROGRAMS,
} from '@workspace/shared';

const rides = ['startRiding', 'buildEndurance'];
const longest = (id: string) =>
  Math.max(...findProgram(id)!.workouts.map((w) => planMinutes(w.plan)));

describe('ride programs', () => {
  it('are eight weeks of three rides with no pace and no power', () => {
    for (const id of rides) {
      const program = findProgram(id)!;
      expect(programActivity(id)).toBe('ride');
      expect(program.weeks).toBe(8);
      expect(program.workoutsPerWeek).toBe(3);
      expect(program.workouts).toHaveLength(24);
      expect(
        program.workouts.every((w) => w.plan.steps.every((s) => !s.pace))
      ).toBe(true);
    }
  });

  it('reach one and two hours at the longest', () => {
    expect(longest('startRiding')).toBe(60);
    expect(longest('buildEndurance')).toBe(120);
  });

  it('count easy riding in the minutes they quote', () => {
    const outline = programOutline(findProgram('startRiding')!);
    expect(outline.firstWeek.every((minutes) => minutes > 0)).toBe(true);
  });

  it('are the only rides among the built-in programs', () => {
    expect(
      RUN_PROGRAMS.filter((p) => p.activity === 'ride').map((p) => p.id)
    ).toEqual(rides);
  });

  it('hold easy riding to zone 2 and nothing harder', () => {
    const plan = findProgram('startRiding')!.workouts[0]!.plan;
    const held = applyHeartRateTargets(plan, {
      work: { minBpm: 150, maxBpm: 165 },
      zone2: { minBpm: 115, maxBpm: 135 },
    });
    const easy = held.steps.find((s) => s.effort === 'zone2')!;
    expect(easy.heartRate).toEqual({ minBpm: 115, maxBpm: 135 });
  });

  it('give each step a zone, and watts for a threshold', () => {
    expect(rideStepZone({ kind: 'warmup' })).toBe(1);
    expect(rideStepZone({ kind: 'recovery', effort: 'zone2' })).toBe(2);
    expect(rideStepZone({ kind: 'work', effort: 'tempo' })).toBe(3);
    expect(rideStepZone({ kind: 'work' })).toBe(4);
    expect(rideStepWatts({ kind: 'recovery', effort: 'zone2' }, 200)).toEqual({
      minWatts: 112,
      maxWatts: 151,
    });
  });
});
