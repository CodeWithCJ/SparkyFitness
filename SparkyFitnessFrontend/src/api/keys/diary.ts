export const mealTypeKeys = {
  all: ['mealTypes'] as const,
  lists: () => [...mealTypeKeys.all, 'list'] as const,
  impact: (id: string) => [...mealTypeKeys.all, 'impact', id] as const,
};

export const dailyProgressKeys = {
  all: ['dailyProgress'] as const,
  steps: (date: string) => [...dailyProgressKeys.all, 'steps', date] as const,
  measurements: {
    mostRecent: (type: string, onDate?: string) =>
      [
        ...dailyProgressKeys.all,
        'measurements',
        'recent',
        type,
        ...(onDate ? [onDate] : []),
      ] as const,
  },
  adaptiveTdee: (date: string) =>
    [...dailyProgressKeys.all, 'adaptiveTdee', date] as const,
  summary: (date: string) =>
    [...dailyProgressKeys.all, 'summary', date] as const,
};

export const foodEntryKeys = {
  all: ['foodEntries'] as const,
  byDate: (date: string) => [...foodEntryKeys.all, 'date', date] as const,
  foodIntake: (date: string) =>
    [...foodEntryKeys.all, 'foodIntake', date] as const,
  lastCooked: (foodId: string) =>
    [...foodEntryKeys.all, 'lastCooked', foodId] as const,
};

export const foodEntryMealKeys = {
  all: ['foodEntryMeals'] as const,
  byDate: (date: string) => [...foodEntryMealKeys.all, 'date', date] as const,
  details: () => [...foodEntryMealKeys.all, 'detail'] as const,
  detail: (id: string) => [...foodEntryMealKeys.details(), id] as const,
};

export const diaryReportKeys = {
  all: ['diaryReports'] as const,
  nutritionTrends: () =>
    [...diaryReportKeys.all, 'mini-nutrition-trends'] as const,
  nutritionTrendDetail: (userId: string, startDate: string, endDate: string) =>
    [...diaryReportKeys.nutritionTrends(), userId, startDate, endDate] as const,
};

export const waterIntakeKeys = {
  all: ['waterIntake'] as const,
  daily: (date: string, userId: string) =>
    [...waterIntakeKeys.all, date, userId] as const,
  log: (date: string, userId: string) =>
    [...waterIntakeKeys.all, 'log', date, userId] as const,
  goals: (date: string, userId: string) =>
    ['goals', 'water', date, userId] as const,
};

export const caffeineKeys = {
  all: ['caffeine'] as const,
  active: (date: string, userId?: string) =>
    [...caffeineKeys.all, 'active', date, userId ?? 'current'] as const,
};

export const bloodAlcoholKeys = {
  all: ['bloodAlcohol'] as const,
  estimate: (date: string) =>
    [...bloodAlcoholKeys.all, 'estimate', date] as const,
};

export const dailyCompletenessKeys = {
  all: ['dailyCompleteness'] as const,
  day: (date: string) => [...dailyCompletenessKeys.all, 'day', date] as const,
};

export const journalKeys = {
  all: ['journal'] as const,
  lists: () => [...journalKeys.all, 'list'] as const,
  list: (filters: {
    startDate?: string;
    endDate?: string;
    category?: string;
    search?: string;
    tag?: string;
    status?: string;
    limit?: number;
  }) =>
    [
      ...journalKeys.lists(),
      filters.startDate ?? '',
      filters.endDate ?? '',
      filters.category ?? '',
      filters.search ?? '',
      filters.tag ?? '',
      filters.status ?? '',
    ] as const,
  stats: (today: string) => [...journalKeys.all, 'stats', today] as const,
  prompts: () => [...journalKeys.all, 'prompts'] as const,
};
