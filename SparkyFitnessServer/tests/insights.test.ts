import { describe, expect, it } from 'vitest';
import {
  addDays,
  analyzeDays,
  benjaminiHochberg,
  dayOfWeek,
  daysInRange,
  findInsights,
  INSIGHT_OUTCOMES,
  insightTiming,
  type DaySeries,
  type InsightsInput,
  type InsightThing,
} from '@workspace/shared';

const START = '2026-07-01';
const END = '2026-09-28'; // 90 days
const DAYS = daysInRange(addDays(START, -22), addDays(END, 1));

/** A small seeded generator, so the random data is the same on every run. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(random: () => number): number {
  return (
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
  );
}

function series(valueOf: (day: string) => number): DaySeries {
  const out: DaySeries = {};
  for (const day of DAYS) out[day] = valueOf(day);
  return out;
}

const routine = (id: string): InsightThing => ({
  kind: 'routine',
  id,
  name: id,
});
const metric = (
  key: Extract<InsightThing, { kind: 'metric' }>['key']
): InsightThing => ({ kind: 'metric', key });

const input = (
  things: InsightsInput['things'],
  outcomes: InsightsInput['outcomes']
): InsightsInput => ({ things, outcomes, start: START, end: END });

/** A yes/no thing and a sleep outcome that is `effect` hours longer the night after. */
function planted(seed: number, effect: number) {
  const random = seeded(seed);
  const done = series(() => (random() < 0.5 ? 1 : 0));
  const asleep = series(
    (day) => 7 + effect * (done[addDays(day, -1)] ?? 0) + 0.3 * normal(random)
  );
  return { done, asleep };
}

describe('insightTiming', () => {
  it('pairs daytime things with that night and the same day', () => {
    expect(insightTiming(metric('caffeine'), 'timeAsleep')).toBe(1);
    expect(insightTiming(metric('caffeine'), 'restingHeartRate')).toBe(1);
    expect(insightTiming(metric('caffeine'), 'mood')).toBe(0);
    expect(insightTiming(routine('r'), 'energy')).toBe(0);
  });

  it('pairs bedtime with its own night and leaves out the obvious pairs', () => {
    expect(insightTiming(metric('bedtime'), 'overnightHrv')).toBe(0);
    expect(insightTiming(metric('bedtime'), 'timeAsleep')).toBeNull();
    expect(insightTiming(metric('bedtime'), 'sleepScore')).toBeNull();
  });
});

describe('benjaminiHochberg', () => {
  it('keeps everything up to the largest p under its own limit', () => {
    // Limits at 10% over four: 0.025, 0.05, 0.075, 0.1.
    expect(benjaminiHochberg([0.04, 0.001, 0.5, 0.07])).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(benjaminiHochberg([0.04, 0.5])).toEqual([true, false]);
    expect(benjaminiHochberg([0.2, 0.3])).toEqual([false, false]);
  });
});

