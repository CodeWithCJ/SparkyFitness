import { apiCall } from '@/api/api';
import i18n from 'i18next';
import { ExerciseCSVData } from '@/pages/Exercises/ExerciseImportCSV';
import {
  Exercise,
  ExerciseDeletionImpact,
  ExerciseDeleteMode,
  ExerciseOwnershipFilter,
  HistoryImportEntry,
} from '@/types/exercises';
import {
  EXERCISE_IMPORT_MAX_IMAGES,
  EXERCISE_IMPORT_MAX_IMAGES_PER_ROW,
  EXERCISE_IMPORT_MAX_ROWS,
  exerciseImportImageUrls,
  exerciseSnapshotResponseSchema,
} from '@workspace/shared';
import type { BodyFigure, ImportFitResponse } from '@workspace/shared';
import z from 'zod';

// Helper function to safely parse JSON strings that might be arrays
export const parseJsonArray = (
  value: string | string[] | undefined | null
): string[] | null => {
  if (!value) return null;

  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value === 'string') {
    let currentString = value;
    let changed = true;

    // Attempt to parse as JSON and strip quotes repeatedly
    while (changed) {
      changed = false;
      try {
        const tempParsed = JSON.parse(currentString);
        if (typeof tempParsed === 'string') {
          // If JSON.parse results in a string, update currentString and try again
          if (tempParsed !== currentString) {
            // Only change if actual parsing happened
            currentString = tempParsed;
            changed = true;
          }
        } else if (Array.isArray(tempParsed)) {
          return tempParsed; // Found an array, return it
        } else {
          // Not a string or array after parsing, stop
          break;
        }
      } catch (e) {
        // JSON.parse failed, try stripping outer quotes
        const stripped = currentString.replace(/^"|"$/g, '');
        if (stripped !== currentString) {
          currentString = stripped;
          changed = true;
        } else {
          // No more outer quotes to strip, stop
          break;
        }
      }
    }

    // After all attempts, if it's a string, treat it as a single element array
    if (typeof currentString === 'string') {
      return [currentString];
    }
  }
  return null;
};

export interface ExercisePayload {
  name: string;
  category: string;
  calories_per_hour: number;
  description?: string | null;
  user_id?: string | null;
  is_custom?: boolean;
  shared_with_public?: boolean;
  source?: string;
  force?: string;
  level?: string;
  mechanic?: string;
  equipment?: string[];
  primary_muscles?: string[];
  secondary_muscles?: string[];
  instructions?: string[];
  images?: string[];
}

export const loadExercises = async (
  searchTerm: string = '',
  categoryFilter: string = 'all',
  ownershipFilter: ExerciseOwnershipFilter = 'all',
  currentPage: number = 1,
  itemsPerPage: number = 10,
  sortBy: string = 'name:asc'
): Promise<{ exercises: Exercise[]; totalCount: number }> => {
  const queryParams = new URLSearchParams({
    searchTerm,
    categoryFilter,
    ownershipFilter,
    currentPage: currentPage.toString(),
    itemsPerPage: itemsPerPage.toString(),
    sortBy,
  }).toString();

  const response = await apiCall(`/exercises?${queryParams}`, {
    method: 'GET',
  });

  const parsedExercises = response.exercises.map((exercise: Exercise) => ({
    ...exercise,
    equipment: parseJsonArray(exercise.equipment),
    primary_muscles: parseJsonArray(exercise.primary_muscles),
    secondary_muscles: parseJsonArray(exercise.secondary_muscles),
    instructions: parseJsonArray(exercise.instructions),
    images: parseJsonArray(exercise.images),
  }));

  const validatedExercises = z
    .array(exerciseSnapshotResponseSchema)
    .parse(parsedExercises);

  return {
    exercises: validatedExercises,
    totalCount: response.totalCount,
  };
};

export const createExercise = async (
  payload: ExercisePayload | FormData
): Promise<Exercise> => {
  if (payload instanceof FormData) {
    return apiCall('/exercises', {
      method: 'POST',
      body: payload,
      isFormData: true, // Custom flag to indicate FormData
    });
  } else {
    return apiCall('/exercises', {
      method: 'POST',
      body: payload,
    });
  }
};

