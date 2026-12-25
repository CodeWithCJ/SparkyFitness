/**
 * The seasonal days (Christmas, New Year) and the Year in Review window, on
 * calendar-day strings in the person's own time zone. Both apps read these, so
 * they agree on which day shows what.
 */

export type Season = 'christmas' | 'newYear';

const CHRISTMAS_DAYS = ['12-24', '12-25', '12-26'];
const NEW_YEAR_DAYS = ['12-31', '01-01', '01-02'];

/** How long the snow or fireworks play after the app opens, then they stop. */
export const SEASONAL_EFFECT_SECONDS = 30;

/** The effect's season on this day (YYYY-MM-DD), or null on any other day. */
export function seasonForDay(day: string): Season | null {
  const monthDay = day.slice(5);
  if (CHRISTMAS_DAYS.includes(monthDay)) return 'christmas';
  if (NEW_YEAR_DAYS.includes(monthDay)) return 'newYear';
  return null;
}

/**
 * The year a Year in Review opens on: the one last month belongs to. January
 * still shows the year just ended; from February it is the current one.
 */
export function yearInReviewYear(day: string): number {
  const year = Number(day.slice(0, 4));
  return day.slice(5, 7) === '01' ? year - 1 : year;
}

/** How many years before the current one Year in Review can be opened for. */
export const YEAR_IN_REVIEW_PAST_YEARS = 5;

/** Whether the home screen offers Year in Review: Dec 26 to Jan 15. */
export function isYearInReviewPromoted(day: string): boolean {
  const monthDay = day.slice(5);
  return monthDay >= '12-26' || monthDay <= '01-15';
}

export interface SeasonalParticle {
  /** Left edge, percent of the screen width. */
  x: number;
  /** 0 small, 1 medium, 2 large. */
  size: 0 | 1 | 2;
  opacity: number;
  /** Seconds to cross the screen. */
  fallSeconds: number;
  /** How far into its fall it starts (0-1), so the screen is filled at once. */
  offset: number;
  /** Sideways sway in pixels, either way. */
  sway: number;
}

/** Narrow screens draw the first this many; wide ones draw all of them. */
export const SEASONAL_PARTICLES_NARROW = 18;

/**
 * Fixed rather than random, so a render is repeatable and the two apps look
 * alike. The first `SEASONAL_PARTICLES_NARROW` are spread across the width on
 * their own.
 */
export const SEASONAL_PARTICLES: readonly SeasonalParticle[] = (
  [
    [4, 1, 0.5, 14, 0.05, 14],
    [11, 0, 0.35, 18, 0.62, 8],
    [17, 2, 0.4, 12, 0.31, 18],
    [23, 0, 0.55, 16, 0.84, 10],
    [29, 1, 0.3, 19, 0.47, 12],
    [34, 0, 0.45, 13, 0.12, 9],
    [40, 2, 0.35, 15, 0.71, 16],
    [46, 0, 0.6, 17, 0.26, 7],
    [52, 1, 0.45, 12, 0.93, 15],
    [58, 0, 0.3, 20, 0.55, 11],
    [63, 1, 0.55, 15, 0.19, 13],
    [69, 0, 0.4, 14, 0.77, 8],
    [74, 2, 0.3, 17, 0.4, 20],
    [80, 0, 0.5, 13, 0.67, 10],
    [85, 1, 0.35, 18, 0.02, 14],
    [90, 0, 0.6, 16, 0.89, 9],
    [94, 1, 0.4, 13, 0.35, 12],
    [97, 0, 0.3, 19, 0.6, 7],
    [7, 0, 0.3, 17, 0.9, 9],
    [14, 1, 0.45, 15, 0.45, 12],
    [26, 2, 0.25, 13, 0.08, 17],
    [32, 0, 0.5, 19, 0.73, 8],
    [43, 1, 0.3, 16, 0.5, 11],
    [49, 0, 0.45, 12, 0.66, 10],
    [55, 2, 0.3, 18, 0.15, 19],
    [66, 0, 0.55, 14, 0.96, 7],
    [72, 1, 0.35, 20, 0.24, 13],
    [77, 0, 0.4, 15, 0.52, 9],
    [88, 2, 0.25, 12, 0.81, 16],
    [99, 0, 0.45, 17, 0.29, 8],
  ] as const
).map(([x, size, opacity, fallSeconds, offset, sway]) => ({
  x,
  size,
  // Raised so the flakes read on the light background.
  opacity: Math.min(0.95, opacity + 0.35),
  fallSeconds,
  offset,
  sway,
}));

/** New Year fireworks: small bursts that open and fade at fixed spots. */
export interface SeasonalFirework {
  /** Centre, percent of the screen. */
  x: number;
  y: number;
  /** How far the sparks travel, in pixels. */
  radius: number;
  /** Seconds before the first burst, and between one burst and the next. */
  delaySeconds: number;
  periodSeconds: number;
  color: string;
}

export const SEASONAL_FIREWORK_SPARKS = 12;

export const SEASONAL_FIREWORKS: readonly SeasonalFirework[] = [
  {
    x: 22,
    y: 18,
    radius: 54,
    delaySeconds: 0,
    periodSeconds: 3.2,
    color: '#f59e0b',
  },
  {
    x: 76,
    y: 28,
    radius: 46,
    delaySeconds: 0.9,
    periodSeconds: 3.6,
    color: '#ec4899',
  },
  {
    x: 48,
    y: 12,
    radius: 62,
    delaySeconds: 1.8,
    periodSeconds: 4,
    color: '#3b82f6',
  },
  {
    x: 30,
    y: 58,
    radius: 42,
    delaySeconds: 2.5,
    periodSeconds: 3.8,
    color: '#10b981',
  },
  {
    x: 80,
    y: 66,
    radius: 50,
    delaySeconds: 1.3,
    periodSeconds: 4.4,
    color: '#8b5cf6',
  },
];
