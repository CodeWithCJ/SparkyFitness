import {
  compareDisplayValue,
  insightAmount,
  type InsightFinding,
  type InsightNeeded,
  type InsightOutcome,
  type InsightThing,
} from '@workspace/shared';

// English for "What affects me" findings, for text an AI reads (the chat tool and
// the weekly review coach). The apps translate their own wording from the ids.

const OUTCOMES: Record<InsightOutcome, { name: string; unit: string }> = {
  timeAsleep: { name: 'time asleep', unit: 'min' },
  sleepScore: { name: 'sleep score', unit: 'points' },
  overnightHrv: { name: 'overnight HRV', unit: 'ms' },
  restingHeartRate: { name: 'resting heart rate', unit: 'bpm' },
  mood: { name: 'mood (1-10)', unit: 'points' },
  energy: { name: 'energy (1-5)', unit: 'points' },
};

const THINGS = {
  caffeine: 'more caffeine',
  alcohol: 'more alcohol',
  meditated: 'meditation',
  trainingLoad: 'more training load',
  workoutMinutes: 'more workout minutes',
  steps: 'more steps',
  protein: 'more protein',
  bedtime: 'a later bedtime',
} as const;

export function insightThingName(thing: InsightThing): string {
  return thing.kind === 'routine' ? thing.name : THINGS[thing.key];
}

/** Stable name of one pair, to tell a finding already mentioned from a new one. */
export function insightId(
  finding: Pick<InsightFinding, 'thing' | 'outcome'>
): string {
  const thing =
    finding.thing.kind === 'routine' ? finding.thing.id : finding.thing.key;
  return `${thing}:${finding.outcome}`;
}

/** An outcome's mean as a person reads it: minutes for time asleep, mood on 1-10. */
export function insightValue(outcome: InsightOutcome, stored: number): number {
  const value =
    outcome === 'timeAsleep'
      ? stored * 60
      : compareDisplayValue(outcome, stored);
  return Math.round(value * 10) / 10;
}

export function insightUnit(outcome: InsightOutcome): string {
  return OUTCOMES[outcome].unit;
}

export function insightOutcomeName(outcome: InsightOutcome): string {
  return OUTCOMES[outcome].name;
}

export function insightSentence(finding: InsightFinding): string {
  const { outcome, split, difference } = finding;
  const { value, digits } = insightAmount(outcome, difference);
  const amount = `${value.toFixed(digits)} ${OUTCOMES[outcome].unit}`;
  const days =
    split === 'yesNo'
      ? `On days with ${insightThingName(finding.thing)}`
      : `On days with ${insightThingName(finding.thing)} than usual`;
  const when = finding.timing === 1 ? 'the following night, ' : '';
  return (
    `${days}, ${when}${OUTCOMES[outcome].name} averaged ${amount} ` +
    `${difference > 0 ? 'higher' : 'lower'} ` +
    `(${finding.with.count} days against ${finding.without.count}).`
  );
}

export function insightNeededSentence(needed: InsightNeeded): string {
  const days = `${needed.more} more day${needed.more === 1 ? '' : 's'}`;
  const name = insightThingName(needed.thing);
  if (needed.reason === 'days') return `${name} needs ${days} of data.`;
  return `${name} needs ${days} ${needed.reason} it.`;
}
