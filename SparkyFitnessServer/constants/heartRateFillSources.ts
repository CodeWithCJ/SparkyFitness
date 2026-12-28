/** Entry sources whose workouts carry no heart rate of their own. */
export const SOURCES_WITHOUT_HEART_RATE = ['Liftosaur', 'Hevy'] as const;

/**
 * Entry sources that import a workout as one entry, not a session, and only
 * sometimes with heart rate. An activity that has its own is left alone.
 */
export const SINGLE_ENTRY_SOURCES = ['Strava'] as const;

/**
 * The source a watch's own upload to an entry keeps its series under. Readings
 * tagged with an entry under this name were measured for it, not picked by the
 * fill, which leaves readings under the source they came from.
 */
export const WATCH_SERIES_SOURCE = 'SparkyFitness Watch';
