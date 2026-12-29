// "What affects me": every worthwhile pair run through the Compare analysis, then
// filtered hard, so a chance finding is unlikely to be shown. Pure; ids and numbers only.

import { analyzeDays, daySides, valueAt, type DaySeries } from './analyze.ts';
import {
  COMPARE_METRICS,
  compareDisplayValue,
  isSleepMetric,
  type CompareMetricKey,
  type CompareMetricKind,
} from './metrics.ts';
import { mean } from './stats.ts';
import type { CompareQuestion } from './question.ts';
import { addDays } from '../utils/timezone.ts';

export const INSIGHT_OUTCOMES = [
  'timeAsleep',
  'sleepScore',
  'overnightHrv',
  'restingHeartRate',
  'mood',
  'energy',
] as const satisfies readonly CompareMetricKey[];
export type InsightOutcome = (typeof INSIGHT_OUTCOMES)[number];

/** The things tested besides the person's own routines. */
export const INSIGHT_METRIC_THINGS = [
  'caffeine',
  'alcohol',
  'meditated',
  'trainingLoad',
  'workoutMinutes',
  'steps',
  'protein',
  'bedtime',
] as const satisfies readonly CompareMetricKey[];
export type InsightMetricThing = (typeof INSIGHT_METRIC_THINGS)[number];

export const INSIGHT_MAX_ROUTINES = 10;
export const INSIGHT_MAX_FINDINGS = 5;
export const INSIGHT_MAX_NEEDED = 3;
/** The share of shown findings that may be chance (Benjamini-Hochberg). */
export const INSIGHT_FALSE_DISCOVERY_RATE = 0.1;
/** Fewest days in each half before a higher-against-lower difference is quoted. */
const MIN_HALF_DAYS = 5;

/** The smallest difference worth telling someone about, in the outcome's stored unit. */
export const INSIGHT_MIN_DIFFERENCE: Record<InsightOutcome, number> = {
  timeAsleep: 10 / 60, // hours
  sleepScore: 3,
  overnightHrv: 3,
  restingHeartRate: 2,
  mood: 5, // stored 10-100
  energy: 0.3,
};

export type InsightThing =
  | { kind: 'metric'; key: InsightMetricThing }
  | { kind: 'routine'; id: string; name: string };

/**
 * The one timing each pair is tested at, or null for a pair left out as obvious.
 * Trying several and keeping the best would manufacture findings. A daytime thing
 * goes with that night's sleep (sleep is dated by the wake day, so +1) and the
 * same day's mood and energy. Bedtime belongs to its own night.
 */
export function insightTiming(
  thing: InsightThing,
  outcome: InsightOutcome
): 0 | 1 | null {
  if (thing.kind === 'metric' && thing.key === 'bedtime') {
    // How long you slept, and a score built from it, follow from when you went to bed.
    return outcome === 'timeAsleep' || outcome === 'sleepScore' ? null : 0;
  }
  return isSleepMetric(outcome) ? 1 : 0;
}

export interface InsightGroup {
  count: number;
  /** The outcome's mean on these days, in its stored unit. */
  mean: number;
}

export interface InsightFinding {
  thing: InsightThing;
  outcome: InsightOutcome;
  timing: 0 | 1;
  /** `yesNo`: days with against days without. `halves`: the higher days against the lower. */
  split: 'yesNo' | 'halves';
  with: InsightGroup;
  without: InsightGroup;
  /** `with.mean - without.mean`, in the outcome's stored unit. */
  difference: number;
}

export interface InsightNeeded {
  thing: InsightThing;
  /** `days`: more days of data. `with` / `without`: more days of that side of a yes/no thing. */
  reason: 'days' | 'with' | 'without';
  more: number;
}

export interface Insights {
  /** Pairs that had enough data to be tested. */
  tested: number;
  findings: InsightFinding[];
  /** The things closest to being testable, for those with no testable pair yet. */
  needed: InsightNeeded[];
}

export interface InsightsInput {
  things: readonly { thing: InsightThing; values: DaySeries }[];
  outcomes: Partial<Record<InsightOutcome, DaySeries>>;
  /** The days a thing is read on; outcomes may reach one day past `end`. */
  start: string;
  end: string;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const half = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[half]!
    : (sorted[half - 1]! + sorted[half]!) / 2;
}

/** Which of the p-values survive Benjamini-Hochberg at the given false discovery rate. */
export function benjaminiHochberg(
  pValues: readonly number[],
  rate = INSIGHT_FALSE_DISCOVERY_RATE
): boolean[] {
  const sorted = [...pValues].sort((x, y) => x - y);
  let cutoff = -1;
  sorted.forEach((p, i) => {
    if (p <= ((i + 1) / sorted.length) * rate) cutoff = p;
  });
  return pValues.map((p) => p <= cutoff);
}

function thingId(thing: InsightThing): string {
  return thing.kind === 'routine' ? thing.id : thing.key;
}

function thingKind(thing: InsightThing): CompareMetricKind {
  return thing.kind === 'routine' ? 'binary' : COMPARE_METRICS[thing.key].kind;
}

