import { log } from '../config/logging.js';
import { withFixedActor } from '../db/poolManager.js';
import {
  getCheckInMeasurementsByDate,
  getCustomMeasurementEntriesByDate,
} from '../models/measurementRepository.js';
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

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * The saved values a log_biometrics or log_custom_metric call would replace:
 * those logs keep one value per day, so a second one overwrites the first.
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
      const shown = (column: string, value: number) => {
        // convertWeight has no kg to g.
        if (WEIGHT_COLUMNS.has(column) && wUnit === 'g')
          return `${round(value * 1000)} g`;
        if (WEIGHT_COLUMNS.has(column))
          return `${round(convertWeight(value, 'kg', wUnit))} ${wUnit}`;
        if (LENGTH_COLUMNS.has(column))
          return `${round(convertMeasurement(value, 'cm', mUnit))} ${mUnit}`;
        return column.endsWith('percentage') ? `${value}%` : `${value}`;
      };
      return Object.entries(measurements).flatMap(([column, value]) => {
        const old = saved[column];
        if (old === null || old === undefined) return [];
        // The column keeps every digit; this only absorbs float noise.
        if (Math.abs(Number(old) - value) < 1e-6) return [];
        return [
          {
            label: COLUMN_LABELS[column] ?? column,
            from: shown(column, Number(old)),
            to: shown(column, value),
          },
        ];
      });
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
    const saved = entries.find(
      (entry) =>
        entry.category_id === category.id &&
        entry.source === 'manual' &&
        entry.value !== null &&
        (entry.value !== to || (!!entry.notes && entry.notes !== args.notes))
    );
    if (!saved || saved.value === null) return [];
    return [{ label: category.name, from: saved.value, to }];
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
