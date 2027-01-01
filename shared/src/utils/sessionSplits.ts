import { classifyActivitySport } from './activitySport.ts';

/**
 * Splits for a workout done against one running clock: every set is one part,
 * ended by one tap. Times come from the set's own start and end stamps, so
 * nothing extra is stored. Pure, so both apps read the same figures.
 */

export type SplitPartKind = 'run' | 'station';

export interface SplitPartInput {
  name: string;
  kind: SplitPartKind;
  /** Epoch ms; null when not stamped, which means "when the last part ended". */
  startedAtMs: number | null;
  /** Epoch ms; null while the part is not done. */
  endedAtMs: number | null;
  /** Average bpm over the part, when a watch measured it. */
  heartRate?: number | null;
}

export interface SessionSplit {
  index: number;
  name: string;
  kind: SplitPartKind;
  /** Whole seconds spent on the part itself. */
  seconds: number;
  /** Whole seconds between the previous part's end and this part's start. */
  transitionSeconds: number;
  /** Average bpm over the part; absent when nothing measured it. */
  heartRate?: number;
}

export interface SessionSplitSummary {
  /** Finished parts, in order. */
  splits: SessionSplit[];
  totalParts: number;
  /** True when every part is done. */
  finished: boolean;
  /** Always running + station + transition. */
  totalSeconds: number;
  runningSeconds: number;
  stationSeconds: number;
  transitionSeconds: number;
  /**
   * The average of the second half of the runs against the first half, in
   * percent; positive is slower. Null with fewer than two runs. With an odd
   * number the middle run is left out.
   */
  runFadePercent: number | null;
  /** The longest finished station, or null with none. */
  slowestStation: SessionSplit | null;
}

const average = (values: readonly number[]): number =>
  values.reduce((sum, v) => sum + v, 0) / values.length;

export function runFadePercent(runSeconds: readonly number[]): number | null {
  const half = Math.floor(runSeconds.length / 2);
  if (half === 0) return null;
  const first = average(runSeconds.slice(0, half));
  if (first <= 0) return null;
  const second = average(runSeconds.slice(-half));
  return ((second - first) / first) * 100;
}

/**
 * The splits of the parts done so far, stopping at the first part that is not
 * done. `originMs` is when the clock started. Each boundary is rounded to a
 * whole second once, so the parts and transitions always add up to the total.
 */
export function summarizeSessionSplits(
  parts: readonly SplitPartInput[],
  originMs: number
): SessionSplitSummary {
  const secondAt = (ms: number) => Math.round((ms - originMs) / 1000);
  const splits: SessionSplit[] = [];
  let previousEnd = 0;
  for (const [index, part] of parts.entries()) {
    if (part.endedAtMs == null) break;
    const end = Math.max(previousEnd, secondAt(part.endedAtMs));
    const start =
      part.startedAtMs == null
        ? previousEnd
        : Math.min(end, Math.max(previousEnd, secondAt(part.startedAtMs)));
    splits.push({
      index,
      name: part.name,
      kind: part.kind,
      seconds: end - start,
      transitionSeconds: start - previousEnd,
      ...(part.heartRate ? { heartRate: Math.round(part.heartRate) } : {}),
    });
    previousEnd = end;
  }

  const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
  const runs = splits.filter((s) => s.kind === 'run').map((s) => s.seconds);
  const stations = splits.filter((s) => s.kind === 'station');

  return {
    splits,
    totalParts: parts.length,
    finished: parts.length > 0 && splits.length === parts.length,
    totalSeconds: previousEnd,
    runningSeconds: sum(runs),
    stationSeconds: sum(stations.map((s) => s.seconds)),
    transitionSeconds: sum(splits.map((s) => s.transitionSeconds)),
    runFadePercent: runFadePercent(runs),
    slowestStation: stations.reduce<SessionSplit | null>(
      (slowest, s) =>
        slowest == null || s.seconds > slowest.seconds ? s : slowest,
      null
    ),
  };
}

/** The start and end stamps of one part, in epoch ms. */
export interface SplitStamps {
  startedAtMs: number | null;
  endedAtMs: number | null;
}

/** No part is edited down to less than this. */
const MIN_PART_MS = 1000;

/**
 * Lengthen (`deltaSec` > 0) or shorten a finished part, giving the time to or
 * taking it from its neighbor, so the total never changes. A late tap is fixed
 * by moving the part's end. The final part of a finished workout moves its
 * start instead, because its end is the finish. `nowMs` is the latest a part
 * can end while the clock still runs. Returns only the parts that change.
 */