export const updateExercise = async (
  id: string,
  payload: Partial<ExercisePayload> | FormData
): Promise<Exercise> => {
  if (payload instanceof FormData) {
    return apiCall(`/exercises/${id}`, {
      method: 'PUT',
      body: payload,
      isFormData: true,
    });
  } else {
    return apiCall(`/exercises/${id}`, {
      method: 'PUT',
      body: payload,
    });
  }
};

export const deleteExercise = async (
  id: string,
  mode: ExerciseDeleteMode = 'delete',
  clientDate?: string
): Promise<{ message?: string; status?: string } | void> => {
  const params = new URLSearchParams({ mode });
  if (clientDate) {
    params.set('clientDate', clientDate);
  }
  return apiCall(`/exercises/${id}?${params.toString()}`, {
    method: 'DELETE',
  });
};

export const updateExerciseShareStatus = async (
  id: string,
  sharedWithPublic: boolean
): Promise<Exercise> => {
  const payload = new FormData();
  payload.append(
    'exerciseData',
    JSON.stringify({ shared_with_public: sharedWithPublic })
  );
  return apiCall(`/exercises/${id}`, {
    method: 'PUT',
    body: payload,
    isFormData: true,
  });
};

export const getExerciseDeletionImpact = async (
  exerciseId: string
): Promise<ExerciseDeletionImpact> => {
  const response = await apiCall(`/exercises/${exerciseId}/deletion-impact`, {
    method: 'GET',
  });
  // Normalize shape: server may return counts; build isUsedByOthers based on otherUserReferences
  const otherUserRefs =
    response.otherUserReferences ?? response.otherUserReferencesCount ?? 0;
  return {
    exerciseEntriesCount: response.exerciseEntriesCount ?? 0,
    workoutPlansCount: response.workoutPlansCount ?? 0,
    workoutPresetsCount: response.workoutPresetsCount ?? 0,
    totalReferences: response.totalReferences ?? 0,
    isUsedByOthers: (otherUserRefs || 0) > 0,
    otherUserReferences: otherUserRefs || 0,
  } as ExerciseDeletionImpact;
};

export const updateExerciseEntriesSnapshot = async (
  exerciseId: string
): Promise<void> => {
  return apiCall(`/exercises/update-snapshot`, {
    method: 'POST',
    body: { exerciseId },
  });
};

export const getExerciseById = async (id: string): Promise<Exercise> => {
  const response = await apiCall(`/exercises/${id}`, {
    method: 'GET',
  });
  // Ensure arrays are parsed correctly
  return {
    ...response,
    equipment: parseJsonArray(response.equipment),
    primary_muscles: parseJsonArray(response.primary_muscles),
    secondary_muscles: parseJsonArray(response.secondary_muscles),
    instructions: parseJsonArray(response.instructions),
    images: parseJsonArray(response.images),
  };
};

interface ExerciseImportConflict {
  status?: number;
  data?: { duplicates?: { name: string }[] };
}

const isExerciseImportConflict = (
  error: unknown
): error is ExerciseImportConflict =>
  !!error &&
  typeof error === 'object' &&
  (error as ExerciseImportConflict).status === 409 &&
  Array.isArray((error as ExerciseImportConflict).data?.duplicates);

interface ExerciseImportRateLimit {
  status?: number;
  retryAfter?: number;
}

const isExerciseImportRateLimit = (
  error: unknown
): error is ExerciseImportRateLimit =>
  !!error &&
  typeof error === 'object' &&
  (error as ExerciseImportRateLimit).status === 429;

const MAX_IMPORT_RATE_LIMIT_RETRIES = 3;

// Splits exercises into requests the server accepts: at most
// EXERCISE_IMPORT_MAX_ROWS exercises and EXERCISE_IMPORT_MAX_IMAGES image URLs
// each. One exercise over the per-exercise image limit is left for the server
// to refuse with its own message.
const exerciseImportBatches = <T extends { images?: unknown }>(
  exercises: readonly T[]
): T[][] => {
  const batches: T[][] = [];
  let current: T[] = [];
  let images = 0;
  for (const exercise of exercises) {
    const count = exerciseImportImageUrls(exercise.images).length;
    if (
      current.length > 0 &&
      (current.length >= EXERCISE_IMPORT_MAX_ROWS ||
        images + count > EXERCISE_IMPORT_MAX_IMAGES)
    ) {
      batches.push(current);
      current = [];
      images = 0;
    }
    current.push(exercise);
    images += count;
  }
  batches.push(current);
  return batches;
};

