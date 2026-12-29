import {
  isUserOriginatedSource,
  type HealthMetricSamples,
} from '@workspace/shared';
import type { DailyExerciseEntry } from '@/types/reports';

const sessionIdOf = (entry: DailyExerciseEntry): string | null =>
  typeof entry['exercise_preset_entry_id'] === 'string'
    ? entry['exercise_preset_entry_id']
    : null;

const exerciseNameOf = (entry: DailyExerciseEntry): string =>
  entry.exercises?.name ||
  (typeof entry['exercise_name'] === 'string' ? entry['exercise_name'] : '');

/**
 * An import with one duration for the whole workout (Liftosaur, Hevy) puts it,
 * and the heart rate, on one entry of the session; the others get 0 minutes
 * and only match readings at the session's start. Those are left out while
 * another entry of the session is listed, so the workout is listed once.
 */
export function withoutSessionPlaceholders(
  entries: DailyExerciseEntry[],
  hrSampleBuckets: readonly HealthMetricSamples[]
): DailyExerciseEntry[] {
  const taggedIds = new Set<string>();
  for (const bucket of hrSampleBuckets) {
    if (!Array.isArray(bucket.samples)) continue;
    for (const sample of bucket.samples) {
      const { ex } = sample as { ex?: unknown };
      if (typeof ex === 'string') taggedIds.add(ex);
    }
  }
  const isPlaceholder = (entry: DailyExerciseEntry) =>
    Number(entry.duration_minutes || 0) <= 0 &&
    Number(entry['avg_heart_rate'] || 0) <= 0 &&
    Number(entry['max_heart_rate'] || 0) <= 0 &&
    !taggedIds.has(entry.id) &&
    !taggedIds.has(exerciseNameOf(entry));

  // The entry that stays when a session has nothing but placeholders.
  const keptBySession = new Map<string, DailyExerciseEntry>();
  for (const entry of entries) {
    const sessionId = sessionIdOf(entry);
    if (!sessionId) continue;
    const kept = keptBySession.get(sessionId);
    if (!kept || (isPlaceholder(kept) && !isPlaceholder(entry))) {
      keptBySession.set(sessionId, entry);
    }
  }
  return entries.filter((entry) => {
    const sessionId = sessionIdOf(entry);
    return (
      !sessionId ||
      !isPlaceholder(entry) ||
      keptBySession.get(sessionId) === entry
    );
  });
}

/**
 * Display name per entry id. An entry listed alone for its session stands for
 * the whole workout and gets the session's name, except in a session logged in
 * the app, where time or heart rate on an entry is that exercise's own. When
 * several exercises of a session are listed, each keeps its own name so they
 * can be told apart.
 */
export function workoutNamesById(
  entries: DailyExerciseEntry[],
  listed: DailyExerciseEntry[],
  fallback: string
): Map<string, string> {
  const listedPerSession = new Map<string, number>();
  for (const entry of listed) {
    const sessionId = sessionIdOf(entry);
    if (sessionId) {
      listedPerSession.set(
        sessionId,
        (listedPerSession.get(sessionId) ?? 0) + 1
      );
    }
  }
  return new Map(
    entries.map((entry) => {
      const sessionId = sessionIdOf(entry);
      const sessionName = entry['exercise_preset_entry_name'];
      const standsForSession =
        sessionId !== null && (listedPerSession.get(sessionId) ?? 0) <= 1;
      const hasOwnData =
        Number(entry.duration_minutes || 0) > 0 ||
        Number(entry['avg_heart_rate'] || 0) > 0 ||
        Number(entry['max_heart_rate'] || 0) > 0;
      const loggedInApp = isUserOriginatedSource(
        String(entry['exercise_source'] ?? '')
      );
      const useSessionName = standsForSession && !(loggedInApp && hasOwnData);
      return [
        entry.id,
        (useSessionName && typeof sessionName === 'string'
          ? sessionName
          : '') ||
          exerciseNameOf(entry) ||
          fallback,
      ];
    })
  );
}