export function shiftSplit(
  parts: readonly SplitStamps[],
  originMs: number,
  index: number,
  deltaSec: number,
  nowMs: number
): Map<number, SplitStamps> {
  const changes = new Map<number, SplitStamps>();
  const part = parts[index];
  if (!part || part.endedAtMs == null || deltaSec === 0) return changes;

  const startOf = (i: number): number =>
    parts[i]!.startedAtMs ?? (i === 0 ? originMs : parts[i - 1]!.endedAtMs!);
  const next = parts[index + 1];
  const nextDone = next != null && next.endedAtMs != null;
  const deltaMs = deltaSec * 1000;

  if (nextDone) {
    const oldEnd = part.endedAtMs;
    const nextStart = startOf(index + 1);
    const transitionMs = nextStart - oldEnd;
    const latest = next.endedAtMs! - MIN_PART_MS;
    // Parts too short to move both ends leave the stamps as they are.
    if (startOf(index) + MIN_PART_MS > latest) return changes;
    const end = Math.max(
      startOf(index) + MIN_PART_MS,
      Math.min(latest, oldEnd + deltaMs)
    );
    if (end === oldEnd) return changes;
    changes.set(index, { startedAtMs: startOf(index), endedAtMs: end });
    // A transition absorbs the change; once it is used up, or when there was
    // none, the next part gives up or gains the time itself.
    const start =
      transitionMs > 0 ? Math.max(nextStart, end) : Math.min(latest, end);
    changes.set(index + 1, { startedAtMs: start, endedAtMs: next.endedAtMs });
    return changes;
  }

  // The clock still runs: the time goes to or comes from the part under way.
  if (next != null) {
    // A part reopened by Undo starts where this one ended: the boundary is
    // shared, so it moves with it and the time goes to or comes from that part.
    const shared = next.startedAtMs === part.endedAtMs;
    const latest = shared ? nowMs : (next.startedAtMs ?? nowMs);
    if (startOf(index) + MIN_PART_MS > latest) return changes;
    const end = Math.max(
      startOf(index) + MIN_PART_MS,
      Math.min(latest, part.endedAtMs + deltaMs)
    );
    if (end === part.endedAtMs) return changes;
    changes.set(index, { startedAtMs: startOf(index), endedAtMs: end });
    if (shared) {
      changes.set(index + 1, { startedAtMs: end, endedAtMs: next.endedAtMs });
    }
    return changes;
  }

  // The final part: its end is the finish, so its start moves instead.
  if (index === 0) return changes;
  const previous = parts[index - 1]!;
  const oldStart = startOf(index);
  const previousEnd = previous.endedAtMs!;
  const transitionMs = oldStart - previousEnd;
  const earliest = startOf(index - 1) + MIN_PART_MS;
  if (earliest > part.endedAtMs - MIN_PART_MS) return changes;
  const start = Math.max(
    earliest,
    Math.min(part.endedAtMs - MIN_PART_MS, oldStart - deltaMs)
  );
  if (start === oldStart) return changes;
  changes.set(index, { startedAtMs: start, endedAtMs: part.endedAtMs });
  const end =
    transitionMs > 0 ? Math.min(previousEnd, start) : Math.max(earliest, start);
  changes.set(index - 1, {
    startedAtMs: startOf(index - 1),
    endedAtMs: end,
  });
  return changes;
}

export function splitPartKind(
  exerciseName: string | null | undefined,
  category: string | null | undefined
): SplitPartKind {
  return classifyActivitySport({
    exerciseName: exerciseName ?? '',
    category: category ?? null,
  }).sport === 'running'
    ? 'run'
    : 'station';
}

/**
 * A hybrid race alternates runs and stations: at least two runs, with a run as
 * every other part. Read from the workout itself, so a saved or edited preset
 * needs no marker.
 */
export function isHybridRaceShape(kinds: readonly SplitPartKind[]): boolean {
  const runs = kinds.filter((k) => k === 'run').length;
  if (runs < 2) return false;
  return kinds.every((kind, i) => (kind === 'run') === (i % 2 === 0));
}

/** Transitions are timed by default for a full race: eight runs and stations. */
export function defaultsToTransitions(
  kinds: readonly SplitPartKind[]
): boolean {
  return isHybridRaceShape(kinds) && kinds.length >= 16;
}

/** The parts of a saved session the splits are read from. */
export interface SavedSplitExercise {
  avg_heart_rate?: number | null;
  exercise_snapshot?: {
    name?: string | null;
    category?: string | null;
  } | null;
  sets?: readonly {
    started_at?: string | null;
    completed_at?: string | null;
  }[];
}

