import { todayInZone } from '@workspace/shared';
import goalRepository from '../models/goalRepository.js';
import goalService from '../services/goalService.js';
import preferenceService from '../services/preferenceService.js';
import { goalCascadeEnd } from '../utils/goalCascade.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { normalizeDayKeywords } from './tools/dates.js';
import { dayString } from './tools/formatting.js';

/** The old and new values an override card shows. */

type Row = Record<string, unknown>;

export function shortDay(value: unknown): string {
  const day =
    value instanceof Date
      ? value
      : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
        ? new Date(`${value.slice(0, 10)}T12:00:00Z`)
        : undefined;
  return day && Number.isFinite(day.getTime())
    ? new Intl.DateTimeFormat('en', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(day)
    : '';
}

export const GOAL_FIELDS: Readonly<
  Record<string, { label: string; unit: string }>
> = {
  calories: { label: 'Calories', unit: 'kcal' },
  protein: { label: 'Protein', unit: 'g' },
  carbs: { label: 'Carbs', unit: 'g' },
  fat: { label: 'Fat', unit: 'g' },
  water_goal_ml: { label: 'Water', unit: 'ml' },
  saturated_fat: { label: 'Saturated fat', unit: 'g' },
  polyunsaturated_fat: { label: 'Polyunsaturated fat', unit: 'g' },
  monounsaturated_fat: { label: 'Monounsaturated fat', unit: 'g' },
  trans_fat: { label: 'Trans fat', unit: 'g' },
  cholesterol: { label: 'Cholesterol', unit: 'mg' },
  sodium: { label: 'Sodium', unit: 'mg' },
  potassium: { label: 'Potassium', unit: 'mg' },
  dietary_fiber: { label: 'Fiber', unit: 'g' },
  sugars: { label: 'Sugars', unit: 'g' },
  vitamin_a: { label: 'Vitamin A', unit: 'µg' },
  vitamin_c: { label: 'Vitamin C', unit: 'mg' },
  calcium: { label: 'Calcium', unit: 'mg' },
  iron: { label: 'Iron', unit: 'mg' },
  caffeine_mg: { label: 'Caffeine', unit: 'mg' },
  alcohol_g: { label: 'Alcohol', unit: 'g' },
  added_sugars: { label: 'Added sugars', unit: 'g' },
};

const amount = (value: unknown, unit: string) =>
  value === null || value === undefined || value === ''
    ? 'not set'
    : `${Math.round(Number(value) * 10) / 10} ${unit}`;

/** Every goal that differs between two snapshots, e.g. for the tool's reply. */
export function savedGoalChanges(before: Row, after: Row): string[] {
  return Object.entries(GOAL_FIELDS).flatMap(([key, { label, unit }]) => {
    const from = amount(before[key], unit);
    const to = amount(after[key], unit);
    return from === to ? [] : [`${label} ${from} → ${to}`];
  });
}

/** "Protein 192.5 g → 150 g, from Dec 18" for a set_goals call. */
export async function goalChangeSummary(
  args: Row,
  userId: string,
  actorUserId: string
): Promise<string | undefined> {
  const tz = await loadUserTimezone(userId);
  const day = (normalizeDayKeywords(args, tz) as Row).start_date;
  const today = todayInZone(tz);
  const startDate = typeof day === 'string' && day ? day : today;
  const given = Object.keys(GOAL_FIELDS).filter(
    (key) => args[key] !== undefined && args[key] !== null && args[key] !== ''
  );
  const parts: string[] = [];
  if (given.length > 0) {
    const saved = (await goalService.getUserGoals(userId, startDate)) as Row;
    for (const key of given) {
      const { label, unit } = GOAL_FIELDS[key];
      parts.push(
        `${label} ${amount(saved[key], unit)} → ${amount(args[key], unit)}`
      );
    }
  }
  if (args.weight !== undefined && args.weight !== null && args.weight !== '') {
    let unit = args.weight_unit;
    if (!unit) {
      const prefs = await preferenceService.getUserPreferences(
        actorUserId,
        userId
      );
      unit = prefs?.default_weight_unit;
    }
    parts.push(`Target weight → ${amount(args.weight, String(unit ?? ''))}`);
  }
  const custom =
    args.custom_nutrients && typeof args.custom_nutrients === 'object'
      ? Object.entries(args.custom_nutrients)
      : [];
  for (const [name, value] of custom) parts.push(`${name} → ${String(value)}`);
  const directions = args.goal_directions;
  if (directions && typeof directions === 'object') {
    const names = Object.keys(directions);
    if (names.length > 0)
      parts.push(`Goal direction of ${names.join(', ')} changes`);
  }
  if (parts.length === 0) return undefined;
  // Only these go on the goal timeline, so only they have a date.
  if (given.length === 0 && custom.length === 0) return parts.join(', ');
  parts.push(`from ${shortDay(startDate)}`);
  // A goal from today on also replaces the ones scheduled in the next months.
  if (startDate >= today) {
    const timeline = await goalRepository.getGoalTimeline(userId);
    const end = goalCascadeEnd(startDate);
    const replaced = timeline.some((goal) => {
      if (!goal.goal_date) return false;
      const day = dayString(goal.goal_date);
      return day > startDate && day < end;
    });
    if (replaced) parts.push('replacing later scheduled goals');
  }
  return parts.join(', ');
}

const COMPARED_FIELDS = [
  'name',
  'quantity',
  'unit',
  'meal_type',
  'entry_date',
  'entry_time',
  'volume',
  'duration_minutes',
  'calories_burned',
  'distance',
  'dose_amount',
  'calories',
  'protein',
  'carbs',
  'fat',
  'serving_size',
  'serving_unit',
];

const day = (value: unknown) =>
  value instanceof Date ? dayString(value) : String(value);

/** "quantity 2 → 3" for the fields a call sends that the saved row also has. */
export function fieldChanges(args: Row, target: Row): string {
  return COMPARED_FIELDS.flatMap((key) => {
    const from = target[key];
    const to = args[key];
    if (from === null || from === undefined || from === '') return [];
    if (typeof to !== 'string' && typeof to !== 'number') return [];
    if (to === '') return [];
    const same =
      day(from) === String(to) ||
      (!Number.isNaN(Number(from)) && Number(from) === Number(to));
    return same
      ? []
      : [`${key.replace(/_/g, ' ')} ${day(from)} → ${String(to)}`];
  }).join(', ');
}