export function findInsights(input: InsightsInput): Insights {
  const candidates: { finding: InsightFinding | null; p: number }[] = [];
  const needed: InsightNeeded[] = [];

  for (const { thing, values } of input.things) {
    let testable = false;
    let closest: InsightNeeded | null = null;
    for (const outcome of INSIGHT_OUTCOMES) {
      const timing = insightTiming(thing, outcome);
      const outcomeValues = input.outcomes[outcome];
      if (timing === null || !outcomeValues) continue;
      const pair = {
        a: { key: thingId(thing), kind: thingKind(thing), values },
        b: { key: outcome as string, values: outcomeValues },
        start: input.start,
        end: input.end,
      };
      const result = analyzeDays({ ...pair, timing });
      if (result.status === 'not_enough') {
        const shortfall = shortfallOf(thing, result);
        if (shortfall && (!closest || shortfall.more < closest.more)) {
          closest = shortfall;
        }
        continue;
      }
      testable = true;
      // Held to Compare's own answer too, so opening a finding never says "No".
      const passes =
        result.linked === true &&
        result.sign !== undefined &&
        result.checks.weekend !== 'mayBeWeekends' &&
        result.checks.direction !== 'strongerOtherWay';
      const groups = passes ? groupsOf(pair, timing, thingKind(thing)) : null;
      const finding: InsightFinding | null =
        groups &&
        isBigEnough(outcome, groups.with.mean - groups.without.mean) &&
        // The plain averages must point the way the tested link does.
        groups.with.mean > groups.without.mean === (result.sign === 'positive')
          ? {
              thing,
              outcome,
              timing,
              ...groups,
              difference: groups.with.mean - groups.without.mean,
            }
          : null;
      // Every tested pair counts towards the correction, shown or not.
      candidates.push({ finding, p: result.p ?? 1 });
    }
    if (!testable && closest) needed.push(closest);
  }

  const survives = benjaminiHochberg(candidates.map((c) => c.p));
  const findings = candidates
    .filter((_, i) => survives[i])
    .sort((x, y) => x.p - y.p)
    .flatMap((c) => (c.finding ? [c.finding] : []))
    .slice(0, INSIGHT_MAX_FINDINGS);

  return {
    tested: candidates.length,
    findings,
    needed: needed.sort((x, y) => x.more - y.more).slice(0, INSIGHT_MAX_NEEDED),
  };
}

function isBigEnough(outcome: InsightOutcome, difference: number): boolean {
  // A hair of slack so exactly 10 minutes counts despite float rounding.
  return Math.abs(difference) >= INSIGHT_MIN_DIFFERENCE[outcome] - 1e-9;
}

/** What a thing still needs for one pair; nothing when it has no data or never varies. */
function shortfallOf(
  thing: InsightThing,
  result: ReturnType<typeof analyzeDays<string>>
): InsightNeeded | null {
  const more = result.needed - result.n;
  switch (result.reason) {
    case 'fewYes':
      return result.n > 0 ? { thing, reason: 'with', more } : null;
    case 'fewNo':
      return { thing, reason: 'without', more };
    case 'tooFew':
      return result.n > 0 ? { thing, reason: 'days', more } : null;
    default:
      return null;
  }
}

/**
 * The outcome's plain means on the days the analysis paired: with against without
 * for a yes/no thing, else the thing's higher days against its lower ones.
 */
function groupsOf(
  pair: Parameters<typeof daySides<string>>[0],
  timing: 0 | 1,
  kind: CompareMetricKind
): Pick<InsightFinding, 'split' | 'with' | 'without'> | null {
  const sides = daySides(pair);
  const paired = sides.keys.flatMap((day) => {
    const outcomeDay = addDays(day, timing);
    const a = valueAt(sides.a.values, day);
    const b = valueAt(sides.b.values, outcomeDay);
    if (a === undefined || b === undefined) return [];
    return [
      {
        thing: valueAt(sides.a.raw, day)!,
        outcome: valueAt(sides.b.raw, outcomeDay)!,
      },
    ];
  });
  if (paired.length === 0) return null;

  let isHigh: (value: number) => boolean;
  if (kind === 'binary') {
    isHigh = (value) => value > 0;
  } else {
    const middle = median(paired.map((p) => p.thing));
    // Mostly-zero things have a median equal to their lowest or highest value.
    isHigh = paired.some((p) => p.thing > middle)
      ? (value) => value > middle
      : (value) => value >= middle;
  }
  const high = paired.filter((p) => isHigh(p.thing)).map((p) => p.outcome);
  const low = paired.filter((p) => !isHigh(p.thing)).map((p) => p.outcome);
  if (Math.min(high.length, low.length) < MIN_HALF_DAYS) return null;
  return {
    split: kind === 'binary' ? 'yesNo' : 'halves',
    with: { count: high.length, mean: mean(high) },
    without: { count: low.length, mean: mean(low) },
  };
}

/** The Compare question that gives a finding's answer; null for a routine, which Compare cannot name. */
export function insightQuestion(
  finding: Pick<InsightFinding, 'thing' | 'outcome' | 'timing'>
): CompareQuestion | null {
  if (finding.thing.kind === 'routine') return null;
  return {
    a: finding.thing.key,
    b: finding.outcome,
    choice: finding.timing === 1 ? 'nextDay' : 'sameDay',
  };
}

/** A difference as a person reads it, without its sign: time asleep in whole minutes, mood on 1-10. */
export function insightAmount(
  outcome: InsightOutcome,
  difference: number
): { value: number; digits: 0 | 1 } {
  const size = Math.abs(difference);
  if (outcome === 'timeAsleep') {
    return { value: Math.round(size * 60), digits: 0 };
  }
  return { value: compareDisplayValue(outcome, size), digits: 1 };
}
