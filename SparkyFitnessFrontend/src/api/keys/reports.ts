import type {
  CompareQuery,
  CompareSinceMedicationQuery,
  CompareSinceQuery,
} from '@workspace/shared';

export const reportKeys = {
  all: ['reports'] as const,
  allRaces: ['reports', 'races'] as const,
  races: (userId?: string) => ['reports', 'races', 'log', userId] as const,
  raceRuns: (date: string, userId?: string) =>
    ['reports', 'races', 'runs', date, userId] as const,
  savedRoutes: (userId?: string) => ['reports', 'savedRoutes', userId] as const,
  savedRoute: (id: string, userId?: string) =>
    ['reports', 'savedRoute', id, userId] as const,
  stress: {
    all: ['reports', 'stress'] as const,
    raw: (userId?: string) => ['reports', 'stress', 'raw', { userId }] as const,
  },
  core: (startDate: string, endDate: string, userId?: string) =>
    ['reports', 'core', startDate, endDate, { userId }] as const,
  calorieBalance: (startDate: string, endDate: string, userId?: string) =>
    ['reports', 'calorieBalance', startDate, endDate, { userId }] as const,
  adaptiveTdeeRange: (startDate: string, endDate: string, userId?: string) =>
    ['reports', 'adaptiveTdeeRange', startDate, endDate, { userId }] as const,
  customReports: (userId?: string) =>
    ['reports', 'customReports', { userId }] as const,
  customReportData: (
    metrics: readonly string[],
    startDate: string,
    endDate: string,
    userId?: string
  ) =>
    [
      'reports',
      'customReportData',
      [...metrics].sort().join(','),
      startDate,
      endDate,
      { userId },
    ] as const,
  exerciseDashboard: (
    startDate: string,
    endDate: string,
    userId?: string,
    equipment?: string | null,
    muscle?: string | null,
    exercise?: string | null
  ) =>
    [
      'reports',
      'exerciseDashboard',
      startDate,
      endDate,
      { userId, equipment, muscle, exercise },
    ] as const,
  bestEfforts: (userId?: string) =>
    ['reports', 'bestEfforts', { userId }] as const,
  trainingConsistency: (userId?: string, modality = 'all') =>
    ['reports', 'trainingConsistency', { userId, modality }] as const,
  strengthVolume: (userId?: string, weekStart?: string) =>
    ['reports', 'strengthVolume', { userId, weekStart }] as const,
  /** Prefix of every daily-scores query, to invalidate them all after a change. */
  dailyScoresAll: ['reports', 'dailyScores'] as const,
  /** Prefix of every readiness query. */
  fitnessFatigueAll: ['reports', 'fitnessFatigue'] as const,
  dailyScores: (date: string, userId?: string) =>
    ['reports', 'dailyScores', date, { userId }] as const,
  dailyScoresRange: (start: string, end: string, userId?: string) =>
    ['reports', 'dailyScores', 'range', start, end, { userId }] as const,
  fitnessFatigue: (userId?: string) =>
    ['reports', 'fitnessFatigue', { userId }] as const,
  runEstimates: (userId?: string) =>
    ['reports', 'runEstimates', { userId }] as const,
  yearInReview: (year: number, userId?: string) =>
    ['reports', 'yearInReview', year, { userId }] as const,
  alcoholWeek: (date: string, userId?: string) =>
    ['reports', 'alcoholWeek', date, { userId }] as const,
  hydrationNutritionRange: (
    startDate: string,
    endDate: string,
    userId?: string
  ) =>
    [
      'reports',
      'hydrationNutritionRange',
      startDate,
      endDate,
      { userId },
    ] as const,
  compare: (query: CompareQuery, userId?: string) =>
    [
      'reports',
      'compare',
      query.a,
      query.b,
      query.mode,
      query.timing,
      query.start,
      query.end,
      { userId },
    ] as const,
  compareSince: (query: CompareSinceQuery, userId?: string) =>
    [
      'reports',
      'compareSince',
      query.a,
      query.b,
      query.habitStart ?? null,
      query.line ?? null,
      { userId },
    ] as const,
  insights: (
    routines: boolean,
    mindfulness: boolean,
    today: string,
    userId?: string
  ) =>
    ['reports', 'insights', routines, mindfulness, today, { userId }] as const,
  trainingCalendars: ['reports', 'trainingCalendar'] as const,
  trainingCalendar: (start: string, end: string, userId?: string) =>
    ['reports', 'trainingCalendar', start, end, { userId }] as const,
  compareAll: ['reports', 'compare'] as const,
  compareSinceAll: ['reports', 'compareSince'] as const,
  compareSinceMedicationAll: ['reports', 'compareSinceMedication'] as const,
  compareSinceMedication: (
    query: CompareSinceMedicationQuery,
    userId?: string
  ) =>
    [
      'reports',
      'compareSinceMedication',
      query.medicationId,
      query.b,
      query.habitStart ?? null,
      query.line ?? null,
      { userId },
    ] as const,
  workoutDays: (startDate: string, endDate: string, userId?: string) =>
    ['reports', 'workoutDays', startDate, endDate, { userId }] as const,
};
