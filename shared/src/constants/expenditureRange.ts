/**
 * Limits for the expenditure history (`GET /api/adaptive-tdee/range`).
 *
 * The estimate cannot move faster than `ADAPTIVE_TDEE_STABILITY_MAX_DAILY_CHANGE_KCAL`
 * a day (about 36 kcal), so a point a week loses almost nothing a chart can show. The
 * server therefore answers a long range with one point every `EXPENDITURE_WEEKLY_STEP_DAYS`
 * days instead of computing every single day.
 */

/** Ranges up to this many days are answered one point per day by `granularity=auto`. */
export const EXPENDITURE_DAILY_MAX_DAYS = 186;

/** The longest range the route accepts: five years and a day of slack. */
export const EXPENDITURE_RANGE_MAX_DAYS = 1830;

/** Spacing of the points of a weekly range, counted back from its end day. */
export const EXPENDITURE_WEEKLY_STEP_DAYS = 7;
