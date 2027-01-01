import { tool } from 'ai';
import { z } from 'zod';
import {
  BUILTIN_MAXIMUM_GOAL_NUTRIENTS,
  todayInZone,
  type DietPhase,
  type DietPhasesResponse,
  type CalorieCyclingDay,
  type LactationEnergy,
  type WeeklyCalorieBudgetDay,
  type WorkoutRefuelDay,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import goalService from '../../services/goalService.js';
import goalRepository from '../../models/goalRepository.js';
import onboardingService from '../../services/onboardingService.js';
import preferenceService from '../../services/preferenceService.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import { convertWeight } from './unitConversion.js';
import customNutrientService from '../../services/customNutrientService.js';
import nutrientGoalPreferenceService, {
  type GoalPreferenceChange,
} from '../../services/nutrientGoalPreferenceService.js';
import {
  ERRORS,
  describeDbError,
  formatZodError,
  isPermissionDenied,
} from './errors.js';
import { getDietPhaseOverview } from '../../services/dietPhaseService.js';
import { canReadGoals } from './goalAccess.js';
import {
  dayString,
  formatConfirmation,
  formatJsonResult,
  formatList,
} from './formatting.js';
import {
  manageGoalsSchema,
  manageGoalsInput,
  type GoalDirectionInput,
  type ManageGoalsInput,
} from './schemas/goals.js';
import { savedGoalChanges } from '../changeSummary.js';
import { optionalDateSchema } from './schemas/common.js';
import { normalizeActionArgs, normalizeDayKeywords } from './dates.js';
import { resolveRemovedToolCall, runTool } from './toolAliases.js';

const VALID_ACTIONS = ['set_goals', 'list_goal_timeline', 'get_diet_phases'];

// Goals and their units, as sparky_get_goal_snapshot reports them.
const GOAL_SNAPSHOT_FIELDS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'water_goal_ml',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
  'caffeine_mg',
  'alcohol_g',
  'added_sugars',
  'target_steps',
] as const;

const isMissing = (value: unknown) => value === null || value === undefined;

function toGoalPreferenceChanges(
  directions: Record<string, GoalDirectionInput>
): GoalPreferenceChange[] {
  return Object.entries(directions).map(([nutrientKey, direction]) =>
    typeof direction === 'string'
      ? { nutrientKey, goalType: direction }
      : {
          nutrientKey,
          goalType: 'target',
          targetMin: direction.min,
          targetMax: direction.max,
        }
  );
}

function describeDirectionChanges(changes: GoalPreferenceChange[]): string {
  return changes
    .map((change) =>
      change.goalType === 'target'
        ? `${change.nutrientKey}: target ${change.targetMin}–${change.targetMax}`
        : `${change.nutrientKey}: ${change.goalType}`
    )
    .join(', ');
}

const isGoalPreferenceValidationError = (error: unknown): error is Error =>
  error instanceof Error && error.name === 'GoalPreferenceValidationError';

// Adjusted goals come from the goal-mode calculation and can carry float noise
// (e.g. 88.30000000000001). Round to 1 decimal for chat display — integers stay
// integers, so raw stored goals render exactly as before.
/** One line per diet phase: dates, type, weekly rate (kg) and target. */
function describeDietPhase(phase: DietPhase): string {
  const end = phase.effective_end_date
    ? `to ${phase.effective_end_date}`
    : 'until the target weight is reached';
  const rate =
    phase.phase_type === 'maintenance'
      ? 'maintenance'
      : `${phase.phase_type} ${phase.weekly_change_kg} kg/week`;
  const label = phase.label ? ` "${phase.label}"` : '';
  const target =
    phase.target_weight_kg !== null
      ? `, target ${phase.target_weight_kg} kg${phase.target_reached_on ? ` (reached ${phase.target_reached_on})` : ''}`
      : '';
  return `- ${phase.start_date} ${end}:${label} ${rate}${target}`;
}

