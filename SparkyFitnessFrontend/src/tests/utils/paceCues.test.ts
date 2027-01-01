import { createPaceCoach, type JointReadingsSnapshot } from '@workspace/shared';

const guide = {
  range: { low: 40, high: 160 },
  repMs: 2000,
  sideRule: 'together' as const,
};

function at(timeMs: number, count: number, range = 120): JointReadingsSnapshot {
  return {
    timeMs,
    speed: 0,
    bend: 0,
    readings: [],
    reps: Array.from({ length: count }, (_, i) => ({
      rep: i + 1,
      range,
      bendingMs: 0,
      straighteningMs: 0,
      heldMs: 0,
      peakSpeed: null,
      averageSpeed: null,
      speedVsFirst: null,
    })),
  };
}

describe('pace cues', () => {
  it('compares each rep with the saved guide', () => {
    const coach = createPaceCoach(guide);
    expect(coach.update(at(2000, 1), 0)).toBeNull();
    expect(coach.update(at(4000, 2), 0)).toBeNull();
    expect(coach.update(at(5000, 3), 0)).toBe('slower');
    expect(coach.update(at(9000, 4), 0)).toBe('faster');
    expect(coach.update(at(11000, 5, 60), 0)).toBe('further');
  });

  it('says to go further when a rep was too small to count', () => {
    const coach = createPaceCoach(guide);
    expect(coach.update(at(1000, 0), 1)).toBe('further');
    expect(coach.update(at(1100, 0), 1)).toBeNull();
  });

  it('does not take a rest for a slow rep', () => {
    const coach = createPaceCoach(guide);
    coach.update(at(2000, 1), 0);
    expect(coach.update(at(20000, 2), 0)).toBeNull();
  });

  it('leaves range alone when each side moves on its own', () => {
    const coach = createPaceCoach({ ...guide, sideRule: 'eachSide' });
    expect(coach.update(at(2000, 1, 60), 0)).toBeNull();
  });
});
