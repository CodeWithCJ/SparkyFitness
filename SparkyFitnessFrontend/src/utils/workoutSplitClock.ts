import {
  defaultsToTransitions,
  formatRaceTime,
  isHybridRacePreset,
  isHybridRaceShape,
  shiftSplit,
  splitPartKind,
  summarizeSessionSplits,
  type SessionSplitSummary,
  type SplitClockKind,
  type SplitPartInput,
} from '@workspace/shared';
import {
  listWorkoutSetPointers,
  type WorkoutPlaybackDraft,
  type WorkoutPlaybackExerciseDraft,
  type WorkoutPlaybackSetDraft,
  type WorkoutSetPointer,
} from '@/utils/workoutPlayback';

/** A difference of race times with its sign: `+0:12`, `−1:05`, `0:00`. */
export function signedRaceTime(seconds: number): string {
  const sign = seconds > 0 ? '+' : seconds < 0 ? '−' : '';
  return `${sign}${formatRaceTime(Math.abs(seconds))}`;
}

export function isSplitClockOn(draft: WorkoutPlaybackDraft): boolean {
  return draft.workout_format === 'for_time' && draft.split_clock === true;
}

const setAt = (
  draft: WorkoutPlaybackDraft,
  pointer: WorkoutSetPointer
): WorkoutPlaybackSetDraft =>
  draft.exercises[pointer.exerciseIndex]!.sets[pointer.setIndex]!;

const stamp = (iso: string | null | undefined): number | null => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(ms) ? null : ms;
};

const iso = (ms: number | null): string | null =>
  ms == null ? null : new Date(ms).toISOString();

/** When the race clock started, or null before Start. */
export function splitOriginMs(draft: WorkoutPlaybackDraft): number | null {
  return stamp(draft.split_started_at);
}

/** One part per set, in the order the workout runs them. */
export function buildDraftSplitParts(
  draft: WorkoutPlaybackDraft
): SplitPartInput[] {
  return listWorkoutSetPointers(draft).map((pointer) => {
    const exercise = draft.exercises[pointer.exerciseIndex]!;
    const set = setAt(draft, pointer);
    return {
      name: exercise.exercise_name,
      kind: splitPartKind(exercise.exercise_name, exercise.category),
      startedAtMs: stamp(set.started_at),
      endedAtMs: set.completed ? stamp(set.completed_at) : null,
    };
  });
}

/** Null unless the split clock is on and running. */
export function draftSplitSummary(
  draft: WorkoutPlaybackDraft
): SessionSplitSummary | null {
  const origin = splitOriginMs(draft);
  if (!isSplitClockOn(draft) || origin == null) return null;
  return summarizeSessionSplits(buildDraftSplitParts(draft), origin);
}

/** The `kind` saved with the score, once at least one part was timed. */
export function draftSplitClockKind(
  draft: WorkoutPlaybackDraft
): SplitClockKind | undefined {
  const summary = draftSplitSummary(draft);
  if (!summary || summary.splits.length === 0) return undefined;
  return isHybridRaceShape(buildDraftSplitParts(draft).map((p) => p.kind))
    ? 'hybrid_race'
    : 'split_clock';
}

/** An exercise's time as the sum of its splits; null without the clock. */
export function splitDurationMinutes(
  draft: WorkoutPlaybackDraft,
  exercise: WorkoutPlaybackExerciseDraft
): number | null {
  if (!isSplitClockOn(draft) || splitOriginMs(draft) == null) return null;
  let ms = 0;
  let timed = false;
  for (const set of exercise.sets) {
    const start = stamp(set.started_at);
    const end = set.completed ? stamp(set.completed_at) : null;
    if (start == null || end == null) continue;
    ms += Math.max(0, end - start);
    timed = true;
  }
  return timed ? ms / 60000 : null;
}

/**
 * The clock is on by default for a workout made as a hybrid race (a template)
 * that is shaped like one. Any other For Time workout keeps its own timing,
 * and the clock is switched on from the workout.
 */
export function withSplitClockDefaults(
  draft: WorkoutPlaybackDraft
): WorkoutPlaybackDraft {
  if (draft.workout_format !== 'for_time') return draft;
  const kinds = buildDraftSplitParts(draft).map((p) => p.kind);
  return {
    ...draft,
    split_clock:
      isHybridRacePreset(draft.description) && isHybridRaceShape(kinds),
    split_transitions: defaultsToTransitions(kinds),
  };
}

