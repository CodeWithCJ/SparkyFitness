import {
  fillMinutesSeconds,
  filledSeconds,
  formatRaceTime,
  ownDistanceUnit,
  type ExerciseDistanceUnit,
  type IndividualSessionResponse,
} from '@workspace/shared';
import { useReducer, useCallback } from 'react';
import { clearDraft } from '../services/workoutDraftService';
import { useDraftPersistence } from './useDraftPersistence';
import { getTodayDate, normalizeDate } from '../utils/dateUtils';
import { kmToMiles, distanceToKm } from '../utils/unitConversions';
import { setDistanceFromKm, setDistanceToKm } from '../utils/workoutSession';
import { parseDecimalInput } from '../utils/numericInput';
import { getAppLocale } from '../localization';
import type { Exercise } from '../types/exercise';
import type { ActivityDraft } from '../types/drafts';

export type { ActivityDraft } from '../types/drafts';

function createEmptyDraft(): ActivityDraft {
  return {
    type: 'activity',
    name: '',
    exerciseId: null,
    exerciseName: '',
    exerciseCategory: null,
    exerciseImages: [],
    caloriesPerHour: 0,
    duration: '',
    distance: '',
    calories: '',
    caloriesManuallySet: false,
    caloriesApplied: '',
    avgHeartRate: '',
    entryDate: getTodayDate(),
    notes: '',
  };
}

function formatActivityDate(dateString: string): string {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString(getAppLocale(), {
    month: 'short',
    day: 'numeric',
  });
}

function defaultActivityName(exerciseName: string, dateString: string): string {
  return `${exerciseName} - ${formatActivityDate(dateString)}`;
}

/**
 * The minutes in the duration field. It holds `m:ss` text; a draft saved by an
 * older version still holds decimal minutes.
 */
function activityDurationMinutes(text: string): number {
  if (!text.includes(':')) return parseDecimalInput(text);
  const seconds = filledSeconds(text);
  return seconds == null ? NaN : seconds / 60;
}

/**
 * A restored draft's duration as `m:ss`. One saved by an older version holds
 * decimal minutes ('30'); left as is, the blur normalization would read it as
 * 30 seconds.
 */
function restoredDuration(text: string): string {
  if (text === '' || text.includes(':')) return text;
  const minutes = parseDecimalInput(text);
  if (Number.isNaN(minutes) || minutes <= 0) return text;
  return formatRaceTime(Math.round(minutes * 60));
}

function calculateCalories(
  caloriesPerHour: number,
  durationStr: string
): string {
  const duration = activityDurationMinutes(durationStr);
  if (!caloriesPerHour || isNaN(duration) || duration <= 0) return '';
  return String(Math.round(caloriesPerHour * (duration / 60)));
}

export interface ActivityDraftSubmission {
  exerciseId: string | null;
  exerciseName: string | null;
  durationMinutes: number;
  caloriesBurned: number;
  /** Null counts `caloriesBurned` in the daily total; 0 counts nothing. */
  caloriesApplied: number | null;
  entryDate: string;
  distanceKm: number | null;
  avgHeartRate: number | null;
  notes: string | null;
  hasDuration: boolean;
  hasCalories: boolean;
  hasDistance: boolean;
  canSave: boolean;
}

/**
 * The unit the distance field is in: the exercise's own (#4307), else the one
 * it was switched to on the form (#4049), else the account's.
 */
export function activityDistanceUnit(
  state: Pick<ActivityDraft, 'ownDistanceUnit' | 'distanceUnit'>,
  preferred: 'km' | 'miles'
): ExerciseDistanceUnit {
  return state.ownDistanceUnit ?? state.distanceUnit ?? preferred;
}

export function getActivityDraftSubmission(
  state: ActivityDraft,
  distanceUnit: 'km' | 'miles'
): ActivityDraftSubmission {
  const durationMinutes =
    state.storedDuration?.text === state.duration
      ? state.storedDuration.minutes
      : activityDurationMinutes(state.duration);
  const caloriesBurned = parseDecimalInput(state.calories);
  const caloriesApplied = parseDecimalInput(state.caloriesApplied ?? '');
  const distanceValue = parseDecimalInput(state.distance);
  const typedUnit = activityDistanceUnit(state, distanceUnit);
  const hasDuration = !isNaN(durationMinutes) && durationMinutes > 0;
  const hasCalories = !isNaN(caloriesBurned) && caloriesBurned > 0;
  const hasDistance = !isNaN(distanceValue) && distanceValue > 0;
  const avgHeartRateValue = state.avgHeartRate
    ? parseInt(state.avgHeartRate, 10)
    : null;

  return {
    exerciseId: state.exerciseId,
    exerciseName: state.name.trim() || state.exerciseName || null,
    durationMinutes: hasDuration ? durationMinutes : 0,
    caloriesBurned: hasCalories ? caloriesBurned : 0,
    caloriesApplied:
      !isNaN(caloriesApplied) && caloriesApplied >= 0 ? caloriesApplied : null,
    entryDate: state.entryDate,
    distanceKm: hasDistance ? setDistanceToKm(distanceValue, typedUnit) : null,
    avgHeartRate:
      avgHeartRateValue != null && !isNaN(avgHeartRateValue)
        ? avgHeartRateValue
        : null,
    notes: state.notes || null,
    hasDuration,
    hasCalories,
    hasDistance,
    canSave:
      state.exerciseId != null && (hasDuration || hasCalories || hasDistance),
  };
}

