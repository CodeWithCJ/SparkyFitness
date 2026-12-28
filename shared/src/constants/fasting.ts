/**
 * How long a meal may last before an automatically calculated fast starts
 * (#4046), in minutes. 0 is off: the fast starts at the last food's time.
 * The server accepts 0 to 60; 60 is the most because a completed automatic
 * fast is matched to its saved row within 60 minutes of its start.
 */
export const FASTING_MEAL_DURATION_OPTIONS = [0, 15, 30, 45, 60] as const;
export const FASTING_MEAL_DURATION_MAX_MINUTES = 60;
