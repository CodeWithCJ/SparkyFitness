import { log } from '../config/logging.js';
import { withFixedActor } from '../db/poolManager.js';
import {
  getCheckInMeasurementsByDate,
  getCustomMeasurementEntriesByDate,
} from '../models/measurementRepository.js';
import sleepRepository from '../models/sleepRepository.js';
import measurementService from '../services/measurementService.js';
import preferenceService from '../services/preferenceService.js';
import { canActForUser } from '../utils/actForUser.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  normalizeCheckinArgs,
  toStoredBiometrics,
} from './tools/checkinArgs.js';
import { familyMemberIdOf, withoutAccount } from './tools/familyMembers.js';
import { manageCheckinSchema } from './tools/schemas/checkin.js';
import { convertMeasurement, convertWeight } from './tools/unitConversion.js';

/** A saved value a check-in call would replace, as the card shows it. */
export interface ReplacedValue {
  label: string;
  from: string;
  to: string;
}

const WEIGHT_COLUMNS = new Set(['weight', 'muscle_mass_kg', 'bone_mass_kg']);
const LENGTH_COLUMNS = new Set(['height', 'neck', 'waist', 'hips']);
const COLUMN_LABELS: Readonly<Record<string, string>> = {
  weight: 'Weight',
  height: 'Height',
  body_fat_percentage: 'Body fat',
  neck: 'Neck',
  waist: 'Waist',
  hips: 'Hips',
  steps: 'Steps',
  muscle_mass_kg: 'Muscle mass',
  bone_mass_kg: 'Bone mass',
  body_water_percentage: 'Body water',
  bmr: 'BMR',
};

const round = (value: number, digits = 1) =>
  Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * The saved values a log_biometrics, log_custom_metric or log_sleep call would
 * replace: a second log overwrites what the day or the session already holds.
 * Empty for anything that only adds. Throws when the lookup fails.
 */
export async function findReplacedCheckinValues(
  input: unknown,
  userId: string,
  actorUserId: string = userId
): Promise<ReplacedValue[]> {
  const memberId = familyMemberIdOf(input);
  const accountId = memberId ?? userId;
  // Their rows are not read without a grant; the tool refuses the write too.
  if (memberId && !(await canActForUser(memberId, actorUserId))) return [];
  const tz = await loadUserTimezone(accountId);
  const parsed = manageCheckinSchema.safeParse(
    // The tool never sees the account field, "me" included.
    normalizeCheckinArgs(withoutAccount(input), tz)
  );
  // A call the tool will reject writes nothing.
  if (!parsed.success) return [];
  const args = parsed.data;
  return withFixedActor(actorUserId, async () => {
    if (args.action === 'log_biometrics') {
      const saved: Record<string, unknown> | undefined =
        await getCheckInMeasurementsByDate(accountId, args.entry_date);
      if (!saved) return [];
      const prefs = await preferenceService.getUserPreferences(
        actorUserId,
        accountId
      );
      const { measurements, wUnit, mUnit } = toStoredBiometrics(args, prefs);
      const shown = (column: string, value: number, digits: number) => {
        // convertWeight has no kg to g.
        if (WEIGHT_COLUMNS.has(column) && wUnit === 'g')
          return `${round(value * 1000, digits)} g`;
        if (WEIGHT_COLUMNS.has(column))
          return `${round(convertWeight(value, 'kg', wUnit), digits)} ${wUnit}`;
        if (LENGTH_COLUMNS.has(column))
          return `${round(convertMeasurement(value, 'cm', mUnit), digits)} ${mUnit}`;
        return column.endsWith('percentage') ? `${value}%` : `${value}`;
      };
      return Object.entries(measurements).flatMap(([column, value]) => {
        const old = saved[column];
        if (old === null || old === undefined) return [];
        // The column keeps every digit; this only absorbs float noise.
        if (Math.abs(Number(old) - value) < 1e-6) return [];
        // Enough decimals that the card never reads "80 kg → 80 kg".
        const digits =
          [1, 3].find(
            (d) => shown(column, Number(old), d) !== shown(column, value, d)
          ) ?? 6;
        return [
          {
            label: COLUMN_LABELS[column] ?? column,
            from: shown(column, Number(old), digits),
            to: shown(column, value, digits),
          },
        ];
      });
    }
    if (args.action === 'log_sleep') {
      // The save updates a saved session of the same source and night, so any
      // one that day asks.
      const sessions: {
        source: string;
        duration_in_seconds: number | string | null;
      }[] = await sleepRepository.getSleepEntriesByUserIdAndDateRange(
        accountId,
        args.entry_date,
        args.entry_date
      );
      const saved = sessions.find(
        (session) => session.source === (args.source || 'manual')
      );
      if (!saved) return [];
      const hours = (seconds: number) => `${round(seconds / 3600)} h`;
      const seconds =
        args.bedtime && args.wake_time
          ? (Date.parse(args.wake_time) - Date.parse(args.bedtime)) / 1000
          : (args.duration_seconds ?? 28800);
      return [
        {
          label: 'Sleep',
          from: hours(Number(saved.duration_in_seconds ?? 0)),
          to: hours(args.duration_seconds ?? seconds),
        },
      ];
    }
    if (args.action !== 'log_custom_metric') return [];
    const categories = (await measurementService.getCustomCategories(
      actorUserId,
      accountId
    )) as { id: string; name: string; frequency: string }[];
    const category = categories.find(
      (item) => item.name.toLowerCase() === args.category_name.toLowerCase()
    );
    // 'All' and 'Unlimited' add a reading every time.
    if (!category || !['Daily', 'Hourly'].includes(category.frequency))
      return [];
    const entries = (await getCustomMeasurementEntriesByDate(
      accountId,
      args.entry_date
    )) as {
      category_id: string;
      source: string;
      value: string | null;
      notes: string | null;
    }[];
    const to = String(args.value);
    // Without an hour the writer may pick any of the day's readings, so any
    // one that differs counts. The save also replaces the note, with nothing
    // when the call has none.
    const manual = entries.filter(
      (entry) =>
        entry.category_id === category.id &&
        entry.source === 'manual' &&
        entry.value !== null
    );
    const saved = manual.find(
      (entry) =>
        entry.value !== to || (!!entry.notes && entry.notes !== args.notes)
    );
    if (!saved || saved.value === null) return [];
    // With several readings the card cannot tell which one the save will take.
    const from = manual.length > 1 ? 'a saved reading' : saved.value;
    return [{ label: category.name, from, to }];
  });
}

/** Whether a check-in call would replace a saved value. Asks when unsure. */
export function checkinReplacesSavedValue(userId: string, actorUserId: string) {
  return async (name: string, input: unknown): Promise<boolean> => {
    if (name !== 'sparky_manage_checkin') return false;
    try {
      const values = await findReplacedCheckinValues(
        input,
        userId,
        actorUserId
      );
      return values.length > 0;
    } catch (error) {
      log('warn', 'Could not check for a saved check-in value:', error);
      return true;
    }
  };
}