type ActivityFormAction =
  | { type: 'RESTORE_DRAFT'; draft: ActivityDraft }
  | { type: 'SET_EXERCISE'; exercise: Exercise }
  | { type: 'SET_NAME'; value: string }
  | { type: 'SET_DURATION'; value: string }
  | { type: 'SET_DISTANCE'; value: string }
  | { type: 'SWITCH_DISTANCE_UNIT'; preferred: 'km' | 'miles' }
  | { type: 'SET_CALORIES'; value: string }
  | { type: 'SET_CALORIES_APPLIED'; value: string }
  | { type: 'SET_AVG_HEART_RATE'; value: string }
  | { type: 'SET_DATE'; value: string }
  | { type: 'SET_NOTES'; value: string }
  | { type: 'RESET' }
  | {
      type: 'POPULATE';
      entry: IndividualSessionResponse;
      distanceUnit: 'km' | 'miles';
    };

export function activityFormReducer(
  state: ActivityDraft,
  action: ActivityFormAction
): ActivityDraft {
  switch (action.type) {
    case 'RESTORE_DRAFT':
      return {
        ...action.draft,
        duration: restoredDuration(action.draft.duration),
        nameManuallySet: action.draft.nameManuallySet ?? true,
      };

    case 'SET_EXERCISE': {
      const own = ownDistanceUnit(action.exercise);
      const newState: ActivityDraft = {
        ...state,
        ownDistanceUnit: own,
        // A number typed for an exercise with another unit is another distance.
        distance: own === (state.ownDistanceUnit ?? null) ? state.distance : '',
        exerciseId: action.exercise.id,
        exerciseName: action.exercise.name,
        exerciseCategory: action.exercise.category,
        exerciseImages: action.exercise.images ?? [],
        caloriesPerHour: action.exercise.calories_per_hour,
        name: state.nameManuallySet
          ? state.name
          : defaultActivityName(action.exercise.name, state.entryDate),
      };
      if (!state.caloriesManuallySet) {
        newState.calories = calculateCalories(
          action.exercise.calories_per_hour,
          state.duration
        );
      }
      return newState;
    }

    case 'SET_NAME':
      return { ...state, name: action.value, nameManuallySet: true };

    case 'SET_DURATION': {
      const newState = { ...state, duration: action.value };
      if (!state.caloriesManuallySet) {
        newState.calories = calculateCalories(
          state.caloriesPerHour,
          action.value
        );
      }
      return newState;
    }

    case 'SET_DISTANCE':
      return { ...state, distance: action.value };

    // Show the distance in the other unit while logging (#4049): the typed
    // number is converted so it keeps meaning the same distance. The draft
    // leaves the unit absent while it matches the preference.
    case 'SWITCH_DISTANCE_UNIT': {
      const from = state.distanceUnit ?? action.preferred;
      const to = from === 'km' ? 'miles' : 'km';
      const typed = parseDecimalInput(state.distance);
      const km = from === 'miles' ? distanceToKm(typed, 'miles') : typed;
      const converted = to === 'miles' ? kmToMiles(km) : km;
      const { distanceUnit: _previous, ...rest } = state;
      return {
        ...rest,
        ...(to !== action.preferred ? { distanceUnit: to } : {}),
        distance: Number.isNaN(typed)
          ? state.distance
          : String(parseFloat(converted.toFixed(2))),
      };
    }

    case 'SET_CALORIES':
      return {
        ...state,
        calories: action.value,
        caloriesManuallySet: action.value !== '',
      };

    case 'SET_CALORIES_APPLIED':
      return { ...state, caloriesApplied: action.value };

    case 'SET_AVG_HEART_RATE':
      return { ...state, avgHeartRate: action.value };

    case 'SET_DATE': {
      const next: ActivityDraft = { ...state, entryDate: action.value };
      if (!state.nameManuallySet && state.exerciseName) {
        next.name = defaultActivityName(state.exerciseName, action.value);
      }
      return next;
    }

    case 'SET_NOTES':
      return { ...state, notes: action.value };

    case 'RESET':
      return createEmptyDraft();

    case 'POPULATE': {
      const { entry, distanceUnit } = action;
      const own = ownDistanceUnit(entry.exercise_snapshot);
      const duration = formatRaceTime(entry.duration_minutes * 60);
      let distance = '';
      if (entry.distance != null && entry.distance > 0) {
        const displayDistance = setDistanceFromKm(
          entry.distance,
          own ?? distanceUnit
        );
        distance = String(parseFloat(displayDistance.toFixed(2)));
      }
      return {
        type: 'activity',
        name: entry.name ?? entry.exercise_snapshot?.name ?? '',
        exerciseId: entry.exercise_id,
        exerciseName: entry.exercise_snapshot?.name ?? '',
        exerciseCategory: entry.exercise_snapshot?.category ?? null,
        exerciseImages: entry.exercise_snapshot?.images ?? [],
        caloriesPerHour: 0,
        duration,
        storedDuration: { text: duration, minutes: entry.duration_minutes },
        distance,
        ownDistanceUnit: own,
        calories: String(entry.calories_burned),
        caloriesManuallySet: true,
        caloriesApplied:
          entry.calories_applied != null ? String(entry.calories_applied) : '',
        avgHeartRate:
          entry.avg_heart_rate != null ? String(entry.avg_heart_rate) : '',
        entryDate: entry.entry_date
          ? normalizeDate(entry.entry_date)
          : getTodayDate(),
        notes: entry.notes ?? '',
      };
    }

    default:
      return state;
  }
}

