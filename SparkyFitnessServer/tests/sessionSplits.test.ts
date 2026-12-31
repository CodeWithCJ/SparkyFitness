import { describe, expect, it } from 'vitest';
import {
  defaultsToTransitions,
  isHybridRaceShape,
  runFadePercent,
  shiftSplit,
  splitPartKind,
  summarizeSessionSplits,
  summarizeSavedSplits,
  type SplitPartInput,
  type SplitPartKind,
} from '@workspace/shared';

const ORIGIN = Date.UTC(2026, 11, 28, 10, 0, 0);
const at = (sec: number) => ORIGIN + sec * 1000;

/** Parts back to back, each `seconds` long, alternating run and station. */
function parts(seconds: number[]): SplitPartInput[] {
  let end = 0;
  return seconds.map((s, i) => {
    end += s;
    return {
      name: i % 2 === 0 ? 'Run' : `Station ${i}`,
      kind: i % 2 === 0 ? 'run' : 'station',
      startedAtMs: null,
      endedAtMs: at(end),
    };
  });
}

describe('summarizeSessionSplits', () => {
  it('totals the runs and works out how much they slowed', () => {
    const runs = [300, 305, 310, 315, 320, 325, 330, 340];
    const summary = summarizeSessionSplits(
      parts(runs.flatMap((r) => [r, 120])),
      ORIGIN
    );
    expect(summary.runningSeconds).toBe(42 * 60 + 25);
    expect(summary.runFadePercent).toBeCloseTo(6.9, 1);
    expect(summary.finished).toBe(true);
  });

  it('counts the gap before a part as transition and adds up to the total', () => {
    const summary = summarizeSessionSplits(
      [
        { name: 'Run', kind: 'run', startedAtMs: at(0), endedAtMs: at(300.4) },
        {
          name: 'Sled',
          kind: 'station',
          startedAtMs: at(330.5),
          endedAtMs: at(450.6),
        },
      ],
      ORIGIN
    );
    expect(summary.transitionSeconds).toBe(31);
    expect(
      summary.runningSeconds +
        summary.stationSeconds +
        summary.transitionSeconds
    ).toBe(summary.totalSeconds);
  });

  it('stops at the first part not done, so a stopped race is unfinished', () => {
    const list = parts(Array(16).fill(100));
    for (let i = 10; i < 16; i++) list[i]!.endedAtMs = null;
    const summary = summarizeSessionSplits(list, ORIGIN);
    expect(summary.splits).toHaveLength(10);
    expect(summary.finished).toBe(false);
  });

  it('needs two runs for a fade', () => {
    expect(runFadePercent([300])).toBeNull();
  });
});

describe('shiftSplit', () => {
  const apply = (
    list: SplitPartInput[],
    index: number,
    delta: number
  ): SplitPartInput[] => {
    const changes = shiftSplit(list, ORIGIN, index, delta, at(10_000));
    return list.map((p, i) => ({ ...p, ...changes.get(i) }));
  };

  it('moves time to the neighbor without changing the total', () => {
    const edited = summarizeSessionSplits(
      apply(parts([300, 120, 310]), 0, -15),
      ORIGIN
    );
    expect(edited.splits.map((s) => s.seconds)).toEqual([285, 135, 310]);
    expect(edited.totalSeconds).toBe(730);
  });

  it('moves the start of the final part, keeping the finish', () => {
    const edited = summarizeSessionSplits(
      apply(parts([300, 120]), 1, 10),
      ORIGIN
    );
    expect(edited.splits.map((s) => s.seconds)).toEqual([290, 130]);
    expect(edited.totalSeconds).toBe(420);
  });

  it('gives a late tap back to the part under way', () => {
    const list = parts([300, 120]);
    list[1]!.endedAtMs = null;
    const changes = shiftSplit(list, ORIGIN, 0, -5, at(400));
    expect(changes.get(0)?.endedAtMs).toBe(at(295));
    expect(changes.size).toBe(1);
  });

  it('never shortens a part below a second', () => {
    const edited = summarizeSessionSplits(
      apply(parts([5, 5, 5]), 1, -60),
      ORIGIN
    );
    expect(edited.splits.map((s) => s.seconds)).toEqual([5, 1, 9]);
  });

  it('takes the change out of a transition first', () => {
    const list: SplitPartInput[] = [
      { name: 'Run', kind: 'run', startedAtMs: at(0), endedAtMs: at(300) },
      {
        name: 'Sled',
        kind: 'station',
        startedAtMs: at(330),
        endedAtMs: at(400),
      },
    ];
    const edited = summarizeSessionSplits(apply(list, 0, 10), ORIGIN);
    expect(edited.splits.map((s) => [s.transitionSeconds, s.seconds])).toEqual([
      [0, 310],
      [20, 70],
    ]);
  });
});

describe('hybrid race shape', () => {
  const alternate = (n: number): SplitPartKind[] =>
    Array.from({ length: n }, (_, i) => (i % 2 === 0 ? 'run' : 'station'));

  it('is a run every other part, at least twice', () => {
    expect(isHybridRaceShape(alternate(16))).toBe(true);
    expect(isHybridRaceShape(alternate(3))).toBe(true);
    expect(isHybridRaceShape(alternate(2))).toBe(false);
    expect(isHybridRaceShape(['run', 'run', 'station'])).toBe(false);
  });

  it('times transitions by default only for a full race', () => {
    expect(defaultsToTransitions(alternate(16))).toBe(true);
    expect(defaultsToTransitions(alternate(8))).toBe(false);
  });

  it('knows a run from a station', () => {
    expect(splitPartKind('Run', 'Cardio')).toBe('run');
    expect(splitPartKind('Sled Push', 'Strength')).toBe('station');
    expect(splitPartKind('Rowing Machine', 'Cardio')).toBe('station');
  });
});

describe('summarizeSavedSplits heart rate', () => {
  const set = (start: number, end: number) => ({
    started_at: new Date(start * 1000).toISOString(),
    completed_at: new Date(end * 1000).toISOString(),
  });

  it('names a part only when its exercise is that one part', () => {
    const summary = summarizeSavedSplits([
      {
        exercise_snapshot: { name: 'Run' },
        sets: [set(0, 300)],
        avg_heart_rate: 151.6,
      },
      {
        exercise_snapshot: { name: 'Row' },
        sets: [set(300, 500), set(500, 700)],
        avg_heart_rate: 160,
      },
    ]);
    expect(summary?.splits.map((s) => s.heartRate)).toEqual([
      152,
      undefined,
      undefined,
    ]);
  });
});