/** Starts the race clock now, which is also when the workout began. */
export function startSplitClock(
  draft: WorkoutPlaybackDraft,
  nowMs: number
): WorkoutPlaybackDraft {
  if (splitOriginMs(draft) != null) return draft;
  const now = new Date(nowMs).toISOString();
  return { ...draft, started_at: now, split_started_at: now };
}

/** A timed set lasts as long as its split, so a run leg saves its real time. */
const isTimed = (exercise: WorkoutPlaybackExerciseDraft): boolean =>
  exercise.modality === 'duration_distance' ||
  exercise.modality === 'duration' ||
  exercise.modality === 'weight_duration' ||
  exercise.category?.toLowerCase() === 'cardio' ||
  // A resumed session has no modality; a set with a time and no reps is timed.
  exercise.sets.some((set) => set.duration != null && set.reps == null);

function patchSets(
  draft: WorkoutPlaybackDraft,
  patches: Map<number, Partial<WorkoutPlaybackSetDraft>>
): WorkoutPlaybackDraft {
  const pointers = listWorkoutSetPointers(draft);
  const exercises = [...draft.exercises];
  for (const [index, patch] of patches) {
    const pointer = pointers[index];
    if (!pointer) continue;
    const exercise = exercises[pointer.exerciseIndex]!;
    const sets = [...exercise.sets];
    const set = { ...sets[pointer.setIndex]!, ...patch };
    const start = stamp(set.started_at);
    const end = set.completed ? stamp(set.completed_at) : null;
    if (isTimed(exercise) && start != null && end != null) {
      set.duration = Math.round((end - start) / 1000);
    }
    sets[pointer.setIndex] = set;
    exercises[pointer.exerciseIndex] = { ...exercise, sets };
  }
  return { ...draft, exercises };
}

/** True while transitions are timed and the next part has not been started. */
export function isWaitingForStart(draft: WorkoutPlaybackDraft): boolean {
  const summary = draftSplitSummary(draft);
  if (!summary || !draft.split_transitions) return false;
  const index = summary.splits.length;
  const part = buildDraftSplitParts(draft)[index];
  // The first part starts with the clock, so only later ones wait.
  return index > 0 && part != null && part.startedAtMs == null;
}

/** The one large button: starts the part after a transition, or ends it. */
export function tapSplit(
  draft: WorkoutPlaybackDraft,
  nowMs: number
): WorkoutPlaybackDraft {
  const summary = draftSplitSummary(draft);
  const origin = splitOriginMs(draft);
  if (!summary || origin == null || summary.finished) return draft;
  const index = summary.splits.length;
  const now = new Date(nowMs).toISOString();
  if (isWaitingForStart(draft)) {
    return patchSets(draft, new Map([[index, { started_at: now }]]));
  }
  const parts = buildDraftSplitParts(draft);
  const previousEnd = index > 0 ? parts[index - 1]!.endedAtMs : origin;
  return patchSets(
    draft,
    new Map([
      [
        index,
        {
          completed: true,
          completed_at: now,
          started_at: iso(parts[index]!.startedAtMs ?? previousEnd),
        },
      ],
    ])
  );
}

/** Takes back the last tap. */
export function undoSplit(draft: WorkoutPlaybackDraft): WorkoutPlaybackDraft {
  const summary = draftSplitSummary(draft);
  if (!summary) return draft;
  const index = summary.splits.length;
  const current = buildDraftSplitParts(draft)[index];
  // A Start tap comes undone before the end of the part before it.
  if (draft.split_transitions && current?.startedAtMs != null) {
    return patchSets(draft, new Map([[index, { started_at: null }]]));
  }
  if (index === 0) return draft;
  const reopened = new Map<number, Partial<WorkoutPlaybackSetDraft>>([
    [index - 1, { completed: false, completed_at: null }],
  ]);
  // Without transitions a part starts when the one before it ends, so the
  // start left on the part after it by an earlier tap must not outlive this.
  if (!draft.split_transitions) reopened.set(index, { started_at: null });
  return patchSets(draft, reopened);
}

/** Moves `deltaSec` into finished part `index` from its neighbor. */
export function adjustSplit(
  draft: WorkoutPlaybackDraft,
  index: number,
  deltaSec: number,
  nowMs: number
): WorkoutPlaybackDraft {
  const origin = splitOriginMs(draft);
  if (!isSplitClockOn(draft) || origin == null) return draft;
  const changes = shiftSplit(
    buildDraftSplitParts(draft),
    origin,
    index,
    deltaSec,
    nowMs
  );
  return patchSets(
    draft,
    new Map(
      [...changes].map(([i, c]) => [
        i,
        { started_at: iso(c.startedAtMs), completed_at: iso(c.endedAtMs) },
      ])
    )
  );
}
