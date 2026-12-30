import {
  HYBRID_RACE_PRESET_DESCRIPTION,
  hybridRaceParts,
  summarizeSavedSplits,
  WORKOUT_PROGRAM_FILE_FORMAT,
  WORKOUT_PROGRAM_FILE_VERSION,
  type AddHybridRaceTemplateRequest,
  type AddHybridRaceTemplateResponse,
  type HybridRaceLastAttemptRequest,
  type HybridRaceLastAttemptResponse,
  type WorkoutProgramFile,
} from '@workspace/shared';
import hybridRaceRepository, {
  type SplitSessionRow,
} from '../models/hybridRaceRepository.js';
import { importWorkoutProgram } from './workoutProgramService.js';

const PRESET_KEY = 'race';

/** A race template as a workout program file holding one For Time preset. */
function templateAsProgram(
  request: AddHybridRaceTemplateRequest
): WorkoutProgramFile {
  const parts = hybridRaceParts(
    request.template,
    request.division,
    request.station
  );
  const exercises = new Map(
    parts.map(({ exercise }) => [exercise.key, exercise])
  );
  return {
    format: WORKOUT_PROGRAM_FILE_FORMAT,
    version: WORKOUT_PROGRAM_FILE_VERSION,
    exercises: [...exercises.values()].map((exercise) => ({
      key: exercise.key,
      name: exercise.name,
      category: exercise.category,
      modality: exercise.modality,
    })),
    presets: [
      {
        key: PRESET_KEY,
        name: request.name,
        description: HYBRID_RACE_PRESET_DESCRIPTION,
        workoutFormat: 'for_time',
        exercises: parts.map(({ exercise, set }) => ({
          exercise: exercise.key,
          sets: [{ setNumber: 1, setType: 'Working Set', ...set }],
        })),
      },
    ],
    plan: null,
  };
}

export async function addHybridRaceTemplate(
  userId: string,
  request: AddHybridRaceTemplateRequest
): Promise<AddHybridRaceTemplateResponse> {
  const result = await importWorkoutProgram(
    userId,
    templateAsProgram(request),
    { activate: false, allowCustomExercises: true }
  );
  return { presetId: result.presetIds[PRESET_KEY]! };
}

export async function findLastAttempt(
  userId: string,
  request: HybridRaceLastAttemptRequest
): Promise<HybridRaceLastAttemptResponse> {
  const rows = await hybridRaceRepository.getRecentSplitSessionSets(
    userId,
    request.beforeSessionId ?? null
  );
  // Map keeps insertion order, so the newest session stays first.
  const sessions = new Map<string, SplitSessionRow[]>();
  for (const row of rows) {
    const sets = sessions.get(row.session_id);
    if (sets) sets.push(row);
    else sessions.set(row.session_id, [row]);
  }
  const wanted = request.partNames.map((name) => name.trim().toLowerCase());
  for (const sets of sessions.values()) {
    const same =
      sets.length === wanted.length &&
      sets.every(
        (set, i) => (set.exercise_name ?? '').trim().toLowerCase() === wanted[i]
      );
    if (!same) continue;
    const summary = summarizeSavedSplits(
      sets.map((set) => ({
        exercise_snapshot: {
          name: set.exercise_name,
          category: set.category,
        },
        sets: [
          {
            started_at: set.started_at?.toISOString() ?? null,
            completed_at: set.completed_at?.toISOString() ?? null,
          },
        ],
      }))
    );
    // Only a finished attempt is a fair comparison.
    if (!summary?.finished) continue;
    return {
      attempt: {
        entryDate: sets[0]!.entry_date,
        totalSeconds: summary.totalSeconds,
        splits: summary.splits.map((split) => ({
          seconds: split.seconds,
          transitionSeconds: split.transitionSeconds,
        })),
      },
    };
  }
  return { attempt: null };
}
