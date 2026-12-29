import { recoveryV4Score } from '@workspace/shared';

const normal = {
  hrvZ: 0,
  rhrZ: 0,
  sleepLoss: null,
  vitalLoss: 0,
  feelingDelta: 0,
};

describe('recoveryV4Score', () => {
  it('uses the signed heart deviations with weights 15 and 10', () => {
    expect(recoveryV4Score(normal)).toBe(50);
    expect(recoveryV4Score({ ...normal, hrvZ: 1, rhrZ: -1 })).toBe(55);
  });

  it('rounds the core before applying the prepared components', () => {
    expect(
      recoveryV4Score({
        ...normal,
        hrvZ: 0.03,
        sleepLoss: 1.2,
        vitalLoss: 0.3,
        feelingDelta: 0.8,
      })
    ).toBe(49);
    expect(recoveryV4Score({ ...normal, sleepLoss: 2.5 })).toBe(48);
  });

  it('only clamps the final score', () => {
    expect(
      recoveryV4Score({
        ...normal,
        hrvZ: 4,
        sleepLoss: 9,
        vitalLoss: 5,
      })
    ).toBe(96);
    expect(recoveryV4Score({ ...normal, hrvZ: 4 })).toBe(100);
    expect(recoveryV4Score({ ...normal, hrvZ: -4 })).toBe(0);
  });

  it('keeps invalid or overflowing inputs distinct from a zero score', () => {
    expect(recoveryV4Score({ ...normal, rhrZ: Number.NaN })).toBeNull();
    expect(recoveryV4Score({ ...normal, sleepLoss: Infinity })).toBeNull();
    expect(recoveryV4Score({ ...normal, hrvZ: Number.MAX_VALUE })).toBeNull();
  });
});