interface UseActivityFormOptions {
  isEditMode?: boolean;
  initialDate?: string;
  skipDraftLoad?: boolean;
}

export function useActivityForm({
  isEditMode = false,
  initialDate,
  skipDraftLoad = false,
}: UseActivityFormOptions = {}) {
  const [state, dispatch] = useReducer(
    activityFormReducer,
    undefined,
    createEmptyDraft
  );

  const { clearPersistedDraft } = useDraftPersistence({
    state,
    draftType: 'activity',
    isEditMode,
    skipDraftLoad,
    onDraftLoaded: (draft) => dispatch({ type: 'RESTORE_DRAFT', draft }),
    onInitialDate: initialDate
      ? () => dispatch({ type: 'SET_DATE', value: initialDate })
      : undefined,
  });

  const setExercise = useCallback((exercise: Exercise) => {
    dispatch({ type: 'SET_EXERCISE', exercise });
  }, []);

  const setName = useCallback((value: string) => {
    dispatch({ type: 'SET_NAME', value });
  }, []);

  // Digits fill in minutes and seconds as they are typed (730 is 7:30).
  const setDuration = useCallback((value: string) => {
    dispatch({ type: 'SET_DURATION', value: fillMinutesSeconds(value) });
  }, []);

  /** 0:90 reads 1:30 once typing ends. */
  const normalizeDuration = useCallback((value: string) => {
    const seconds = filledSeconds(value);
    if (seconds != null) {
      dispatch({ type: 'SET_DURATION', value: formatRaceTime(seconds) });
    }
  }, []);

  const setDistance = useCallback((value: string) => {
    dispatch({ type: 'SET_DISTANCE', value });
  }, []);

  const setCalories = useCallback((value: string) => {
    dispatch({ type: 'SET_CALORIES', value });
  }, []);

  const setCaloriesApplied = useCallback((value: string) => {
    dispatch({ type: 'SET_CALORIES_APPLIED', value });
  }, []);

  const setAvgHeartRate = useCallback((value: string) => {
    dispatch({ type: 'SET_AVG_HEART_RATE', value });
  }, []);

  const setDate = useCallback((value: string) => {
    dispatch({ type: 'SET_DATE', value });
  }, []);

  const setNotes = useCallback((value: string) => {
    dispatch({ type: 'SET_NOTES', value });
  }, []);

  const switchDistanceUnit = useCallback((preferred: 'km' | 'miles') => {
    dispatch({ type: 'SWITCH_DISTANCE_UNIT', preferred });
  }, []);

  const reset = useCallback(() => {
    dispatch({ type: 'RESET' });
    if (!isEditMode) {
      void clearDraft();
    }
  }, [isEditMode]);

  const discardDraft = useCallback(async () => {
    if (!isEditMode) {
      await clearPersistedDraft();
    }
  }, [clearPersistedDraft, isEditMode]);

  const populate = useCallback(
    (entry: IndividualSessionResponse, distanceUnit: 'km' | 'miles') => {
      dispatch({ type: 'POPULATE', entry, distanceUnit });
    },
    []
  );

  return {
    state,
    setExercise,
    setName,
    setDuration,
    normalizeDuration,
    setDistance,
    switchDistanceUnit,
    setCalories,
    setCaloriesApplied,
    setAvgHeartRate,
    setDate,
    setNotes,
    reset,
    discardDraft,
    populate,
    hasDraftData:
      state.exerciseId !== null ||
      state.duration !== '' ||
      state.calories !== '' ||
      state.distance !== '' ||
      state.avgHeartRate !== '' ||
      state.notes !== '',
  };
}