describe('findInsights', () => {
  it('shows a finding in at most about 10% of random data sets', () => {
    const SETS = 200;
    let withFindings = 0;
    for (let set = 0; set < SETS; set++) {
      const random = seeded(1000 + set);
      const yesNo = () => series(() => (random() < 0.5 ? 1 : 0));
      const amount = (mean: number, spread: number) =>
        series(() => mean + spread * normal(random));
      const result = findInsights(
        input(
          [
            { thing: routine('a'), values: yesNo() },
            { thing: routine('b'), values: yesNo() },
            { thing: routine('c'), values: yesNo() },
            { thing: metric('caffeine'), values: amount(200, 60) },
            { thing: metric('steps'), values: amount(8000, 2000) },
            { thing: metric('protein'), values: amount(100, 25) },
          ],
          {
            timeAsleep: amount(7, 0.8),
            sleepScore: amount(75, 8),
            overnightHrv: amount(50, 10),
            restingHeartRate: amount(58, 4),
            mood: amount(65, 15),
            energy: amount(3, 0.8),
          }
        )
      );
      expect(result.tested).toBe(36);
      if (result.findings.length > 0) withFindings++;
    }
    expect(withFindings / SETS).toBeLessThanOrEqual(0.12);
  }, 60_000);

  it('finds a planted 30 minute effect with the right sign and counts', () => {
    const { done, asleep } = planted(7, 0.5);
    const result = findInsights(
      input([{ thing: routine('stretch'), values: done }], {
        timeAsleep: asleep,
      })
    );

    expect(result.tested).toBe(1);
    expect(result.findings).toHaveLength(1);
    const [finding] = result.findings;
    expect(finding.outcome).toBe('timeAsleep');
    expect(finding.timing).toBe(1);
    expect(finding.split).toBe('yesNo');
    expect(finding.difference * 60).toBeGreaterThan(20);
    expect(finding.difference * 60).toBeLessThan(40);

    // The same counts as opening it in Compare.
    const compare = analyzeDays({
      a: { key: 'stretch', kind: 'binary', values: done },
      b: { key: 'timeAsleep', values: asleep },
      timing: 1,
      start: START,
      end: END,
    });
    expect(finding.with.count).toBe(compare.binary?.yesCount);
    expect(finding.without.count).toBe(compare.binary?.noCount);
    expect(finding.with.mean).toBeCloseTo(compare.binary!.yesMean);
    expect(finding.without.mean).toBeCloseTo(compare.binary!.noMean);
  });

  it('splits an amount into its higher and lower days', () => {
    const random = seeded(11);
    const caffeine = series(() => 200 + 80 * normal(random));
    const asleep = series(
      (day) =>
        7 -
        (0.5 * (caffeine[addDays(day, -1)]! - 200)) / 80 +
        0.2 * normal(random)
    );
    const [finding] = findInsights(
      input([{ thing: metric('caffeine'), values: caffeine }], {
        timeAsleep: asleep,
      })
    ).findings;

    expect(finding.split).toBe('halves');
    expect(finding.difference).toBeLessThan(0);
    expect(finding.with.count + finding.without.count).toBe(90);
  });

  it('hides a real link too small to matter', () => {
    const random = seeded(5);
    const done = series(() => (random() < 0.5 ? 1 : 0));
    const asleep = series(
      (day) => 7 + (5 / 60) * (done[addDays(day, -1)] ?? 0)
    );
    const result = findInsights(
      input([{ thing: routine('r'), values: done }], { timeAsleep: asleep })
    );
    expect(result.tested).toBe(1);
    expect(result.findings).toEqual([]);
  });

  it('hides a link that is only weekends', () => {
    const random = seeded(3);
    const weekend = (day: string) =>
      dayOfWeek(day) === 0 || dayOfWeek(day) === 6;
    const done = series((day) =>
      random() < (weekend(day) ? 0.85 : 0.15) ? 1 : 0
    );
    const asleep = series(
      (day) => 7 + (weekend(addDays(day, -1)) ? 1 : 0) + 0.25 * normal(random)
    );
    const linked = analyzeDays({
      a: { key: 'r', kind: 'binary', values: done },
      b: { key: 'timeAsleep', values: asleep },
      timing: 1,
      start: START,
      end: END,
    });
    expect(linked.linked).toBe(true);
    expect(linked.checks.weekend).toBe('mayBeWeekends');

    const result = findInsights(
      input([{ thing: routine('r'), values: done }], { timeAsleep: asleep })
    );
    expect(result.findings).toEqual([]);
  });

  it('asks for the days still needed when there are only 4 without', () => {
    const random = seeded(2);
    const without = new Set([10, 30, 50, 70].map((i) => addDays(START, i)));
    const done = series((day) => (without.has(day) ? 0 : 1));
    const result = findInsights(
      input(
        [{ thing: routine('r'), values: done }],
        Object.fromEntries(
          INSIGHT_OUTCOMES.map((key) => [key, series(() => normal(random))])
        )
      )
    );

    expect(result.tested).toBe(0);
    expect(result.findings).toEqual([]);
    expect(result.needed).toEqual([
      { thing: routine('r'), reason: 'without', more: 1 },
    ]);
  });
});
