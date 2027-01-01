import { findFoodByExactName } from './tools/foodNameResolution.js';
import { asksToClear, splitIdList } from './tools/schemas/common.js';
import fastingRepository from '../models/fastingRepository.js';
import foodRepository from '../models/foodRepository.js';
import { getExerciseEntryById } from '../models/exerciseEntry.js';
import exerciseDb from '../models/exercise.js';
import { getWorkoutPresetById } from '../models/workoutPresetRepository.js';
import { getWorkoutPlanTemplateById } from '../models/workoutPlanTemplateRepository.js';
import { getMealPlanTemplatesByUserId } from '../models/mealPlanTemplateRepository.js';
import medicationRepository from '../models/medicationRepository.js';
import { getEntryById } from '../models/medicationEntryRepository.js';
import { getWaterContainerById } from '../models/waterContainerRepository.js';
import { getCustomSymptomById } from '../models/symptomRepository.js';
import { listPreferences } from '../models/foodAssistantRepository.js';
import {
  getRunProgram,
  listCustomRunPrograms,
} from '../models/runProgramRepository.js';
import customNutrientService from '../services/customNutrientService.js';
import allergenPreferenceService from '../services/allergenPreferenceService.js';
import favoritesService from '../services/favoritesService.js';
import { getAllPhotosWithWeight } from '../services/checkInPhotoService.js';
import {
  describeTrainingWeekMoves,
  trainingWeekMovesSchema,
} from './tools/schemas/trainingPlanner.js';
import {
  formatLocalDateTime,
  normalizeCheckinArgs,
  resolveFastStatus,
  resolveFastingWindow,
} from './tools/checkinArgs.js';
import { manageCheckinSchema } from './tools/schemas/checkin.js';
import { normalizeActionArgs } from './tools/dates.js';
import { OWN_ACCOUNT_ONLY_TOOLS } from './tools/ownAccountOnlyTools.js';
import { withFixedActor } from '../db/poolManager.js';
import { canActForUser } from '../utils/actForUser.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  familyMemberIdOf,
  withoutAccount,
  familyMemberLabel,
  type FamilyMember,
} from './tools/familyMembers.js';
import {
  clearsRunningGoals,
  DESTRUCTIVE_ACTIONS,
  isDestructiveToolCall,
  isEntryRewrite,
  isOverrideToolCall,
  OVERRIDE_ACTIONS,
} from './chatToolApproval.js';
import { fieldChanges, goalChangeSummary, shortDay } from './changeSummary.js';
import { findReplacedCheckinValues } from './checkinOverrides.js';

export type ApprovalSummary = { text: string; kind: 'delete' | 'change' };
type Row = Record<string, unknown>;
function row(value: unknown): Row | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : undefined;
}
function rows(value: unknown): Row[] {
  return Array.isArray(value)
    ? value.flatMap((item) => {
        const record = row(item);
        return record ? [record] : [];
      })
    : [];
}
function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';
}
function describe(record: Row): string {
  const name = text(
    record.food_name ||
      record.med_name_snapshot ||
      record.exercise_name ||
      record.display_name ||
      record.plan_name ||
      record.name ||
      record.allergen_name ||
      record.value ||
      record.key
  );
  if (!name) return '';
  const amount = [
    text(record.quantity ?? record.dose_amount_snapshot),
    text(record.unit ?? record.dose_unit_snapshot),
  ]
    .filter(Boolean)
    .join(' ');
  return [
    name,
    amount.length < 20 ? amount : '',
    text(record.meal_type),
    shortDay(record.entry_date),
  ]
    .filter(Boolean)
    .join(', ');
}

// "Delete <removed>, merged into <kept>" for merge_foods and
// merge_exercises, naming at most two of the removed rows. Each side is
// shortened on its own so the summary's 80-character cut never drops the
// kept one.
async function mergePhrase(
  keepId: string,
  removeList: unknown,
  read: (id: string) => Promise<Row | undefined>,
  [one, many]: [string, string],
  keptFallback: string
): Promise<string> {
  const keepKey = keepId.toLowerCase();
  const listed = splitIdList(removeList);
  const removeIds = [
    ...new Set(
      (Array.isArray(listed) ? listed : [])
        .map((value) => text(value).toLowerCase())
        .filter((value) => value && value !== keepKey)
    ),
  ];
  const keep = await read(keepKey);
  const names = (
    await Promise.all(
      removeIds
        .slice(0, 2)
        .map(async (removeId) => describe((await read(removeId)) ?? {}))
    )
  ).filter(Boolean);
  const rest = removeIds.length - names.length;
  if (rest > 0) {
    names.push(
      `${rest} ${names.length > 0 ? 'other ' : ''}${rest === 1 ? one : many}`
    );
  }
  const clip = (value: string, max: number) => {
    const flat = value.replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  };
  const kept = clip((keep && describe(keep)) || keptFallback, 30);
  const removed = clip(
    names.join(', ') || 'the duplicates',
    80 - 'Delete , merged into '.length - kept.length
  );
  return `Delete ${removed}, merged into ${kept}`;
}