/** The diet phase plan as chat text: today's phase, what comes next, every phase. */
export function formatDietPhases(overview: DietPhasesResponse): string {
  if (overview.phases.length === 0) {
    return 'No diet phases are planned. Every day uses the Goal Mode from Calculation Settings.';
  }
  const { status } = overview;
  const lines = [`**Diet phases** (today ${overview.today})`];
  if (status.current) {
    lines.push(
      `Current phase: ${describeDietPhase(status.current).slice(2)}` +
        (status.days_left !== null ? ` (${status.days_left} days left)` : '')
    );
  } else {
    lines.push(
      'No phase today: the Goal Mode from Calculation Settings applies.'
    );
  }
  if (status.next) {
    lines.push(`Next phase: ${describeDietPhase(status.next).slice(2)}`);
  }
  if (status.change_soon && status.change_on) {
    lines.push(`Goal Mode changes on ${status.change_on}.`);
  }
  lines.push('', 'All phases:', ...overview.phases.map(describeDietPhase));
  lines.push(
    '',
    'During a phase its weekly weight change replaces Goal Mode; other settings and calorie cycling still apply. Phases are edited on the Goals page.'
  );
  return lines.join('\n');
}

function roundGoalValue(value: unknown): unknown {
  // Not set stays null: Number(null) would read as a goal of 0.
  if (isMissing(value)) return value;
  const num = Number(value);
  return Number.isFinite(num) ? Math.round(num * 10) / 10 : value;
}

const goalSnapshotSchema = z.object({
  target_date: optionalDateSchema,
  date: optionalDateSchema.describe('Same as target_date.'),
});