export const importExercisesFromJson = async (
  exercises: Omit<ExerciseCSVData, 'id'>[]
): Promise<unknown> => {
  // The server takes a limited number of exercises and images per request,
  // so a large file goes in several requests. Duplicates are reported per
  // request; they are gathered and reported once at the end, as for a single
  // request.
  // An exercise over the per-exercise image limit would be refused only with
  // its own request, after earlier requests were saved; check it first so
  // nothing is saved from a file the server would refuse. The mutation's
  // error handler shows the message.
  const tooManyImages = exercises.find(
    (exercise) =>
      exerciseImportImageUrls(exercise['images']).length >
      EXERCISE_IMPORT_MAX_IMAGES_PER_ROW
  );
  if (tooManyImages) {
    const description = i18n.t(
      'exercise.addExerciseDialog.importTooManyImagesDescription',
      '{{name}} lists {{count}} images. Each exercise can have at most {{max}}. Nothing was imported.',
      {
        name: tooManyImages['name'],
        count: exerciseImportImageUrls(tooManyImages['images']).length,
        max: EXERCISE_IMPORT_MAX_IMAGES_PER_ROW,
      }
    );
    throw new Error(description);
  }
  let conflict: ExerciseImportConflict | null = null;
  const duplicates: { name: string }[] = [];
  let lastResult: unknown = null;
  for (const batch of exerciseImportBatches(exercises)) {
    let rateLimitRetries = 0;
    while (true) {
      try {
        lastResult = await apiCall('/exercises/import-json', {
          method: 'POST',
          body: { exercises: batch },
        });
        break;
      } catch (error) {
        if (isExerciseImportConflict(error)) {
          conflict ??= error;
          duplicates.push(...(error.data?.duplicates ?? []));
          break;
        }
        if (
          isExerciseImportRateLimit(error) &&
          rateLimitRetries < MAX_IMPORT_RATE_LIMIT_RETRIES
        ) {
          rateLimitRetries += 1;
          const retryAfterSeconds =
            typeof error.retryAfter === 'number' &&
            Number.isFinite(error.retryAfter) &&
            error.retryAfter > 0
              ? error.retryAfter
              : 1;
          await new Promise<void>((resolve) =>
            setTimeout(resolve, retryAfterSeconds * 1000)
          );
          continue;
        }
        throw error;
      }
    }
  }
  if (conflict) {
    throw Object.assign(conflict, {
      data: { ...conflict.data, duplicates },
    });
  }
  return lastResult;
};
export const importExerciseHistory = async (
  entries: HistoryImportEntry[],
  ownerUserId?: string | null
): Promise<unknown> => {
  return apiCall('/exercise-entries/import-history-csv', {
    method: 'POST',
    body: { entries },
    headers: ownerUserId
      ? { 'x-on-behalf-of-user-id': ownerUserId }
      : undefined,
    suppressErrorToast: true,
  });
};

/** Uploads FIT, GPX or TCX files; the route is named after its first format. */
export const importFitFiles = async ({
  files,
  allowDuplicates = false,
}: {
  files: File[];
  allowDuplicates?: boolean;
}): Promise<ImportFitResponse> => {
  const formData = new FormData();
  if (allowDuplicates) formData.append('allowDuplicates', 'true');
  for (const file of files) {
    formData.append('files', file);
  }
  return apiCall('/exercise-entries/import-fit', {
    method: 'POST',
    body: formData,
    isFormData: true,
  }) as Promise<ImportFitResponse>;
};

// The files live in /public, so the URLs are not content-hashed. Bump a
// figure's version when its drawing changes or browsers keep the old one.
export const BODY_MAP_SVG_VERSION: Record<BodyFigure, string> = {
  male: 'lats1',
  female: 'f1',
};

export const getBodyMapSvg = async (
  figure: BodyFigure = 'male'
): Promise<string> => {
  const response = await fetch(
    `/images/muscle-${figure}.svg?v=${BODY_MAP_SVG_VERSION[figure]}`
  );
  if (!response.ok) {
    throw new Error('Failed to fetch SVG');
  }
  return response.text();
};