const isGoalValue = (value: unknown): boolean =>
  (typeof value === 'number' || typeof value === 'string') &&
  !asksToClear(value) &&
  value !== '';

/** Whether a running goals change sets a value as well as clearing one. */
const setsRunningGoals = (args: Record<string, unknown>): boolean =>
  [
    args.weekly_distance_km,
    args.race_date,
    args.race_name,
    args.race_distance_km,
  ].some(isGoalValue);

/** What a running goals change clears and sets, for its approval card. */
function runningGoalsChange(args: Record<string, unknown>): string {
  const fields: [string, unknown, string][] = [
    ['weekly distance', args.weekly_distance_km, ' km'],
    ['race day', args.race_date, ''],
    ['race name', args.race_name, ''],
    ['race distance', args.race_distance_km, ' km'],
  ];
  // Without its day a race has no name or distance either.
  const clearsRace = asksToClear(args.race_date);
  const parts = fields.flatMap(([label, value, unit]) => {
    if (asksToClear(value)) {
      if (clearsRace && label !== 'race day') return [];
      return [label === 'race day' ? 'clear the race' : `clear the ${label}`];
    }
    return isGoalValue(value) ? [`${label} ${String(value)}${unit}`] : [];
  });
  return parts.length > 0
    ? `Change your running goals: ${parts.join(', ')}`
    : 'Change your running goals';
}

// Only database-owned names become an approval summary. A failed read must never
// turn model-provided arguments into a claim about what will be deleted.
export async function getChatApprovalSummary(
  name: string,
  input: unknown,
  userId: string,
  actorUserId: string = userId,
  ownRowsOnly = false
): Promise<ApprovalSummary | undefined> {
  if (name === 'sparky_manage_checkin') {
    return checkinSummary(input, userId, actorUserId);
  }
  if (!isDestructiveToolCall(name, input) && !isOverrideToolCall(name, input))
    return undefined;
  // Same boundary as the tool itself: some repositories pin the actor to the
  // account owner, so a family member's chat must not read them at all.
  if (actorUserId !== userId && OWN_ACCOUNT_ONLY_TOOLS.has(name))
    return undefined;
  return withFixedActor(actorUserId, () =>
    summarize(name, input, userId, actorUserId, ownRowsOnly)
  );
}

// Summaries with old and new values need more room than a name.
const NAME_LIMIT = 80;
const CHANGE_LIMIT = 240;

const oneLine = (value: string, limit: number) =>
  value
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);

async function fastingSummary(
  input: unknown,
  userId: string,
  actorUserId: string
): Promise<ApprovalSummary | undefined> {
  const tz = await loadUserTimezone(userId);
  const parsed = manageCheckinSchema.safeParse(
    normalizeCheckinArgs(withoutAccount(input), tz)
  );
  if (!parsed.success) return undefined;
  const args = parsed.data;
  if (args.action !== 'delete_fasting' && args.action !== 'update_fasting')
    return undefined;
  const fast = await withFixedActor(actorUserId, () =>
    fastingRepository.getFastingById(args.fast_id, userId)
  );
  if (!fast) return undefined;
  const at = (value: string | Date) =>
    formatLocalDateTime(value, { kind: 'tz', tz });
  const noEnd = fast.status === 'ACTIVE' ? 'now' : 'no end';
  const saved = `Fast ${at(fast.start_time)} → ${fast.end_time ? at(fast.end_time) : noEnd}`;
  if (args.action === 'delete_fasting')
    return { text: oneLine(saved, NAME_LIMIT), kind: 'delete' };
  const times: { start?: string; end?: string | null } = {};
  if (args.start_time || args.end_time) {
    const fastWindow = resolveFastingWindow(
      args.start_time || fast.start_time,
      args.end_time || fast.end_time,
      tz
    );
    if ('error' in fastWindow) return undefined;
    if (args.start_time) times.start = fastWindow.start;
    if (args.end_time) times.end = fastWindow.end;
  }
  const status = resolveFastStatus(args, fast.status);
  const changes = [
    times.start && `start → ${at(times.start)}`,
    times.end && `end → ${at(times.end)}`,
    status && `status → ${status}`,
    args.fasting_type && `type → ${args.fasting_type}`,
  ].filter(Boolean);
  return {
    text: oneLine(`Change ${saved}: ${changes.join(', ')}`, CHANGE_LIMIT),
    kind: 'change',
  };
}

