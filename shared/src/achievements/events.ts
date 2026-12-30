/**
 * Limited-time awards, one Markdown file each in the repo-root `awards/`
 * folder. `shared/scripts/build-awards.ts` checks those files with this schema
 * and writes the list servers fetch (`awards/index.json`) and the copy a
 * release carries (`awardEvents.generated.ts`). An award is a badge, never XP.
 */
import { z } from 'zod';
import { addDays, daysBetween, isDayString } from '../utils/timezone.ts';
import type { AchievementDayFacts } from './scoreDay.ts';
import type { AchievementFactsByDay } from './week.ts';

export const AWARD_EVENTS_FORMAT = 1;
export const AWARD_EVENT_MAX_DAYS = 62;
export const AWARD_EVENTS_MAX = 100;
/** Late syncs still count for this many days after the last one. */
export const AWARD_EVENT_GRACE_DAYS = 2;
/** People are told about an event this many days before it starts. */
export const AWARD_EVENT_PREVIEW_DAYS = 45;

/**
 * What an event may count, with the most it may ask for per day. Nothing here
 * rewards weight, eating less or fasting, and there is no way to add it from
 * the folder.
 */
export const AWARD_EVENT_GOALS = {
  active_days: { perDay: 1, wholeDays: true },
  workouts: { perDay: 1, wholeDays: true },
  days_logged: { perDay: 1, wholeDays: true },
  sleep_nights: { perDay: 1, wholeDays: true },
  active_minutes: { perDay: 60, wholeDays: false },
  distance_km: { perDay: 8, wholeDays: false },
  steps: { perDay: 12_000, wholeDays: false },
} as const;
export type AwardEventGoal = keyof typeof AWARD_EVENT_GOALS;
const goalIds = Object.keys(AWARD_EVENT_GOALS) as [
  AwardEventGoal,
  ...AwardEventGoal[],
];

export const AWARD_EVENT_ICONS = [
  'star',
  'gift',
  'sparkles',
  'snowflake',
  'sun',
  'flower',
  'leaf',
  'heart',
  'trophy',
  'medal',
  'mountain',
  'footprints',
] as const;
export type AwardEventIcon = (typeof AWARD_EVENT_ICONS)[number];

export const AWARD_EVENT_COLORS = [
  'blue',
  'green',
  'orange',
  'purple',
  'red',
  'teal',
] as const;
export type AwardEventColor = (typeof AWARD_EVENT_COLORS)[number];

/** How a limited-event badge looks; its text comes from the event itself. */
export const awardBadgeEventSchema = z.object({
  title: z.string(),
  icon: z.enum(AWARD_EVENT_ICONS),
  color: z.enum(AWARD_EVENT_COLORS),
});
export type AwardBadgeEvent = z.infer<typeof awardBadgeEventSchema>;

const day = z.string().refine(isDayString, 'Must be YYYY-MM-DD');
/** Shown as plain text, on one line. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\p{Cc}<>]/u.test(s), 'Plain text only');

/** Days in the event that may be asked for: one rest day in every seven. */
const countableDays = (days: number) =>
  days <= 7 ? days : days - Math.floor(days / 7);

export const awardEventSchema = z
  .strictObject({
    /** Never reused: the badge a person keeps is filed under it. */
    id: z
      .string()
      .max(60)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    /** False stops new awards; badges already earned stay. */
    active: z.boolean(),
    title: line(60),
    description: line(280),
    starts: day,
    ends: day,
    goal: z.enum(goalIds),
    target: z.number().int().positive(),
    icon: z.enum(AWARD_EVENT_ICONS),
    color: z.enum(AWARD_EVENT_COLORS),
  })
  .superRefine((event, ctx) => {
    if (!isDayString(event.starts) || !isDayString(event.ends)) return;
    const days = daysBetween(event.starts, event.ends) + 1;
    if (days < 1 || days > AWARD_EVENT_MAX_DAYS) {
      ctx.addIssue({
        code: 'custom',
        path: ['ends'],
        message: `An event lasts 1 to ${AWARD_EVENT_MAX_DAYS} days`,
      });
      return;
    }
    const most = countableDays(days) * AWARD_EVENT_GOALS[event.goal].perDay;
    if (event.target > most)
      ctx.addIssue({
        code: 'custom',
        path: ['target'],
        message: `At most ${most} ${event.goal} in ${days} days, so there is time to rest`,
      });
  });
export type AwardEvent = z.infer<typeof awardEventSchema>;

/**
 * The events of a fetched list this server understands. An event it does not
 * (a goal added later) is left out and the rest are kept; a list in another
 * format gives null.
 */
export function readAwardEvents(raw: unknown): AwardEvent[] | null {
  const file = z
    .object({
      format: z.literal(AWARD_EVENTS_FORMAT),
      events: z.array(z.unknown()).max(AWARD_EVENTS_MAX),
    })
    .safeParse(raw);
  if (!file.success) return null;
  const seen = new Set<string>();
  return file.data.events.flatMap((candidate) => {
    const parsed = awardEventSchema.safeParse(candidate);
    if (!parsed.success || seen.has(parsed.data.id)) return [];
    seen.add(parsed.data.id);
    return [parsed.data];
  });
}

const BADGE_PREFIX = 'event:';
export const awardEventBadgeId = (eventId: string): string =>
  `${BADGE_PREFIX}${eventId}`;
export const awardEventIdOfBadge = (badge: string): string | null =>
  badge.startsWith(BADGE_PREFIX) ? badge.slice(BADGE_PREFIX.length) : null;

function eventValue(goal: AwardEventGoal, f: AchievementDayFacts): number {
  switch (goal) {
    case 'active_days':
      return Number(f.active);
    case 'workouts':
      return f.workouts;
    case 'days_logged':
      return Number(f.logged);
    case 'sleep_nights':
      return Number(f.sleptEnough);
    case 'active_minutes':
      return f.minutes;
    case 'distance_km':
      // Summed in metres: adding kilometres as fractions can fall short of an
      // exactly reached target.
      return f.distanceM;
    case 'steps':
      return f.steps;
  }
}

export interface AwardEventProgress {
  progress: number;
  /** The day the target was reached. */
  completedOn: string | null;
}

/** Counts the person's own calendar days, from their start day on. */
export function awardEventProgress(
  event: Pick<AwardEvent, 'starts' | 'ends' | 'goal' | 'target'>,
  facts: AchievementFactsByDay
): AwardEventProgress {
  const scale = event.goal === 'distance_km' ? 1000 : 1;
  let total = 0;
  let completedOn: string | null = null;
  const days = [...facts].sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [on, f] of days) {
    if (on < event.starts || on > event.ends) continue;
    total += eventValue(event.goal, f);
    if (completedOn === null && total >= event.target * scale) completedOn = on;
  }
  return { progress: Math.floor((total / scale) * 10) / 10, completedOn };
}

export type AwardEventState = 'upcoming' | 'running' | 'ended';
export function awardEventState(
  event: Pick<AwardEvent, 'starts' | 'ends'>,
  today: string
): AwardEventState {
  if (today < event.starts) return 'upcoming';
  return today > event.ends ? 'ended' : 'running';
}

/** Whether the badge can still be earned on `today`, late syncs included. */
export const isAwardEventOpen = (
  event: Pick<AwardEvent, 'active' | 'starts' | 'ends'>,
  today: string
): boolean =>
  event.active &&
  today >= event.starts &&
  today <= addDays(event.ends, AWARD_EVENT_GRACE_DAYS);
