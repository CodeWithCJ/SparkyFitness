import type { TFunction } from 'i18next';
import type {
  AddRunnerRoutineRequest,
  RunnerRoutine,
  RunnerRoutineId,
} from '@workspace/shared';

export const routineName = (t: TFunction, id: RunnerRoutineId): string => {
  switch (id) {
    case 'before_run':
      return t('runnerRoutines.before_run.name', {
        defaultValue: 'Before a run',
      });
    case 'after_run':
      return t('runnerRoutines.after_run.name', {
        defaultValue: 'After a run',
      });
    case 'strength_balance':
      return t('runnerRoutines.strength_balance.name', {
        defaultValue: "Runner's strength and balance",
      });
  }
};

export const routineDescription = (
  t: TFunction,
  id: RunnerRoutineId
): string => {
  switch (id) {
    case 'before_run':
      return t('runnerRoutines.before_run.description', {
        defaultValue:
          'Leg swings, walking lunges, ankle circles and high knees to get moving before any run.',
      });
    case 'after_run':
      return t('runnerRoutines.after_run.description', {
        defaultValue:
          'Calf, hamstring, quad and hip flexor stretches, 30 seconds a side, for after any run.',
      });
    case 'strength_balance':
      return t('runnerRoutines.strength_balance.description', {
        defaultValue:
          'Bridges, side planks, calf raises and step-ups. Two days a week, not before a hard run.',
      });
  }
};

/** The note saved on an exercise's sets: which side, or how to count. */
const exerciseNote = (t: TFunction, exerciseId: string): string | null => {
  switch (exerciseId) {
    case 'Front_Leg_Raises':
      return t('runnerRoutines.notes.legSwings', {
        defaultValue:
          'One set for each leg. Hold on to something and swing the leg forward and back.',
      });
    case 'Bodyweight_Walking_Lunge':
      return t('runnerRoutines.notes.lunges', {
        defaultValue: '20 steps in total, 10 for each leg.',
      });
    case 'Ankle_Circles':
      return t('runnerRoutines.notes.ankles', {
        defaultValue: 'One set for each ankle.',
      });
    case 'Calf_Stretch_Hands_Against_Wall':
    case 'Seated_Floor_Hamstring_Stretch':
    case 'On_Your_Side_Quad_Stretch':
    case 'Kneeling_Hip_Flexor':
    case 'Side_Bridge':
      return t('runnerRoutines.notes.alternate', {
        defaultValue: 'Alternate sides: one set left, the next right.',
      });
    case 'Standing_Dumbbell_Calf_Raise':
      return t('runnerRoutines.notes.calfRaise', {
        defaultValue: 'Dumbbells are optional. Rise and lower slowly.',
      });
    case 'Step-up_with_Knee_Raise':
      return t('runnerRoutines.notes.stepUp', {
        defaultValue:
          '10 for each leg. Pause on one leg at the top to work your balance.',
      });
    default:
      return null;
  }
};

/** What to send when adding a routine: the text as this person sees it. */
export const addRoutineBody = (
  t: TFunction,
  routine: RunnerRoutine
): AddRunnerRoutineRequest => ({
  name: routineName(t, routine.id),
  description: routineDescription(t, routine.id),
  exerciseNotes: Object.fromEntries(
    routine.exercises.flatMap(({ exerciseId }) => {
      const note = exerciseNote(t, exerciseId);
      return note ? [[exerciseId, note]] : [];
    })
  ),
});
