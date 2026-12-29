import type {
  ExerciseDistanceUnit,
  ExerciseModality,
  PlannedSetTargets,
} from '@workspace/shared';

export type DraftSetType = 'warmup' | 'normal' | 'drop' | 'failure' | string;

export interface WorkoutDraftSet {
  clientId: string;
  serverId?: number;
  weight: string;
  reps: string;
  duration?: number | null;
  distance?: string;
  restTime?: number | null;
  setType?: DraftSetType;
  notes?: string | null;
  rpe?: number | null;
  rir?: number | null;
  /** Preset form only (#4344): target pace in seconds per km, and target RPE. */
  targetPace?: number | null;
  targetRpe?: number | null;
  /** What the preset or plan asked of a logged cardio set. */
  planned?: PlannedSetTargets | null;
  side?: 'left' | 'right' | null;
  completedAt?: string | null;
  isPr?: boolean;
  /**
   * What the weight and distance text read before this exercise's unit was
   * switched (#4049), so switching back with the values untouched restores
   * the exact original text instead of a rounded round trip. Any edit of
   * weight or distance clears it.
   */
  unitOrigin?: {
    weightUnit: 'kg' | 'lbs';
    weight: string;
    distanceUnit: ExerciseDistanceUnit;
    distance: string;
  };
}

export interface WorkoutSetMetaPatch {
  setType?: DraftSetType;
  restTime?: number | null;
  notes?: string | null;
  rpe?: number | null;
  rir?: number | null;
  targetPace?: number | null;
  targetRpe?: number | null;
  completedAt?: string | null;
}

export interface WorkoutDraftExercise {
  clientId: string;
  /** Server entry uuid. Existing rows keep theirs; new ones are minted in the form. */
  serverId?: string;
  /** Null when editing a session whose library exercise has since been deleted. */
  exerciseId: string | null;
  exerciseName: string;
  /** Absent/null on pre-modality servers; resolve via `resolveSnapshotModality`. */
  exerciseCategory?: string | null;
  exerciseModality?: ExerciseModality | null;
  /**
   * Volume counting of an exercise added or swapped in while editing, which has
   * no snapshot yet; a saved entry's own snapshot convention wins.
   */
  loadConvention?: string | null;
  /** Bodyweight percentage of an exercise added or swapped in while editing (1–200). */
  bodyweightPercentage?: number | null;
  /** The library exercise's equipment, for dumbbell warm-up rounding. */
  exerciseEquipment?: string[] | null;
  images: string[];
  /**
   * The unit this exercise's weight and distance text is in, when the lifter
   * switched it (#4049). Absent follows the preference; older drafts restore
   * unchanged.
   */
  weightUnit?: 'kg' | 'lbs';
  distanceUnit?: 'km' | 'miles';
  /**
   * The exercise's own distance unit (#4307). While set, the distance text is
   * in it and the switch above leaves it alone.
   */
  ownDistanceUnit?: ExerciseDistanceUnit | null;
  sets: WorkoutDraftSet[];
  /** Round-tripped from the session on edit; the form has no duration UI. */
  durationMinutes?: number | null;
  /** Calories input text; seeded from the session's calories_burned on edit. */
  calories?: string;
  /** Sent as a manual server override only when the user edited the field. */
  caloriesManuallySet?: boolean;
  /** Per-exercise note; edited in the workout card forms via the "Notes" field. */
  notes?: string | null;
  /** Superset group id; edited via the form lists' grouping actions. */
  supersetGroup?: number | null;
  /**
   * Present only when editing an existing session - not persisted to drafts.
   * Entry-shaped, so its `id` is null once the library exercise is deleted.
   */
  snapshot?: import('@workspace/shared').EntryExerciseSnapshotResponse | null;

  // Progression & Equipment Fields
  progressionMode?:
    'rep_goal' | 'fixed' | 'step_load' | 'manual' | 'double_progression' | null;
  repGoal?: number | null;
  incrementType?: 'weight' | 'reps' | null;
  incrementValue?: number | null;
  equipmentBrand?: string | null;
  /** Within-session per-set ramp, kg (negative ramps down). Null = off. */
  rampIncrement?: number | null;
  /** Failure handling and AMRAP bonus (#3834). Null = off / default. */
  failuresAllowed?: number | null;
  deloadPercent?: number | null;
  amrapBonusReps?: number | null;
  amrapBonusMultiplier?: number | null;
  /** Double progression: bottom of the rep range and the rep step. */
  repRangeMin?: number | null;
  repStep?: number | null;
  /** Gym machine (#3990), preset forms only. Null = none. */
  machineId?: string | null;
  /** The linked machine for display; follows machineId. */
  machine?: import('@workspace/shared').PresetExerciseMachine | null;
}

export interface WorkoutDraft {
  type: 'workout';
  name: string;
  nameManuallySet?: boolean;
  /** Set by the reducer once an edit form has been filled from its session. */
  populatedFromSession?: boolean;
  description?: string;
  entryDate: string;
  notes?: string;
  exercises: WorkoutDraftExercise[];
}

export interface ActivityDraft {
  type: 'activity';
  exerciseId: string | null;
  exerciseName: string;
  exerciseCategory?: string | null;
  exerciseImages?: string[];
  caloriesPerHour: number;
  name: string;
  nameManuallySet?: boolean;
  entryDate: string;
  /** `m:ss` / `h:mm:ss`; drafts from older versions hold decimal minutes. */
  duration: string;
  /**
   * An edited entry's stored minutes and the text they show as, so leaving the
   * field alone sends the stored value back and not the rounded text.
   */
  storedDuration?: { text: string; minutes: number };
  durationMinutes?: string;
  calories: string;
  caloriesBurned?: string;
  caloriesManuallySet?: boolean;
  /** Calories the daily total counts instead of `calories`; blank counts them. */
  caloriesApplied?: string;
  distance: string;
  /** The unit `distance` is typed in when switched on the form (#4049). */
  distanceUnit?: 'km' | 'miles';
  /** The exercise's own distance unit (#4307); `distance` is in it while set. */
  ownDistanceUnit?: ExerciseDistanceUnit | null;
  avgHeartRate: string;
  notes: string;
}

export type FormDraft = WorkoutDraft | ActivityDraft;