async function checkinSummary(
  input: unknown,
  userId: string,
  actorUserId: string
): Promise<ApprovalSummary | undefined> {
  try {
    if (
      isDestructiveToolCall('sparky_manage_checkin', input) ||
      isOverrideToolCall('sparky_manage_checkin', input)
    )
      return await fastingSummary(input, userId, actorUserId);
    const values = await findReplacedCheckinValues(input, userId, actorUserId);
    if (values.length === 0) return undefined;
    const changes = values
      .map((value) => `${value.label} ${value.from} → ${value.to}`)
      .join(', ');
    return { text: oneLine(changes, CHANGE_LIMIT), kind: 'change' };
  } catch {
    return undefined;
  }
}

/**
 * The summary for a call in a family member's account. It always says whose
 * account it is, even when the row itself can't be named.
 */
export async function getFamilyApprovalSummary(
  name: string,
  input: unknown,
  actorUserId: string,
  familyMembers: readonly FamilyMember[]
): Promise<ApprovalSummary | undefined> {
  const id = familyMemberIdOf(input);
  const member = familyMembers.find((m) => m.id === id);
  if (!member) return undefined;
  const args = withoutAccount(input);
  // Without a grant their rows are not read, but the card still names them.
  const allowed = await canActForUser(member.id, actorUserId).catch(
    () => false
  );
  const summary = allowed
    ? await getChatApprovalSummary(name, args, member.id, actorUserId, true)
    : undefined;
  const whose = `${familyMemberLabel(member)}'s account`;
  if (summary) return { ...summary, text: `${summary.text} (${whose})` };
  const action = text(row(args)?.action)
    .replace(/[^a-z]+/gi, ' ')
    .trim();
  return {
    text: action
      ? `${action.charAt(0).toUpperCase()}${action.slice(1, 40)} in ${whose}`
      : `A change in ${whose}`,
    kind: 'change',
  };
}

