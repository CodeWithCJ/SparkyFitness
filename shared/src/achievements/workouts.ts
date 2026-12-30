/**
 * What a day's diary rows amount to as workouts and as records. Pure: the
 * caller has already dropped planned rows and synced daily totals.
 */
import {
  challengeActivityKind,
  challengeFilterSport,
  challengePace,
  isStrengthEntry,
  mergeChallengeDuplicates,
  challengeLiftKey,
  CHALLENGE_DUPLICATE_START_MINUTES,
  type ChallengeEntry,
} from '../challenges/scoring.ts';
import { normalizeSource } from '../constants/exercise.ts';
import { isWarmupSetType } from '../utils/dropSetCalculator.ts';
import type { ActivitySport } from '../utils/activitySport.ts';
import type { AchievementRules } from './rules.ts';

export interface AchievementSet {
  setType: string | null;
  completed: boolean;
  started: boolean;
  /** Has reps, a time or a distance: a live workout's untouched sets have none. */
  recorded: boolean;
}

/** One diary row: the shared workout shape plus its session and sets. */
export interface AchievementEntry {
  entry: ChallengeEntry;
  /** The grouped session the row belongs to; its rows are one workout. */
  sessionId: string | null;
  sets: readonly AchievementSet[];
}

export interface AchievementWorkout {
  id: string;
  minutes: number;
  workingSets: number;
  distanceM: number;
  sport: ActivitySport;
}

const num = (v: number | null | undefined): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0;