/**
 * The splits of a saved split-clock workout, from its set stamps. The clock
 * started when the first part did. Null without that stamp.
 */
export function summarizeSavedSplits(
  exercises: readonly SavedSplitExercise[]
): SessionSplitSummary | null {
  const toMs = (iso: string | null | undefined): number | null => {
    const ms = iso ? Date.parse(iso) : NaN;
    return Number.isNaN(ms) ? null : ms;
  };
  const flattened: SplitPartInput[] = exercises.flatMap((exercise) =>
    (exercise.sets ?? []).map((set) => ({
      name: exercise.exercise_snapshot?.name ?? '',
      kind: splitPartKind(
        exercise.exercise_snapshot?.name,
        exercise.exercise_snapshot?.category
      ),
      startedAtMs: toMs(set.started_at),
      endedAtMs: toMs(set.completed_at),
      // Heart rate is stored per exercise, so it names a part only when the
      // exercise is that one part.
      heartRate:
        exercise.sets?.length === 1 ? exercise.avg_heart_rate : undefined,
    }))
  );
  // Supersets save their sets by exercise, not in the order the clock ran
  // them, so the order is read back from the stamps (stable for ties).
  const when = (part: SplitPartInput) =>
    part.startedAtMs ?? part.endedAtMs ?? Number.POSITIVE_INFINITY;
  const parts = flattened
    .map((part, index) => ({ part, index }))
    .sort((a, b) => when(a.part) - when(b.part) || a.index - b.index)
    .map(({ part }) => part);
  const origin = parts[0]?.startedAtMs;
  if (origin == null) return null;
  const summary = summarizeSessionSplits(parts, origin);
  return summary.splits.length > 0 ? summary : null;
}

/** Share of a race spent running, used when there is no earlier attempt. */
const RUNNING_SHARE = 0.52;

/**
 * The time each part should end at to finish in `goalSeconds`, counted from
 * the start. Spread like the earlier attempt `previousSeconds` (each part with
 * the transition before it) when it has one figure per part; otherwise the
 * runs share a little over half the time equally and the stations the rest.
 * The last figure is always the goal. Empty without a goal or parts.
 */
export function targetPartEnds(
  goalSeconds: number,
  kinds: readonly SplitPartKind[],
  previousSeconds?: readonly number[] | null
): number[] {
  if (!(goalSeconds > 0) || kinds.length === 0) return [];
  const usable =
    previousSeconds != null &&
    previousSeconds.length === kinds.length &&
    previousSeconds.some((s) => s > 0);
  const runs = kinds.filter((k) => k === 'run').length;
  const stations = kinds.length - runs;
  const weights = usable
    ? previousSeconds
    : kinds.map((kind) => {
        if (runs === 0 || stations === 0) return 1;
        return kind === 'run'
          ? RUNNING_SHARE / runs
          : (1 - RUNNING_SHARE) / stations;
      });
  const total = weights.reduce((a, b) => a + b, 0);
  let sum = 0;
  return weights.map((w) => {
    sum += w;
    return Math.round((goalSeconds * sum) / total);
  });
}

/**
 * How far behind (positive) or ahead (negative) of the target the clock is, in
 * whole seconds. Judged at the last finished part, and grows once the part
 * under way has run past its own target end. Null without a target or before
 * there is anything to judge.
 */
export function targetDeltaSeconds(
  partEnds: readonly number[],
  doneParts: number,
  secondsAtLastPart: number,
  elapsedSeconds: number
): number | null {
  if (partEnds.length === 0) return null;
  const finished =
    doneParts > 0 ? secondsAtLastPart - partEnds[doneParts - 1]! : null;
  const current = partEnds[doneParts];
  if (current !== undefined && elapsedSeconds > current) {
    return Math.max(finished ?? 0, elapsedSeconds - current);
  }
  return finished;
}

/** Each part's time with the transition before it, the unit targets use. */
export function partDurations(
  splits: readonly { seconds: number; transitionSeconds: number }[]
): number[] {
  return splits.map((s) => s.seconds + s.transitionSeconds);
}

/**
 * Seconds each finished part took more (positive) or less than the same part
 * of an earlier attempt; null where that attempt has no such part.
 */
export function compareSplits(
  current: readonly { seconds: number }[],
  previous: readonly { seconds: number }[]
): (number | null)[] {
  return current.map((split, i) => {
    const before = previous[i];
    return before ? split.seconds - before.seconds : null;
  });
}
