import { useCallback } from 'react';
import {
  adjustSession,
  isCardioModality,
  plannedTargetsFromTemplate,
  resolveExerciseModality,
  type AppliedSessionChange,
  type PresetSessionExerciseRequest,
  type SessionAdjustmentChange,
} from '@workspace/shared';
import { getWorkoutPresetById } from '../services/api/workoutPresetsApi';
import type {
  WorkoutPlanAssignment,
  WorkoutPlanTemplate,
} from '../types/workoutPlans';
import {
  liveExerciseConfigFromPreset,
  makeDefaultStartSet,
  type LiveExerciseConfig,
} from '../utils/workoutSession';
import { useWorkoutPresets } from './useWorkoutPresets';
import {
  useStartLiveWorkout,
  type StartLiveWorkoutNavigation,
} from './useStartLiveWorkout';

export function useStartPlanAssignment(
  navigation: StartLiveWorkoutNavigation,
  enabled = true
) {
  const { startLiveWorkout } = useStartLiveWorkout(navigation);
  const { presets: allPresets } = useWorkoutPresets({ enabled });
  return useCallback(
    async (
      targetPlan: WorkoutPlanTemplate,
      assignment: WorkoutPlanAssignment,
      assignments?: WorkoutPlanAssignment[],
      acceptedChanges: SessionAdjustmentChange[] = []
    ) => {
      if (!targetPlan) return;

      const isSequential = targetPlan.schedule_type === 'sequential';
      const sessionAssignments =
        assignments ??
        (isSequential
          ? targetPlan.assignments?.filter(
              (a) => (a.session_index ?? 1) === (assignment.session_index ?? 1)
            ) || [assignment]
          : targetPlan.assignments?.filter(
              (a) => a.day_of_week === assignment.day_of_week
            ) || [assignment]);

      const startExercises: PresetSessionExerciseRequest[] = [];
      // Positional with startExercises: the preset's progression/ramp
      // settings, which the server session doesn't carry.
      const startConfigs: LiveExerciseConfig[] = [];
      let sessionChanges: AppliedSessionChange[] = [];

      for (let i = 0; i < sessionAssignments.length; i++) {
        const a = sessionAssignments[i]!;
        if (a.workout_preset_id) {
          let preset = allPresets.find(
            (p) => String(p.id) === String(a.workout_preset_id)
          );
          if (!preset) {
            try {
              preset = await getWorkoutPresetById(Number(a.workout_preset_id));
            } catch {
              // Ignore fetch error, fallback gracefully
            }
          }
          if (preset && preset.exercises) {
            // Suggestions only exist for a session of one preset.
            const { exercises, applied } = adjustSession(
              preset.exercises,
              sessionAssignments.length === 1 ? acceptedChanges : []
            );
            sessionChanges = applied;
            exercises.forEach((ex) => {
              const modality = resolveExerciseModality(
                ex.modality,
                ex.category
              );
              startConfigs.push(liveExerciseConfigFromPreset(ex));
              startExercises.push({
                exercise_id: ex.exercise_id,
                sort_order: startExercises.length,
                duration_minutes: 0,
                notes: null,
                superset_group: ex.superset_group ?? null,
                ...(ex.planned_set_count !== undefined
                  ? { planned_set_count: ex.planned_set_count }
                  : {}),
                workout_plan_assignment_id: a.id ? Number(a.id) : null,
                sets:
                  ex.sets.length === 0
                    ? [makeDefaultStartSet(1, modality)]
                    : ex.sets.map((set, setIndex) => ({
                        set_number: setIndex + 1,
                        set_type: set.set_type ?? 'normal',
                        reps: set.reps ?? null,
                        weight: set.weight ?? null,
                        duration: set.duration ?? null,
                        distance: isCardioModality(modality)
                          ? (set.distance ?? null)
                          : null,
                        rest_time: isCardioModality(modality)
                          ? 0
                          : (set.rest_time ?? null),
                        notes: set.notes ?? null,
                        rpe: null,
                        planned: plannedTargetsFromTemplate(set, modality),
                        completed_at: null,
                      })),
              });
            });
          }
        } else if (a.exercise_id) {
          const modality = resolveExerciseModality(a.modality, a.category);
          startConfigs.push(liveExerciseConfigFromPreset({}));
          startExercises.push({
            exercise_id: a.exercise_id,
            sort_order: startExercises.length,
            duration_minutes: 0,
            notes: null,
            superset_group: null,
            workout_plan_assignment_id: a.id ? Number(a.id) : null,
            sets:
              a.sets.length === 0
                ? [makeDefaultStartSet(1, modality)]
                : a.sets.map((set, setIndex) => ({
                    set_number: setIndex + 1,
                    set_type: set.set_type ?? 'normal',
                    reps: set.reps ?? null,
                    weight: set.weight ?? null,
                    duration: set.duration ?? null,
                    distance: isCardioModality(modality)
                      ? (set.distance ?? null)
                      : null,
                    rest_time: isCardioModality(modality)
                      ? 0
                      : (set.rest_time ?? null),
                    notes: set.notes ?? null,
                    rpe: null,
                    planned: plannedTargetsFromTemplate(set, modality),
                    completed_at: null,
                  })),
          });
        }
      }

      if (startExercises.length === 0) return;

      const sessionName =
        assignment.session_name ||
        targetPlan.sequence_position?.session_name ||
        assignment.workout_preset_name ||
        assignment.exercise_name ||
        targetPlan.plan_name;

      const singlePresetId =
        sessionAssignments.length === 1 &&
        sessionAssignments[0]?.workout_preset_id
          ? Number(sessionAssignments[0].workout_preset_id)
          : undefined;

      await startLiveWorkout({
        name: sessionName,
        exercises: startExercises,
        exerciseConfigs: startConfigs,
        sourcePresetId: singlePresetId,
        sessionChanges,
        workoutPlanAssignmentId: assignment.id
          ? Number(assignment.id)
          : undefined,
      });
    },
    [allPresets, startLiveWorkout]
  );
}
