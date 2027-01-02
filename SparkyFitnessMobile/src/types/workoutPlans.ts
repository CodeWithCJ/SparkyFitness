import type { ExerciseDistanceUnit } from '@workspace/shared';
import type { WorkoutPresetSet } from './workoutPresets';

export type WorkoutPlanScheduleType = 'weekly' | 'sequential';

export interface WorkoutPlanAssignment {
  id: string;
  template_id: string;
  day_of_week: number | null;
  session_index?: number | null;
  session_name?: string | null;
  sort_order: number | null;
  workout_preset_id?: string | null;
  workout_preset_name?: string | null;
  exercise_id?: string | null;
  exercise_name?: string | null;
  sets: WorkoutPresetSet[];
  created_at?: string;
  updated_at?: string;
  category?: string | null;
  modality?: string | null;
  /** The exercise's own distance unit; null follows the account. */
  distance_unit?: ExerciseDistanceUnit | null;
}

export interface WorkoutPlanTemplate {
  id: string;
  user_id: string;
  plan_name: string;
  description?: string | null;
  start_date: string;
  end_date?: string | null;
  is_active: boolean;
  schedule_type: WorkoutPlanScheduleType;
  entry_mode?: 'prompt' | 'prefill';
  /** Weekdays a sequential plan is trained on, 0 = Sunday. Older servers leave it out. */
  training_days?: number[];
  created_at?: string;
  updated_at?: string;
  assignments?: WorkoutPlanAssignment[];
  next_assignment?: WorkoutPlanAssignment | null;
  next_assignments?: WorkoutPlanAssignment[];
  sequence_position?: {
    current: number;
    total: number;
    session_name?: string | null;
  } | null;
  /**
   * Server-reported outcome of regenerating this plan's upcoming diary
   * entries after an update (phase 2 of #1995).
   */
  regenerated_entries?: { removed: number; created: number } | null;
  /** True when the post-commit regeneration failed; the plan itself saved. */
  regeneration_failed?: boolean | null;
}

/** What the plan form edits: the saved plan's fields as plain strings. */
export interface WorkoutPlanDraftAssignment {
  /** Server id when this row already exists. Omitted for a new assignment. */
  id?: string;
  /** Local key, so rows can be told apart before they have a server id. */
  key: string;
  /** 0 (Sunday) to 6 for a weekly plan; null for a sequential one. */
  day_of_week: number | null;
  /** 1-based session number for a sequential plan; null for a weekly one. */
  session_index: number | null;
  workout_preset_id: string | null;
  workout_preset_name: string | null;
  /** Set for a single-exercise assignment, which has its own sets. */
  exercise_id: string | null;
  exercise_name: string | null;
  /** The exercise's, to choose which fields its sets show. Never saved. */
  category?: string | null;
  modality?: string | null;
  distance_unit?: ExerciseDistanceUnit | null;
  sets: WorkoutPresetSet[];
}

export interface WorkoutPlanDraft {
  planName: string;
  description: string;
  scheduleType: WorkoutPlanScheduleType;
  entryMode: 'prompt' | 'prefill';
  /** Weekdays a sequential plan is trained on, 0 = Sunday; empty = none set. */
  trainingDays: number[];
  startDate: string;
  endDate: string;
  isActive: boolean;
  /** Names of the sessions of a sequential plan, by session number. */
  sessionNames: Record<number, string>;
  /** How many sessions a sequential plan has, even while some are empty. */
  sessionCount: number;
  assignments: WorkoutPlanDraftAssignment[];
}

export interface WorkoutPlanValidationErrors {
  planName?: boolean;
  startDate?: boolean;
  endDate?: boolean;
  assignments?: boolean;
}

export interface SaveWorkoutPlanPayload {
  plan_name: string;
  description: string;
  start_date: string;
  end_date: string | null;
  is_active: boolean;
  schedule_type: WorkoutPlanScheduleType;
  entry_mode: 'prompt' | 'prefill';
  /** Left out, the server keeps the stored days. */
  training_days?: number[];
  assignments: {
    /** Existing assignment id. Omitted so a new row is inserted. */
    id?: string;
    day_of_week: number | null;
    session_index: number | null;
    session_name: string | null;
    sort_order: number;
    workout_preset_id?: string;
    exercise_id?: string;
    sets: Omit<WorkoutPresetSet, 'id'>[];
  }[];
}
