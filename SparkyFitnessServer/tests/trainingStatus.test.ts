import { describe, expect, it } from 'vitest';
import {
  addDays,
  computeTrainingStatus,
  vo2MaxTrend,
  type FitnessFatiguePoint,
} from '@workspace/shared';

const TODAY = '2026-12-09';

/**
 * 60 days of curve, oldest first: fitness moves in a straight line from
 * `fitnessThen` (28 days ago and before) to `fitnessNow`, and today's fatigue
 * is set so form is `formNow`.
 */
function curve(
  fitnessThen: number,
  fitnessNow: number,
  formNow = 0
): FitnessFatiguePoint[] {
  return Array.from({ length: 60 }, (_, i) => {
    const daysAgo = 59 - i;
    const fitness =
      daysAgo >= 28
        ? fitnessThen
        : fitnessNow + ((fitnessThen - fitnessNow) * daysAgo) / 28;
    const form = daysAgo === 0 ? formNow : 0;
    return {
      day: addDays(TODAY, -daysAgo),
      load: 50,
      fitness,
      fatigue: fitness - form,
      form,
    };
  });
}

/** One VO2 max reading a day, `first` for the window's first half and `second` after. */
const vo2 = (first: number, second: number) =>
  Array.from({ length: 28 }, (_, i) => ({
    day: addDays(TODAY, -27 + i),
    value: i < 14 ? first : second,
  }));

describe('vo2MaxTrend', () => {
  it('compares the second half of four weeks with the first', () => {
    expect(vo2MaxTrend(vo2(50, 51), TODAY)).toEqual({ trend: 'up', change: 1 });
    expect(vo2MaxTrend(vo2(50, 50.3), TODAY)?.trend).toBe('flat');
    expect(vo2MaxTrend(vo2(50, 49), TODAY)?.trend).toBe('down');
  });

  it('needs a reading in each half', () => {
    expect(vo2MaxTrend(vo2(50, 51).slice(14), TODAY)).toBeNull();
    expect(vo2MaxTrend([], TODAY)).toBeNull();
  });
});

describe('computeTrainingStatus', () => {
  it('passes on no data and learning from the curve', () => {
    expect(computeTrainingStatus([], 'noData', []).status).toBe('noData');
    expect(computeTrainingStatus(curve(40, 40), 'learning', []).status).toBe(
      'learning'
    );
    // Under four weeks of curve to compare against.
    expect(
      computeTrainingStatus(curve(40, 40).slice(-20), 'neutral', []).status
    ).toBe('learning');
    expect(computeTrainingStatus(curve(0, 0), 'neutral', []).status).toBe(
      'noData'
    );
  });

  it('reads a steady four weeks as maintaining', () => {
    const result = computeTrainingStatus(curve(40, 41), 'neutral', []);
    expect(result).toEqual({
      status: 'maintaining',
      fitnessChangePercent: 3,
      vo2MaxChange: null,
      vo2MaxTrend: null,
    });
  });

  it('reads rising fitness as building, and productive once VO2 max rises too', () => {
    expect(computeTrainingStatus(curve(40, 46), 'neutral', []).status).toBe(
      'building'
    );
    const productive = computeTrainingStatus(
      curve(40, 46),
      'neutral',
      vo2(50, 51)
    );
    expect(productive.status).toBe('productive');
    expect(productive.vo2MaxChange).toBe(1);
    // Steady fitness with VO2 max rising is productive as well.
    expect(
      computeTrainingStatus(curve(40, 40), 'neutral', vo2(50, 51)).status
    ).toBe('productive');
  });

  it('reads falling VO2 max on steady training as unproductive', () => {
    expect(
      computeTrainingStatus(curve(40, 40), 'neutral', vo2(50, 49)).status
    ).toBe('unproductive');
  });

  it('reads a lighter week as recovery, before VO2 max is looked at', () => {
    expect(
      computeTrainingStatus(curve(40, 38, 6), 'fresh', vo2(50, 49)).status
    ).toBe('recovery');
  });

  it('reads fatigue well above fitness as high load', () => {
    expect(computeTrainingStatus(curve(40, 48, -20), 'tired', []).status).toBe(
      'highLoad'
    );
    // Tired but not that far over is still read from the trend.
    expect(computeTrainingStatus(curve(40, 48, -6), 'tired', []).status).toBe(
      'building'
    );
  });

  it('reads fitness down a quarter as detraining, whatever else holds', () => {
    const result = computeTrainingStatus(
      curve(40, 28, 8),
      'fresh',
      vo2(50, 52)
    );
    expect(result.status).toBe('detraining');
    expect(result.fitnessChangePercent).toBe(-30);
  });
});
