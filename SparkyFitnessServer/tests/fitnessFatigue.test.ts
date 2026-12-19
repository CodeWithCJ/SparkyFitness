import { describe, expect, it } from 'vitest';
import {
  BAND_MIN_NIGHTS,
  MIN_BASELINE_NIGHTS,
  MIN_RECENT_NIGHTS,
  baselineStats,
  type ReadinessVitalInput,
  type ReadinessWarningInput,
  computeFitnessFatigue,
  computeReadiness,
  WARMUP_DAYS,
  percentMaxFloors,
  type LoadSession,
} from '@workspace/shared';

const TODAY = '2026-10-13';
const day = (offset: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const run = (offset: number, minutes: number, hr: number | null = 150) => ({
  day: day(offset),
  durationMinutes: minutes,
  avgHeartRate: hr,
});
// Steady training: 40 minutes at a moderate effort every second day.
const steady = (from: number, to: number): LoadSession[] =>
  Array.from({ length: Math.floor((to - from) / 2) + 1 }, (_, i) =>
    run(from + i * 2, 40)
  );

describe('computeFitnessFatigue', () => {
  it('has no curve without sessions', () => {
    const result = computeFitnessFatigue([], TODAY);
    expect(result).toEqual({ points: [], today: null, status: 'noData' });
  });

  it('covers every day up to today, oldest first', () => {
    const { points } = computeFitnessFatigue(
      [run(-3, 30)],
      TODAY,
      percentMaxFloors(190),
      30
    );
    expect(points).toHaveLength(30);
    expect(points[0]?.day).toBe(day(-29));
    expect(points[29]?.day).toBe(TODAY);
  });

  it('is still learning in the first three weeks', () => {
    const result = computeFitnessFatigue(
      steady(-10, 0),
      TODAY,
      percentMaxFloors(190)
    );
    expect(result.status).toBe('learning');
  });

  it('is tired after a hard block on top of an easy base', () => {
    const base = steady(-80, -8);
    const block = [-6, -5, -4, -3, -2, -1, 0].map((d) => run(d, 90, 175));
    const result = computeFitnessFatigue(
      [...base, ...block],
      TODAY,
      percentMaxFloors(190)
    );
    expect(result.status).toBe('tired');
    expect(result.today!.form).toBeLessThan(0);
    expect(result.today!.fatigue).toBeGreaterThan(result.today!.fitness);
  });

  it('is fresh after a week of rest following a steady block', () => {
    const result = computeFitnessFatigue(
      steady(-80, -8),
      TODAY,
      percentMaxFloors(190)
    );
    expect(result.status).toBe('fresh');
    expect(result.today!.form).toBeGreaterThan(0);
  });

  it('lets fatigue fall faster than fitness once training stops', () => {
    const { points } = computeFitnessFatigue(
      steady(-80, -8),
      TODAY,
      percentMaxFloors(190)
    );
    const stop = points.find((p) => p.day === day(-8))!;
    const now = points[points.length - 1]!;
    expect(now.fatigue / stop.fatigue).toBeLessThan(now.fitness / stop.fitness);
  });

  it('ignores sessions outside the window', () => {
    const result = computeFitnessFatigue([run(-200, 60), run(5, 60)], TODAY);
    expect(result.status).toBe('noData');
  });
});

describe('computeReadiness', () => {
  const fresh = computeFitnessFatigue(
    steady(-80, -8),
    TODAY,
    percentMaxFloors(190)
  );
  const learningCurve = computeFitnessFatigue(
    steady(-10, 0),
    TODAY,
    percentMaxFloors(190)
  );
  const vital = (
    current: number,
    baseline: number,
    spread: number,
    extra: Partial<ReadinessVitalInput> = {}
  ): ReadinessVitalInput => ({
    current,
    baseline,
    spread,
    nights: 40,
    recentNights: 7,
    lastNight: current,
    ...extra,
  });
  const usualHrv = vital(60, 60, 0.1);
  const usualRhr = vital(52, 52, 2);

  it('has no score without any data', () => {
    const result = computeReadiness({ fitnessFatigue: learningCurve });
    expect(result).toMatchObject({ score: null, level: 'noData' });
  });

  it('has no score from sleep alone: recovery needs a watch measure', () => {
    const result = computeReadiness({ fitnessFatigue: fresh, sleepHours: 8 });
    expect(result.score).toBeNull();
    expect(result.level).toBe('noData');
    expect(result.factors).toEqual({ sleep: 97 });
  });

  it('never weights training form', () => {
    const result = computeReadiness({
      fitnessFatigue: fresh,
      hrv: usualHrv,
    });
    expect(result.factors.form).toBeUndefined();
    expect(result.score).toBe(100);
  });

  it('weights HRV 0.45, resting heart rate 0.30 and sleep 0.25', () => {
    // HRV 2 SD below the usual scores 0, the rest 100.
    const result = computeReadiness({
      fitnessFatigue: fresh,
      sleepHours: 8.25,
      hrv: vital(60 * Math.exp(-0.2), 60, 0.1),
      restingHeartRate: usualRhr,
    });
    expect(result.factors).toEqual({
      hrv: 0,
      restingHeartRate: 100,
      sleep: 100,
    });
    // 55 weighted, below the warning cap anyway.
    expect(result.score).toBe(55);
    expect(result.weakest).toBe('hrv');
  });

  it('scores HRV inside the usual range as 100 and gives the range', () => {
    const result = computeReadiness({
      fitnessFatigue: fresh,
      hrv: vital(57.5, 60, 0.1, { lastNight: 52 }),
    });
    expect(result.factors.hrv).toBe(100);
    expect(result.vitals?.hrv).toEqual({
      current: 57.5,
      baseline: 60,
      nights: 40,
      recentNights: 7,
      lastNight: 52,
      usualLow: 57.1,
      usualHigh: 63.1,
    });
  });

  it('falls toward 0 at two standard deviations below the usual', () => {
    // ln(50/60) / 0.1 = -1.82 SD: (2 - 1.82) / 1.5 of the way.
    const result = computeReadiness({
      fitnessFatigue: fresh,
      hrv: vital(50, 60, 0.1),
    });
    expect(result.factors.hrv).toBe(12);
    expect(result.score).toBeLessThanOrEqual(69);
  });

  it('notes an HRV above the usual without penalising it', () => {
    const result = computeReadiness({
      fitnessFatigue: fresh,
      hrv: vital(70, 60, 0.1),
    });
    expect(result.factors.hrv).toBe(100);
    expect(result.vitals?.hrv?.aboveUsual).toBe(true);
  });

  it('does not flag a very steady person for noise', () => {
    // The spread is floored at 0.05 ln: 57 is -1.03 SD, not -5 SD.
    const result = computeReadiness({
      fitnessFatigue: fresh,
      hrv: vital(57, 60, 0.01),
    });
    expect(result.factors.hrv).toBe(65);
  });

  it('judges resting heart rate against its usual range, floored at 2 bpm', () => {
    const rhr = (current: number, spread = 2) =>
      computeReadiness({
        fitnessFatigue: fresh,
        restingHeartRate: vital(current, 52, spread),
      });
    expect(rhr(53).factors.restingHeartRate).toBe(100);
    // Below the usual is noted, never penalised.
    expect(rhr(48).factors.restingHeartRate).toBe(100);
    expect(rhr(48).vitals?.restingHeartRate?.belowUsual).toBe(true);
    // 1.5 SD above: a third of the way, and a warning that caps the score.
    const raised = rhr(55);
    expect(raised.factors.restingHeartRate).toBe(33);
    expect(raised.score).toBe(33);
    // A 0.5 bpm spread is below what a wearable can measure: floored to 2.
    expect(rhr(53, 0.5).factors.restingHeartRate).toBe(100);
  });

  describe('learning', () => {
    it('waits for the baseline before scoring against it', () => {
      const result = computeReadiness({
        fitnessFatigue: fresh,
        hrv: vital(40, 60, 0.1, { nights: BAND_MIN_NIGHTS - 1 }),
      });
      expect(result.factors.hrv).toBeUndefined();
      expect(result.learning).toEqual(['hrv']);
      expect(result.score).toBeNull();
      expect(result.vitals?.hrv).toMatchObject({ current: 40, baseline: 60 });
    });

    it('needs three of the last seven nights', () => {
      const result = computeReadiness({
        fitnessFatigue: fresh,
        hrv: vital(40, 60, 0.1, { recentNights: MIN_RECENT_NIGHTS - 1 }),
        restingHeartRate: usualRhr,
      });
      expect(result.factors.hrv).toBeUndefined();
      expect(result.learning).toEqual(['hrv']);
      expect(result.score).toBe(100);
    });

    it('shows no numbers for a baseline under five nights, but says it is learning', () => {
      // A new watch: recent nights, too few before them to show a usual.
      const result = computeReadiness({
        fitnessFatigue: fresh,
        hrv: vital(40, 60, 0.1, { nights: MIN_BASELINE_NIGHTS - 1 }),
        restingHeartRate: vital(55, 55, 2, { nights: 0 }),
        sleepHours: 7.5,
      });
      expect(result.vitals).toBeUndefined();
      expect(result.learning).toEqual(['restingHeartRate', 'hrv']);
      expect(result.score).toBeNull();
      expect(result.factors).toEqual({ sleep: expect.any(Number) });
    });

    it('is not learning a measure with no recent night', () => {
      const result = computeReadiness({
        fitnessFatigue: fresh,
        hrv: vital(40, 60, 0.1, { nights: 2, recentNights: 0 }),
      });
      expect(result.learning).toBeUndefined();
    });
  });

  it('flags the overreaching pattern: HRV up, resting HR down, training heavy', () => {
    const tired = computeFitnessFatigue(
      [
        ...steady(-80, -15),
        ...Array.from({ length: 7 }, (_, i) => run(-i, 120)),
      ],
      TODAY,
      percentMaxFloors(190)
    );
    expect(tired.status).toBe('tired');
    const result = computeReadiness({
      fitnessFatigue: tired,
      hrv: vital(75, 60, 0.1),
      restingHeartRate: vital(47, 52, 2),
    });
    expect(result.overreachingPattern).toBe(true);
    expect(
      computeReadiness({
        fitnessFatigue: fresh,
        hrv: vital(75, 60, 0.1),
        restingHeartRate: vital(47, 52, 2),
      }).overreachingPattern
    ).toBeUndefined();
  });

  describe('respiration and skin temperature', () => {
    const warn = (
      key: 'respiration' | 'skinTemperature',
      reading: ReadinessWarningInput
    ) =>
      computeReadiness({
        fitnessFatigue: fresh,
        hrv: usualHrv,
        [key]: reading,
      });

    it('caps the score when respiration is well above the usual', () => {
      const result = warn('respiration', {
        current: 18,
        baseline: 14,
        spread: 0.5,
        nights: 30,
      });
      expect(result.warnings).toEqual(['respiration']);
      expect(result.score).toBe(69);
      expect(result.vitals?.respiration).toMatchObject({
        current: 18,
        baseline: 14,
        aboveUsual: true,
      });
      // It warns but is never a weighted factor.
      expect(Object.keys(result.factors)).not.toContain('respiration');
    });

    it('needs a real rise, not one breath of noise', () => {
      const result = warn('respiration', {
        current: 14.8,
        baseline: 14,
        spread: 0.3,
        nights: 30,
      });
      expect(result.warnings).toBeUndefined();
      expect(result.score).toBe(100);
    });

    it('caps on skin temperature only after two raised nights', () => {
      const night = (previous: number | null) =>
        warn('skinTemperature', {
          current: 0.6,
          baseline: 0,
          spread: 0.1,
          nights: 30,
          previous,
        });
      expect(night(0.1).warnings).toBeUndefined();
      expect(night(null).warnings).toBeUndefined();
      expect(night(0.5).warnings).toEqual(['skinTemperature']);
      expect(night(0.5).level).toBe('moderate');
    });

    it('ignores both until the baseline has enough nights', () => {
      const result = warn('respiration', {
        current: 20,
        baseline: 14,
        spread: 0.5,
        nights: BAND_MIN_NIGHTS - 1,
      });
      expect(result.warnings).toBeUndefined();
      expect(result.vitals?.respiration).toBeUndefined();
    });
  });

  it('respects a custom sleep need', () => {
    const result = computeReadiness({
      fitnessFatigue: learningCurve,
      sleepHours: 6,
      sleepNeedHours: 6,
      hrv: usualHrv,
    });
    expect(result.factors.sleep).toBe(100);
  });
});

describe('baselineStats', () => {
  it('gives the median, sample spread and count of finite values', () => {
    expect(baselineStats([1, 2, 3, 4, Number.NaN])).toEqual({
      median: 2.5,
      spread: Math.sqrt(5 / 3),
      nights: 4,
    });
    expect(baselineStats([7])).toEqual({ median: 7, spread: null, nights: 1 });
    expect(baselineStats([])).toBeNull();
  });
});

describe('computeFitnessFatigue warm-up', () => {
  it('starts an established trainer near steady state, not at zero', () => {
    // The same load every day, so fitness and fatigue both converge to it.
    const history = Array.from({ length: 90 + WARMUP_DAYS }, (_, i) =>
      run(-i, 40)
    );
    const { points, today } = computeFitnessFatigue(history, TODAY);
    expect(points).toHaveLength(90);
    expect(points[0]?.fitness).toBeGreaterThan(0);
    // Form is within 5% of fitness, not the ~-12% a zero start would leave.
    expect(Math.abs((today?.form ?? 99) / (today?.fitness ?? 1))).toBeLessThan(
      0.05
    );
  });
});