export function buildGoalTools(userId: string, tz: string) {
  const tools = {
    sparky_manage_goals: tool({
      description: `Target management: set calorie, macro, water, and weight goals, and list when they changed. To see the goals of a day use sparky_get_goal_snapshot.

This tool takes a FLAT object with an "action" field. Do NOT nest fields under the action name.

Actions:
- action: 'set_goals' (fields: start_date, calories?, protein?, carbs?, fat?, water_goal_ml?, weight?, weight_unit?, caffeine_mg?, alcohol_g?, added_sugars?, goal_directions?, ...) — sets new goals from a start date. goal_directions sets the direction of a nutrient's goal, e.g. {"calories":"maximum","protein":"minimum"}; "default" drops the user's choice, so the built-in default applies again (maximum for ${BUILTIN_MAXIMUM_GOAL_NUTRIENTS.join(', ')}; minimum for the rest), {"direction":"target","min":1800,"max":2000} sets a range. Directions have no start date: they apply to every day, and nutrients left out keep theirs. A call with only goal_directions (and weight) adds no goal entry and ignores start_date. For a start_date of today or later, it replaces goals already scheduled in the six months from start_date. For a start_date before today (in the user's timezone), only that date is written. Fields left out take the values active on start_date. If protein/carbs/fat are stored as percentages and none of them is given, their grams follow the new calories; giving any of them clears the stored percentages. weight is the target body weight. It has no start date and replaces the current one. A call with only weight (and weight_unit) saves just the target weight, adds no goal entry and ignores start_date. weight_unit is kg or lbs; pass it unless the user has a weight unit set in their preferences. No tool can change the step goal: tell the user to set it on the app's Goals page. Only the account owner can set the target weight: on another account, a call with weight is refused entirely
- action: 'list_goal_timeline' — lists the dated goal changes (calories, macros, water), newest first, then the default goals used when no dated goal applies
- action: 'get_diet_phases' — the diet phase plan (dated loss / maintenance / gain phases that set Goal Mode per day): today's phase, days left, the next phase and every phase`,
      inputSchema: manageGoalsInput,
      execute: async (rawArgs, options): Promise<string> => {
        const normalized = normalizeActionArgs(
          rawArgs,
          tz,
          VALID_ACTIONS,
          (args) => {
            if (
              args.calories !== undefined ||
              args.protein !== undefined ||
              args.carbs !== undefined ||
              args.fat !== undefined ||
              args.water_goal_ml !== undefined ||
              args.weight !== undefined ||
              args.start_date !== undefined ||
              args.caffeine_mg !== undefined ||
              args.alcohol_g !== undefined ||
              args.added_sugars !== undefined ||
              args.goal_directions !== undefined
            ) {
              return 'set_goals';
            }
            return undefined;
          }
        );
        const moved = resolveRemovedToolCall(
          'sparky_manage_goals',
          normalized,
          { onlyKnownArgs: true }
        );
        if (moved) return runTool(tools, moved, options);
        const parsed = manageGoalsSchema.safeParse(normalized);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const args: ManageGoalsInput = parsed.data;
        try {
          switch (args.action) {
            case 'set_goals': {
              const startDate = args.start_date || todayInZone(tz);
              const {
                action: _action,
                start_date: _startDate,
                weight,
                weight_unit: weightUnitArg,
                goal_directions: goalDirections,
                ...goalFields
              } = args;
              const directionChanges = goalDirections
                ? toGoalPreferenceChanges(goalDirections)
                : [];
              // Empty values a model fills in (null, {}, []) don't count as goals.
              const hasGoalValue = Object.values(goalFields).some(
                (v) =>
                  v !== undefined &&
                  v !== null &&
                  !(Array.isArray(v) && v.length === 0) &&
                  !(
                    typeof v === 'object' &&
                    !Array.isArray(v) &&
                    Object.keys(v).length === 0
                  )
              );
              // The target weight is validated first and written only after the
              // goal timeline, so a failed timeline write leaves it untouched.
              let targetWeightKg: number | undefined;
              let weightText = '';
              let weightLabel = '';
              if (weight !== undefined) {
                // The target weight lives with the onboarding data, which only
                // the account owner may change (as in PUT /onboarding/target-weight).
                if (actorUserIdFor(userId) !== userId) {
                  return ERRORS.OWN_ACCOUNT_ONLY();
                }
                let weightUnit: string | undefined = weightUnitArg;
                if (weightUnit === undefined) {
                  const prefs = await preferenceService.getUserPreferences(
                    actorUserIdFor(userId),
                    userId
                  );
                  // No kg fallback: getUserPreferences returns defaults without
                  // a weight unit when the row is missing or the read fails.
                  const pref = String(
                    prefs?.default_weight_unit ?? ''
                  ).toLowerCase();
                  weightUnit =
                    pref === 'kg'
                      ? 'kg'
                      : pref === 'lbs' || pref === 'lb'
                        ? 'lbs'
                        : undefined;
                  if (weightUnit === undefined) {
                    return ERRORS.VALIDATION(
                      'weight: pass weight_unit (kg or lbs) with the target weight'
                    );
                  }
                }
                // NUMERIC(5,2) column: round as it would, refuse what it can't hold.
                const kg =
                  Math.round(convertWeight(weight, weightUnit, 'kg') * 100) /
                  100;
                if (!(kg > 0 && kg <= 999.99)) {
                  return ERRORS.VALIDATION(
                    `weight: ${weight} ${weightUnit} is out of range; the target weight must be above 0 and at most 999.99 kg`
                  );
                }
                targetWeightKg = kg;
                weightLabel =
                  weightUnit === 'kg'
                    ? `${kg} kg`
                    : `${weight} ${weightUnit} (${kg} kg)`;
                weightText =
                  weightUnit === 'kg'
                    ? `Target weight set to ${kg} kg.`
                    : `Target weight set to ${weight} ${weightUnit} (${kg} kg).`;
              }
              // A goal_directions given as {}, null or a blank sets nothing (the
              // schema drops it); with nothing else given it must not fall
              // through to a cascading rewrite of the scheduled goals.
              if (
                !hasGoalValue &&
                weight === undefined &&
                directionChanges.length === 0 &&
                (normalized as Record<string, unknown>).goal_directions !==
                  undefined
              ) {
                return ERRORS.VALIDATION(
                  'goal_directions is empty, so there is nothing to set. Name at least one nutrient, e.g. {"calories":"maximum"}.'
                );
              }
              // manageGoalTimeline silently drops custom nutrients the user does
              // not have, and would still rewrite the timeline; refuse instead.
              const customNames = Object.keys(args.custom_nutrients ?? {});
              if (customNames.length > 0) {
                const known = new Set(
                  (
                    (await customNutrientService.getCustomNutrients(
                      userId
                    )) as { name?: string }[]
                  ).map((cn) => cn?.name)
                );
                const unknownNames = customNames.filter(
                  (name) => !known.has(name)
                );
                if (unknownNames.length > 0) {
                  return ERRORS.VALIDATION(
                    `custom_nutrients: ${unknownNames.join(', ')} ${unknownNames.length === 1 ? 'is not a custom nutrient' : 'are not custom nutrients'} of this user. Use the exact names of the user's custom nutrients; nothing was saved.`
                  );
                }
              }
              // Directions are checked before anything is written and saved
              // after the goal values, so a failed timeline write leaves them
              // as they were and a new direction never applies to old values.
              let directionsText = '';
              let directionsSummary = '';
              const saveDirections = async () => {
                if (directionChanges.length === 0) return;
                await nutrientGoalPreferenceService.setGoalPreferences(
                  userId,
                  directionChanges
                );
                directionsSummary = `goal directions set (${describeDirectionChanges(directionChanges)})`;
                directionsText = `Goal directions set (${describeDirectionChanges(directionChanges)}).`;
              };
              try {
                await nutrientGoalPreferenceService.validateGoalPreferenceChanges(
                  userId,
                  directionChanges
                );
                if (!hasGoalValue) await saveDirections();
              } catch (error) {
                if (isGoalPreferenceValidationError(error)) {
                  return ERRORS.VALIDATION(`goal_directions: ${error.message}`);
                }
                throw error;
              }
              // A call with only the target weight and/or directions must not
              // add a goal timeline entry: neither has a start date.
              if (
                !hasGoalValue &&
                (targetWeightKg !== undefined || directionChanges.length > 0)
              ) {
                if (targetWeightKg !== undefined) {
                  try {
                    await onboardingService.setTargetWeight(
                      userId,
                      targetWeightKg
                    );
                  } catch (error) {
                    if (directionChanges.length === 0) throw error;
                    log('error', '[Goal Tool] Error:', error);
                    return (
                      `⚠️ Partial success: ${directionsText} The target weight of ${weightLabel} was NOT saved: ${describeDbError(error) || 'a database error occurred'}.\n\n` +
                      'Tell the user the target weight was not changed. Do not repeat this call: to save it, call set_goals with only weight and weight_unit.'
                    );
                  }
                }
                const undated =
                  targetWeightKg !== undefined && directionChanges.length > 0
                    ? 'The target weight and goal directions have'
                    : targetWeightKg !== undefined
                      ? 'The target weight has'
                      : 'Goal directions have';
                const done = [directionsText, weightText]
                  .filter(Boolean)
                  .join(' ');
                return formatConfirmation(
                  args.start_date
                    ? `${done} ${undated} no start date, so start_date was not used.`
                    : done
                );
              }
              const existingGoals = (await goalService.getUserGoals(
                userId,
                startDate
              )) as Record<string, unknown>;
              // Stored macro percentages / g/kg make manageGoalTimeline recompute
              // the gram values, so only carry them over when no gram value was given.
              const macroGramsGiven =
                args.protein !== undefined ||
                args.carbs !== undefined ||
                args.fat !== undefined;
              // Build base payload with required fields, using existing goals as defaults
              const payload: Record<string, unknown> = {
                p_start_date: startDate,
                p_cascade: true,
                p_calories: args.calories ?? existingGoals.calories,
                p_protein: args.protein ?? existingGoals.protein,
                p_carbs: args.carbs ?? existingGoals.carbs,
                p_fat: args.fat ?? existingGoals.fat,
                p_water_goal_ml:
                  args.water_goal_ml ?? existingGoals.water_goal_ml,
                p_saturated_fat:
                  args.saturated_fat ?? existingGoals.saturated_fat,
                p_polyunsaturated_fat:
                  args.polyunsaturated_fat ?? existingGoals.polyunsaturated_fat,
                p_monounsaturated_fat:
                  args.monounsaturated_fat ?? existingGoals.monounsaturated_fat,
                p_trans_fat: args.trans_fat ?? existingGoals.trans_fat,
                p_cholesterol: args.cholesterol ?? existingGoals.cholesterol,
                p_sodium: args.sodium ?? existingGoals.sodium,
                p_potassium: args.potassium ?? existingGoals.potassium,
                p_dietary_fiber:
                  args.dietary_fiber ?? existingGoals.dietary_fiber,
                p_sugars: args.sugars ?? existingGoals.sugars,
                p_vitamin_a: args.vitamin_a ?? existingGoals.vitamin_a,
                p_vitamin_c: args.vitamin_c ?? existingGoals.vitamin_c,
                p_calcium: args.calcium ?? existingGoals.calcium,
                p_iron: args.iron ?? existingGoals.iron,
                p_caffeine_mg: args.caffeine_mg ?? existingGoals.caffeine_mg,
                p_alcohol_g: args.alcohol_g ?? existingGoals.alcohol_g,
                p_added_sugars: args.added_sugars ?? existingGoals.added_sugars,
                // Preserve custom nutrients if not provided
                custom_nutrients:
                  args.custom_nutrients ?? existingGoals.custom_nutrients,
                // No tool parameters exist for these; manageGoalTimeline would
                // otherwise zero the exercise targets and clear the meal/macro
                // distribution (cleanNumber), unlike the web UI which always sends them.
                p_target_exercise_calories_burned:
                  existingGoals.target_exercise_calories_burned,
                p_target_exercise_duration_minutes:
                  existingGoals.target_exercise_duration_minutes,
                // No set_goals parameter for steps: pass the active goal on, or
                // the cascade (which deletes the goals it replaces) or a new
                // row for a past date would leave the steps goal empty.
                p_target_steps: existingGoals.target_steps,
                p_breakfast_percentage: existingGoals.breakfast_percentage,
                p_lunch_percentage: existingGoals.lunch_percentage,
                p_dinner_percentage: existingGoals.dinner_percentage,
                p_snacks_percentage: existingGoals.snacks_percentage,
                custom_meal_percentages: existingGoals.custom_meal_percentages,
                ...(macroGramsGiven
                  ? {}
                  : {
                      p_protein_percentage: existingGoals.protein_percentage,
                      p_carbs_percentage: existingGoals.carbs_percentage,
                      p_fat_percentage: existingGoals.fat_percentage,
                      p_protein_g_per_kg: existingGoals.protein_g_per_kg,
                      p_carbs_g_per_kg: existingGoals.carbs_g_per_kg,
                      p_fat_g_per_kg: existingGoals.fat_g_per_kg,
                      p_macro_reference_weight_kg:
                        existingGoals.macro_reference_weight_kg,
                    }),
              };
              await goalService.manageGoalTimeline(userId, payload);
              // Read back, so the reply states what was stored, not what was
              // asked for, and keeps the old values for an undo.
              let changedText = '';
              try {
                const savedGoals = (await goalService.getUserGoals(
                  userId,
                  startDate
                )) as Record<string, unknown>;
                const changes = savedGoalChanges(existingGoals, savedGoals);
                if (changes.length) {
                  changedText = `Changed: ${changes.join(', ')}.`;
                }
              } catch (error) {
                log(
                  'warn',
                  '[Goal Tool] Could not read the saved goals:',
                  error
                );
              }
              try {
                await saveDirections();
              } catch (error) {
                // Not an "Error [...]" result: the goals ARE saved, and a
                // repeat of this call would write the goal timeline twice.
                log('error', '[Goal Tool] Error:', error);
                const reason = isGoalPreferenceValidationError(error)
                  ? error.message
                  : describeDbError(error) || 'a database error occurred';
                const weightToo = targetWeightKg !== undefined;
                return (
                  `⚠️ Partial success: goals set successfully starting from ${startDate}, but the goal directions (${describeDirectionChanges(directionChanges)}) were NOT saved: ${reason}.` +
                  (weightToo
                    ? ` The target weight of ${weightLabel} was not saved either.`
                    : '') +
                  `\n\nDo not repeat this call, the goals are already saved. A call with only goal_directions${weightToo ? ' and weight' : ''} saves ${weightToo ? 'them' : 'the directions'} without touching the goal timeline.`
                );
              }
              if (targetWeightKg !== undefined) {
                try {
                  await onboardingService.setTargetWeight(
                    userId,
                    targetWeightKg
                  );
                } catch (error) {
                  // Not an "Error [...]" result: the goals ARE saved, and a
                  // client that reads the call as failed would repeat it and
                  // write the goal timeline twice. The service logs the error.
                  const cause =
                    (error as { cause?: unknown } | null)?.cause ?? error;
                  const detail = describeDbError(cause);
                  const reason = isPermissionDenied(cause)
                    ? 'this account may not change it'
                    : detail
                      ? `the database rejected it (${detail})`
                      : 'a database error occurred';
                  return (
                    `⚠️ Partial success: goals set successfully starting from ${startDate}${directionsSummary ? ` and ${directionsSummary}` : ''}, but the target weight of ${weightLabel} was NOT saved: ${reason}.\n\n` +
                    'Do not repeat this call, the goals are already saved. Tell the user the target weight was not changed.'
                  );
                }
              }
              return formatConfirmation(
                [
                  `Goals set successfully starting from ${startDate}.`,
                  changedText,
                  directionsText,
                  weightText,
                ]
                  .filter(Boolean)
                  .join(' ')
              );
            }

            case 'list_goal_timeline': {
              const timeline = await goalRepository.getGoalTimeline(userId);
              // Newest first; Postgres sorts the undated default row first, but
              // it only applies when no dated goal does, so it goes last.
              const ordered = [
                ...timeline.filter((g) => !isMissing(g.goal_date)),
                ...timeline.filter((g) => isMissing(g.goal_date)),
              ];
              const part = (value: unknown, text: (v: unknown) => string) =>
                isMissing(value) ? [] : [text(roundGoalValue(value))];
              return formatList(ordered, 'Goal Timeline', (g) => {
                const label = isMissing(g.goal_date)
                  ? 'Default (no start date)'
                  : dayString(g.goal_date);
                const values = [
                  ...part(g.calories, (v) => `${v} kcal`),
                  ...part(g.protein, (v) => `P: ${v}g`),
                  ...part(g.carbs, (v) => `C: ${v}g`),
                  ...part(g.fat, (v) => `F: ${v}g`),
                  ...part(g.water_goal_ml, (v) => `W: ${v}ml`),
                ];
                return `**${label}**: ${values.join(' | ') || 'no values'}`;
              });
            }

            case 'get_diet_phases': {
              // The same grants as the HTTP route: diary or reports access.
              if (!(await canReadGoals(userId))) return ERRORS.NOT_ALLOWED();
              return formatDietPhases(await getDietPhaseOverview(userId));
            }

            default:
              return ERRORS.INVALID_ACTION(
                String((args as { action?: unknown }).action),
                VALID_ACTIONS
              );
          }
        } catch (error) {
          log('error', '[Goal Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_goal_snapshot: tool({
      description:
        "Returns the nutrition, water and step goals active on a date (default today), as the app shows it: calories (kcal), macros (carbs are total carbs; sparky_get_day_status has net carbs for a user who counts those), fiber, sugars, added_sugars, alcohol_g and fats (g), water_goal_ml, minerals, vitamin_c, cholesterol and caffeine_mg (mg), vitamin_a (µg), target_steps and custom_nutrients. null means not set; so does 0 for protein, carbs, fat, steps, vitamins, minerals, cholesterol, fiber, sugars and the single fats. goal_directions says whether each goal is a minimum, a maximum or a target range; isDefault means the user never chose that direction; directions have no date, so these are the current ones for any date. calorie_cycling, weekly_calorie_budget (the week's earlier over- or under-eating shared over the days left), breastfeeding and workout_refuel (part of the day's workouts, already in calories) say how they changed that day's calories. The target weight is not in it.",
      inputSchema: goalSnapshotSchema,
      execute: async (rawArgs) => {
        const parsed = goalSnapshotSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          if (!(await canReadGoals(userId))) return ERRORS.NOT_ALLOWED();
          // adjust=true so the snapshot matches the goal-mode-calculated goal
          // shown on the Diary tab. set_goals works on the raw goals, since it
          // saves them.
          const date =
            parsed.data.target_date || parsed.data.date || todayInZone(tz);
          const [goals, effectiveGoalTypes] = await Promise.all([
            goalService.getUserGoals(userId, date, undefined, true) as Promise<
              Record<string, unknown>
            >,
            // The goals are still worth returning without their directions.
            nutrientGoalPreferenceService
              .getEffectiveGoalTypes(userId, { markDefaults: true })
              .catch((error: unknown) => {
                log(
                  'warn',
                  '[Goal Tool] Failed to load goal directions:',
                  error
                );
                return null;
              }),
          ]);
          const data: Record<string, unknown> = { date };
          for (const field of GOAL_SNAPSHOT_FIELDS) {
            if (field in goals) {
              data[field] = roundGoalValue(goals[field]);
            }
          }
          const custom = Object.entries(
            (goals.custom_nutrients as Record<string, unknown> | null) ?? {}
          );
          if (custom.length > 0) {
            data['custom_nutrients'] = Object.fromEntries(
              custom.map(([name, amount]) => [name, roundGoalValue(amount)])
            );
          }
          const cycling = goals.calorie_cycling as
            CalorieCyclingDay | undefined;
          if (cycling) {
            data['calorie_cycling'] = {
              status: cycling.status,
              day_type: cycling.dayType,
              base_calories: cycling.baseTarget,
              change_kcal: cycling.delta,
              held_at_safety_floor: cycling.clampedToFloor,
            };
          }
          const budget = goals.weekly_calorie_budget as
            WeeklyCalorieBudgetDay | undefined;
          if (budget) {
            data['weekly_calorie_budget'] = {
              change_kcal: budget.shift,
              limited_by: budget.limitedBy,
              week_start: budget.weekStart,
              week_end: budget.weekEnd,
              under_so_far_kcal: budget.carryover,
              days_left: budget.daysLeft,
            };
          }
          const breastfeeding = goals.breastfeeding as
            LactationEnergy | undefined;
          if (breastfeeding) {
            data['breastfeeding'] = {
              status: breastfeeding.status,
              added_kcal: breastfeeding.addedKcal,
            };
          }
          const refuel = goals.workout_refuel as WorkoutRefuelDay | undefined;
          if (refuel) {
            data['workout_refuel'] = {
              percentage: refuel.percentage,
              workout_kcal: refuel.workoutKcal,
              added_kcal: refuel.addedKcal,
            };
          }
          if (effectiveGoalTypes) {
            data['goal_directions'] = effectiveGoalTypes;
          } else {
            data['note'] =
              'Goal directions could not be loaded, so none are shown; this does not mean none are set.';
          }
          return formatJsonResult(data);
        } catch (error) {
          log('error', '[Goal Tool] sparky_get_goal_snapshot error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND(
              'Goal',
              parsed.data.target_date || parsed.data.date || 'unknown'
            );
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
  return tools;
}