const minuteOfDay = (time: string | null | undefined): number | null => {
  const m = /^(\d{2}):(\d{2})/.exec(time ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Working sets done. A workout with any set checked off or started was
 * tracked live, so only its checked-off sets count; one typed into the diary
 * carries no set times, so every working set with something recorded does.
 */
function completedWorkingSets(rows: readonly AchievementEntry[]): number {
  const sets = rows.flatMap((r) => [...r.sets]);
  const tracked = sets.some((s) => s.completed || s.started);
  return sets.filter(
    (s) => !isWarmupSetType(s.setType) && (tracked ? s.completed : s.recorded)
  ).length;
}

interface Candidate {
  entry: ChallengeEntry;
  /** The rows' groups this workout was made of, before any merging. */
  members: ChallengeEntry[];
  sets: number;
  links: Set<string>;
}

function toCandidate(
  id: string,
  rows: readonly AchievementEntry[],
  rules: AchievementRules
): Candidate {
  const entries = rows.map((r) => r.entry);
  const longest = [...entries].sort(
    (a, b) => num(b.durationMin) - num(a.durationMin)
  )[0]!;
  const strength = entries.some(isStrengthEntry);
  const sets = strength ? completedWorkingSets(rows) : 0;
  const recorded = entries.reduce((sum, e) => sum + num(e.durationMin), 0);
  const distance = entries.reduce((sum, e) => sum + num(e.distanceM), 0);
  const times = entries.flatMap((e) => (e.time ? [e.time] : [])).sort();
  const merged: Candidate = {
    members: [],
    entry: {
      ...longest,
      id,
      time: times[0] ?? null,
      durationMin: recorded > 0 ? recorded : sets * rules.workout.minutesPerSet,
      distanceM: distance > 0 ? distance : null,
      category: strength && entries.length > 1 ? 'Strength' : longest.category,
    },
    sets,
    links: new Set(
      entries.flatMap((e) => (e.calorieLinkId ? [e.calorieLinkId] : []))
    ),
  };
  merged.members = [merged.entry];
  return merged;
}

/**
 * Two rows for one workout that mergeChallengeDuplicates would miss because
 * their lengths differ: the Diary linked them, or both are lifting, come from
 * different sources and start together (a session's per-exercise minutes
 * rarely add up to the watch's clock).
 */
function sameWorkout(a: Candidate, b: Candidate): boolean {
  if ([...a.links].some((l) => b.links.has(l))) return true;
  // Every member against every member, so copies never chain through a
  // middle one into a group that holds two workouts.
  return a.members.every((x) => b.members.every((y) => startTogether(x, y)));
}

function startTogether(a: ChallengeEntry, b: ChallengeEntry): boolean {
  if (!isStrengthEntry(a) || !isStrengthEntry(b)) return false;
  const sa = normalizeSource(a.source);
  const sb = normalizeSource(b.source);
  if (!sa || !sb || sa === sb) return false;
  const ta = minuteOfDay(a.time);
  const tb = minuteOfDay(b.time);
  return (
    ta !== null &&
    tb !== null &&
    Math.abs(ta - tb) <= CHALLENGE_DUPLICATE_START_MINUTES
  );
}

function joinCandidates(a: Candidate, b: Candidate): Candidate {
  const [keep, other] =
    num(a.entry.durationMin) >= num(b.entry.durationMin) ? [a, b] : [b, a];
  return {
    entry: {
      ...keep.entry,
      distanceM:
        Math.max(num(a.entry.distanceM), num(b.entry.distanceM)) || null,
      time: keep.entry.time ?? other.entry.time,
    },
    members: [...a.members, ...b.members],
    sets: Math.max(a.sets, b.sets),
    links: new Set([...a.links, ...b.links]),
  };
}

/** The workouts of one day that count, each once however it was synced or split. */
export function achievementWorkouts(
  rows: readonly AchievementEntry[],
  rules: AchievementRules
): AchievementWorkout[] {
  const groups = new Map<string, AchievementEntry[]>();
  for (const row of rows) {
    const key = row.sessionId ?? row.entry.id;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const candidates: Candidate[] = [];
  for (const [id, list] of groups) {
    let next = toCandidate(id, list, rules);
    for (;;) {
      const i = candidates.findIndex((c) => sameWorkout(c, next));
      if (i < 0) break;
      next = joinCandidates(candidates.splice(i, 1)[0]!, next);
    }
    candidates.push(next);
  }
  const setsOf = new Map(candidates.map((c) => [c.entry.id, c.sets]));
  return mergeChallengeDuplicates(candidates.map((c) => c.entry))
    .map((e) => ({
      id: e.id,
      minutes: num(e.durationMin),
      workingSets: Math.max(
        ...[e.id, ...(e.mergedFrom?.split(',') ?? [])].map(
          (id) => setsOf.get(id) ?? 0
        )
      ),
      distanceM: num(e.distanceM),
      sport: challengeFilterSport(e),
    }))
    .filter(
      (w) =>
        w.minutes >= rules.workout.minMinutes ||
        w.workingSets >= rules.workout.minWorkingSets
    );
}

export const ACHIEVEMENT_MARK_KINDS = ['lift', 'distance', 'pace'] as const;
export type AchievementMarkKind = (typeof ACHIEVEMENT_MARK_KINDS)[number];

/** A best over some days, for one lift or one sport. */
export interface AchievementMark {
  kind: AchievementMarkKind;
  /** The lift (see challengeLiftKey), or run | ride | walk | swim. */
  key: string;
  /** Estimated one-rep max in kg, metres, or minutes per km (lower is better). */
  value: number;
  attempts: number;
  /** The exercise's name, for a lift. */
  name: string | null;
}

export const achievementMarkId = (
  m: Pick<AchievementMark, 'kind' | 'key'>
): string => `${m.kind}|${m.key}`;

const beats = (kind: AchievementMarkKind, a: number, b: number): boolean =>
  kind === 'pace' ? a < b : a > b;

/** The best of the day per lift and per sport, with how many attempts it had. */
export function achievementDayMarks(
  rows: readonly AchievementEntry[],
  rules: AchievementRules
): AchievementMark[] {
  const out = new Map<string, AchievementMark>();
  const add = (
    kind: AchievementMarkKind,
    key: string,
    value: number,
    name: string | null
  ) => {
    const id = achievementMarkId({ kind, key });
    const have = out.get(id);
    if (!have) {
      out.set(id, { kind, key, value, attempts: 1, name });
      return;
    }
    have.attempts += 1;
    if (beats(kind, value, have.value)) have.value = value;
  };
  const byId = new Map(rows.map((r) => [r.entry.id, r.entry]));
  for (const e of mergeChallengeDuplicates(rows.map((r) => r.entry))) {
    const lift = num(e.bestE1rm);
    if (lift > 0) {
      // A watch copy that borrowed the value keeps a generic name, so the
      // record stays with the row it was lifted on.
      const own = [e.id, ...(e.mergedFrom?.split(',') ?? [])]
        .map((id) => byId.get(id))
        .find((row) => num(row?.bestE1rm) === lift);
      const source = own ?? e;
      add(
        'lift',
        challengeLiftKey(source).slice(0, 200),
        lift,
        source.name ?? null
      );
    }
    const sport = challengeActivityKind(e);
    const distance = num(e.distanceM);
    if (!sport || distance <= 0) continue;
    add('distance', sport, distance, null);
    const pace = challengePace(e);
    if (pace && distance >= rules.record.minPaceMeters)
      add('pace', sport, pace, null);
  }
  return [...out.values()];
}

export interface AchievementRecord {
  kind: AchievementMarkKind;
  key: string;
  name: string | null;
  value: number;
  previous: number;
}

/** The day's marks that beat everything before the day. */
export function achievementRecords(
  marks: readonly AchievementMark[],
  earlier: ReadonlyMap<string, Pick<AchievementMark, 'value' | 'attempts'>>,
  rules: AchievementRules
): AchievementRecord[] {
  const records: AchievementRecord[] = [];
  for (const m of marks) {
    const before = earlier.get(achievementMarkId(m));
    if (!before || before.attempts < rules.record.minEarlier) continue;
    if (!beats(m.kind, m.value, before.value)) continue;
    records.push({
      kind: m.kind,
      key: m.key,
      name: m.name,
      value: m.value,
      previous: before.value,
    });
  }
  return records;
}