async function summarize(
  name: string,
  input: unknown,
  userId: string,
  actorUserId: string,
  // The database also shows the signed-in person's rows here, and an ID could be
  // one of those, so only a row known to be this account's is described.
  ownRowsOnly: boolean
): Promise<ApprovalSummary | undefined> {
  const actions = [
    ...(DESTRUCTIVE_ACTIONS[name] ?? []),
    ...(OVERRIDE_ACTIONS[name] ?? []),
    'set_food_notes',
    'update_entry',
    'update_medication',
    'set_run_program_schedule',
    'set_running_goals',
    // Same order as the executor's VALID_ACTIONS: the later one wins.
    'update_food',
    'update_food_variant',
  ];
  const args = row(normalizeActionArgs(input, 'UTC', actions)) ?? {};
  const action = text(args.action);
  // Inference lives in each executor. Without that exact inference, an ID
  // cannot establish which operation (or target) will actually be used.
  if (!action) return undefined;
  const override = Boolean(OVERRIDE_ACTIONS[name]?.includes(action));
  if (
    !override &&
    !DESTRUCTIVE_ACTIONS[name]?.includes(action) &&
    !(
      name === 'sparky_manage_food' &&
      action === 'set_food_notes' &&
      typeof args.notes === 'string' &&
      args.notes.trim() === ''
    ) &&
    !(
      name === 'sparky_manage_medications' &&
      ['update_entry', 'update_medication'].includes(action) &&
      (args.notes === null || args.notes === '')
    ) &&
    !(
      name === 'sparky_manage_run_program' &&
      action === 'set_run_program_schedule' &&
      args.end_date === null
    ) &&
    !clearsRunningGoals(name, args) &&
    !isEntryRewrite(name, args)
  )
    return undefined;
  const id = (key: string) => text(args[key]);
  let target: Row | undefined;
  let phrase: string | undefined;
  let kind: ApprovalSummary['kind'] = 'delete';
  try {
    if (name === 'sparky_manage_goals') {
      // Goal rows carry no owner to check against; the family card still names
      // the account.
      if (ownRowsOnly) return undefined;
      // "today" is the account's day, not the UTC one the ids were read with.
      const dated = row(
        normalizeActionArgs(input, await loadUserTimezone(userId), actions)
      );
      const changes = await goalChangeSummary(
        dated ?? args,
        userId,
        actorUserId
      );
      return changes
        ? { text: oneLine(changes, CHANGE_LIMIT), kind: 'change' }
        : undefined;
    }
    switch (name) {
      case 'sparky_manage_food':
        if (
          action === 'delete_entry' &&
          (!args.entry_type || args.entry_type === 'food_entry') &&
          id('entry_id')
        ) {
          target = row(
            await foodRepository.getFoodEntryById(id('entry_id'), userId)
          );
        } else if (action === 'update_entry' && id('entry_id')) {
          target = row(
            await foodRepository.getFoodEntryById(id('entry_id'), userId)
          );
        } else if (
          action === 'update_food_variant' &&
          isEntryRewrite(name, args)
        ) {
          kind = 'change';
          const food = id('food_id')
            ? row(await foodRepository.getFoodById(id('food_id'), userId))
            : undefined;
          phrase = `Rewrite all diary entries of ${(food && describe(food)) || 'this food'}`;
        } else if (action === 'merge_foods' && id('keep_food_id')) {
          phrase = await mergePhrase(
            id('keep_food_id'),
            args.remove_food_ids,
            async (foodId) =>
              row(await foodRepository.getFoodById(foodId, userId)),
            ['food', 'foods'],
            'the kept food'
          );
        } else if (
          [
            'delete_food',
            'set_food_notes',
            'set_food_barcode',
            'update_food',
            'update_food_variant',
          ].includes(action)
        ) {
          target = row(
            id('food_id')
              ? await foodRepository.getFoodById(id('food_id'), userId)
              : id('food_name')
                ? await findFoodByExactName(userId, id('food_name'))
                : undefined
          );
        }
        break;
      case 'sparky_manage_medications':
        if (['delete_entry', 'update_entry'].includes(action) && id('entry_id'))
          target = row(await getEntryById(userId, id('entry_id')));
        else if (
          ['delete_medication', 'update_medication'].includes(action) &&
          id('medication_id')
        )
          target = row(
            await medicationRepository.getMedicationById(
              userId,
              id('medication_id')
            )
          );
        else if (action === 'delete_schedule' && id('schedule_id')) {
          const meds = rows(await medicationRepository.listMedications(userId));
          target = meds.find((med) =>
            rows(med.schedules).some(
              (schedule) => schedule.id === id('schedule_id')
            )
          );
          const schedule = rows(target?.schedules).find(
            (item) => item.id === id('schedule_id')
          );
          if (target)
            phrase = [describe(target), 'schedule', text(schedule?.time_of_day)]
              .filter(Boolean)
              .join(', ');
        }
        break;
      case 'sparky_manage_exercise':
        if (action === 'merge_exercises' && id('keep_exercise_id')) {
          phrase = await mergePhrase(
            id('keep_exercise_id'),
            args.remove_exercise_ids,
            async (exerciseId) =>
              row(await exerciseDb.getExerciseById(exerciseId, userId)),
            ['exercise', 'exercises'],
            'the kept exercise'
          );
          break;
        }
        if (action === 'update_exercise' && id('exercise_id')) {
          target = row(
            await exerciseDb.getExerciseById(id('exercise_id'), userId)
          );
        } else if (
          ['delete_exercise_entry', 'update_exercise_entry'].includes(action) &&
          id('entry_id')
        ) {
          target = row(await getExerciseEntryById(id('entry_id'), userId));
        } else if (
          ['delete_workout_preset', 'update_workout_preset'].includes(action) &&
          id('preset_id')
        ) {
          target = row(await getWorkoutPresetById(id('preset_id'), userId));
        }
        break;
      case 'sparky_manage_meal_plans':
        target = rows(await getMealPlanTemplatesByUserId(userId)).find(
          (item) => item.id === id('plan_id')
        );
        break;
      case 'sparky_manage_workout_plans':
        if (id('plan_id'))
          target = row(await getWorkoutPlanTemplateById(id('plan_id'), userId));
        break;
      case 'sparky_manage_water_containers':
        if (id('id'))
          target = row(await getWaterContainerById(Number(id('id')), userId));
        break;
      case 'sparky_manage_symptoms':
        if (id('id'))
          target = row(await getCustomSymptomById(userId, id('id')));
        break;
      case 'sparky_manage_custom_nutrients':
        if (id('id'))
          target = row(
            await customNutrientService.getCustomNutrientById(userId, id('id'))
          );
        break;
      case 'sparky_manage_allergens':
        target = rows(
          await allergenPreferenceService.getAllergenPreferences(userId)
        ).find((item) => item.id === id('id'));
        break;
      case 'sparky_manage_favorites': {
        const favorites = row(await favoritesService.getFavorites(userId));
        target = rows(
          args.type === 'meal'
            ? favorites?.favoriteMeals
            : favorites?.favoriteFoods
        ).find((item) => item.id === id('id'));
        if (target) phrase = `Favorite: ${describe(target)}`;
        break;
      }
      case 'sparky_manage_progress_photos': {
        target = row(
          (await getAllPhotosWithWeight(userId)).find(
            (item) => item.id === id('photo_id')
          )
        );
        if (target)
          phrase = ['Progress photo', shortDay(target.entry_date)]
            .filter(Boolean)
            .join(', ');
        break;
      }
      case 'sparky_food_assistant_state':
        target = rows(await listPreferences(userId)).find(
          (item) => item.key === id('key')
        );
        break;
      case 'sparky_plan_training_week': {
        const moves = trainingWeekMovesSchema.safeParse(args.moves);
        const plan = row(
          await getWorkoutPlanTemplateById(id('plan_id'), userId)
        );
        if (!moves.success || !plan) break;
        kind = 'change';
        // Moves first: a long plan name is what gets cut off.
        phrase = `${action === 'undo_training_week' ? 'Undo lifting days' : 'Lifting days'}: ${describeTrainingWeekMoves(moves.data)} in ${describe(plan) || 'your plan'}`;
        break;
      }
      case 'sparky_plan_season': {
        // The executor reads "tomorrow" in the account's zone, not UTC's.
        const dated = row(
          normalizeActionArgs(input, await loadUserTimezone(userId), actions)
        );
        const phrases: Record<string, string> = {
          create_season_plan: `Season plan to your race on ${shortDay((dated ?? args).race_date)}`,
          change_season_blocks: 'The blocks of your season plan still to come',
          start_season_block:
            'Start the next block and replace your run program',
          skip_season_block: 'Skip the next block of your season plan',
        };
        if (!(action in phrases)) break;
        kind = 'change';
        phrase = phrases[action];
        break;
      }
      case 'sparky_manage_run_program': {
        if (action === 'set_running_goals') {
          kind = 'change';
          // A clear on its own keeps its short text; with a value set too, one
          // line names both.
          phrase = setsRunningGoals(args)
            ? runningGoalsChange(args)
            : asksToClear(args.race_date)
              ? 'Clear the race in your running goals'
              : clearsRunningGoals(name, args)
                ? 'Clear part of your running goals'
                : runningGoalsChange(args);
          break;
        }
        if (
          action === 'update_own_run_program' ||
          action === 'delete_own_run_program'
        ) {
          const own = (await listCustomRunPrograms(userId)).find(
            (item) => item.id === id('program_id').replace(/^custom:/, '')
          );
          if (!own) break;
          if (action === 'update_own_run_program') kind = 'change';
          phrase = `Run program: ${own.name}`;
          break;
        }
        if (
          ![
            'start_run_program',
            'realign_run_program',
            'set_run_program_schedule',
          ].includes(action) ||
          (action === 'set_run_program_schedule' && args.end_date !== null)
        )
          break;
        const program = await getRunProgram(userId);
        if (!program) break;
        kind = 'change';
        phrase =
          action === 'set_run_program_schedule'
            ? `Remove the end date of ${program.name || 'your run program'}`
            : 'Replace your current run program';
        break;
      }
    }
    if (ownRowsOnly && target?.user_id !== userId) return undefined;
    const description = phrase ?? (target ? describe(target) : '');
    if (!description) return undefined;
    const clearNotes =
      (action === 'set_food_notes' && text(args.notes) === '') ||
      (['update_entry', 'update_medication'].includes(action) &&
        (args.notes === null || args.notes === ''));
    if (override && !clearNotes && !phrase && target) {
      const changes = fieldChanges(args, target);
      return {
        text: oneLine(
          changes
            ? `Change ${description}: ${changes}`
            : `Change ${description}`,
          CHANGE_LIMIT
        ),
        kind: 'change',
      };
    }
    return {
      text: oneLine(
        clearNotes ? `Clear notes on ${description}` : description,
        NAME_LIMIT
      ),
      kind: clearNotes ? 'change' : kind,
    };
  } catch {
    return undefined;
  }
}
