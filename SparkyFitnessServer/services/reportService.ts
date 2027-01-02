import {
  getRecordedTimeOffDays,
  getTimeOffDays,
  getTimeOffStateOrNone,
} from './trainingBreakService.js';
import reportRepository from '../models/reportRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import measurementService from './measurementService.js';
import userRepository from '../models/userRepository.js';
import goalService from './goalService.js';
import preferenceRepository from '../models/preferenceRepository.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';
import { preferencesOnDay } from './calorieRuleHistoryService.js';
import bmrService from './bmrService.js';
import sleepAnalyticsService from './sleepAnalyticsService.js';
import customNutrientService from './customNutrientService.js';
import medicationRepository from '../models/medicationRepository.js';
import medicationEntryRepository from '../models/medicationEntryRepository.js';
import sleepScienceRepository from '../models/sleepScienceRepository.js';
import symptomRepository from '../models/symptomRepository.js';
import injectionRepository from '../models/injectionRepository.js';
import titrationRepository from '../models/titrationRepository.js';
import { log } from '../config/logging.js';
import {
  addDays,
  compareDays,
  FOOD_VARIANT_NUTRIENT_FIELDS,
  todayInZone,
  isUsableMeasuredBmr,
  calculateExerciseVariety,
  calculateMuscleGroupRecovery,
  calculateMuscleGroupSets,
  primaryMusclesOf,
  bodyWeightOnDay,
  effectiveLoadKg,
  volumeMultiplier,
  epleyOneRepMaxKg,
  resolveExerciseModality,
  buildTrainingConsistency,
  filterEntriesByModality,
  type TrainingConsistencyModality,
  computeTrainingLoad,
  computeFitnessFatigue,
  computeRunningEstimates,
  classifyActivitySport,
  VO2_WINDOW_DAYS,
  type RunningEstimates,
  computeReadiness,
  RECENT_NIGHTS,
  CURVE_DAYS,
  WARMUP_DAYS,
  type FitnessFatigue,
  type Readiness,
  type ReadinessInput,
  LOAD_WEEKS,
  type TrainingLoad,
  weekStartOf,
  TRAINING_CONSISTENCY_WEEKS,
  type TrainingConsistency,
  buildMuscleVolume,
  suggestDeload,
  DELOAD_HISTORY_WEEKS,
  WEEKLY_HARD_SETS_MIN,
  WEEKLY_HARD_SETS_MAX,
  type StrengthVolume,
  isPlannedEntryRow,
  type PlannedEntryRowInput,
} from '@workspace/shared';
import { ageOnDay } from '../utils/dateHelpers.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import heartRateZoneService from './heartRateZoneService.js';
import { getDailyWalkingLoads } from './walkingLoadService.js';
import { loadFirstDayOfWeek } from '../utils/firstDayOfWeek.js';
import { parseJsonArrayField } from '../utils/exerciseJsonFields.js';

interface CustomNutrientDefinition {
  id: string;
  user_id: string;
  name: string;
  unit: string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface TabularFoodRow {
  food_name: string;
  brand?: string | null;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  saturated_fat?: number;
  polyunsaturated_fat?: number;
  monounsaturated_fat?: number;
  trans_fat?: number;
  cholesterol?: number;
  sodium?: number;
  potassium?: number;
  dietary_fiber?: number;
  sugars?: number;
  glycemic_index?: number;
  vitamin_a?: number;
  vitamin_c?: number;
  calcium?: number;
  iron?: number;
  caffeine_mg?: number;
  water_ml?: number;
  alcohol_g?: number;
  added_sugars?: number;
  serving_size: number;
  [key: string]: unknown;
}

interface MeasurementEntry {
  entry_date: string | Date;
  weight?: number | string | null;
  height?: number | string | null;
  body_fat_percentage?: number | string | null;
  bmr?: number | string | null;
  [key: string]: unknown;
}

interface WorkoutEntry {
  entry_date: string | Date;
  exercise_name: string;
  workout_format?: string;
  exercise_id?: string;
  exercise_category?: string;
  exercise_calories_per_hour?: number;
  exercise_equipment?: string;
  exercise_primary_muscles?: string;
  exercise_secondary_muscles?: string;
  exercise_instructions?: string;
  exercise_images?: string;
  exercise_source?: string;
  exercise_source_id?: string;
  exercise_user_id?: string;
  exercise_is_custom?: boolean;
  exercise_level?: string;
  exercise_force?: string;
  exercise_mechanic?: string;
  exercise_modality?: string | null;
  exercise_load_convention?: string | null;
  sets?: Array<{
    weight?: string | number;
    reps?: string | number;
    side?: 'left' | 'right' | null;
  }>;
  exercises?: {
    primary_muscles?: string;
  };
}

interface PrRecord {
  date: string | Date;
  oneRM: number | null;
  maxWeight: number;
  maxReps: number;
}

interface SetData {
  reps: number[];
  weight: number[];
  avgReps?: number;
  avgWeight?: number;
}

interface ExercisePerformance {
  firstSet: SetData;
  middleSet: SetData;
  lastSet: SetData;
}

async function getReportsData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  try {
    // Fetch custom nutrients first as they are needed for dynamic SQL generation in repositories
    const customNutrients =
      await customNutrientService.getCustomNutrients(targetUserId);
    const [
      fetchedNutritionData,
      tabularDataRaw,
      exerciseEntriesRaw,
      measurementData,
      customCategoriesResult,
      userProfile,
      userPreferences,
      calorieRuleHistory,
      sleepAnalyticsData,
      medications,
      medicationEntries,
      symptomEntries,
      injections,
      waterTotals,
    ] = await Promise.all([
      reportRepository.getNutritionData(
        targetUserId,
        startDate,
        endDate,
        customNutrients
      ),
      reportRepository.getTabularFoodData(
        targetUserId,
        startDate,
        endDate,
        customNutrients
      ),
      reportRepository.getExerciseEntries(targetUserId, startDate, endDate),
      reportRepository.getMeasurementData(targetUserId, startDate, endDate),
      measurementService.getCustomCategories(authenticatedUserId, targetUserId),
      userRepository.getUserProfile(targetUserId),
      preferenceRepository.getUserPreferences(targetUserId),
      calorieRuleHistoryRepository.getCalorieRuleHistory(
        targetUserId,
        startDate,
        endDate
      ),
      sleepAnalyticsService.getSleepAnalytics(targetUserId, startDate, endDate),
      medicationRepository.listMedications(targetUserId),
      medicationEntryRepository.listEntries(targetUserId, {
        fromDate: startDate,
        toDate: endDate,
      }),
      symptomRepository.listSymptomEntries(targetUserId, {
        fromDate: startDate,
        toDate: endDate,
      }),
      injectionRepository.listInjections(targetUserId, {
        fromDate: startDate,
        toDate: endDate,
      }),
      measurementRepository.getWaterTotalsByDateRange(
        targetUserId,
        startDate,
        endDate
      ),
    ]);
    const waterByDate = new Map<string, number>();
    for (const row of waterTotals as Array<{
      entry_date: string;
      total_ml: string | number;
    }>) {
      waterByDate.set(row.entry_date, Number(row.total_ml) || 0);
    }
    const customMeasurementsData = [];
    for (const category of customCategoriesResult) {
      const customMeasurementResult =
        await reportRepository.getCustomMeasurementsData(
          targetUserId,
          category.id,
          startDate,
          endDate
        );
      for (let i = 0; i < customMeasurementResult.length; i++) {
        customMeasurementsData.push(customMeasurementResult[i]);
      }
    }
    const tabularData = tabularDataRaw.map((row: TabularFoodRow) => {
      // Custom nutrients are now already in the row, scaled and summed by the repository
      return {
        ...row,
        foods: {
          name: row.food_name,
          brand: row.brand,
          calories: row.calories,
          protein: row.protein,
          carbs: row.carbs,
          fat: row.fat,
          saturated_fat: row.saturated_fat,
          polyunsaturated_fat: row.polyunsaturated_fat,
          monounsaturated_fat: row.monounsaturated_fat,
          trans_fat: row.trans_fat,
          cholesterol: row.cholesterol,
          sodium: row.sodium,
          potassium: row.potassium,
          dietary_fiber: row.dietary_fiber,
          sugars: row.sugars,
          glycemic_index: row.glycemic_index,
          vitamin_a: row.vitamin_a,
          vitamin_c: row.vitamin_c,
          calcium: row.calcium,
          iron: row.iron,
          caffeine_mg: row.caffeine_mg,
          water_ml: row.water_ml,
          alcohol_g: row.alcohol_g,
          added_sugars: row.added_sugars,
          serving_size: row.serving_size,
        },
      };
    });
    const nutritionData = fetchedNutritionData.map(
      (item: Record<string, string | number>) => {
        const mappedItem: Record<string, string | number> = {
          date: item.date,
          calories: parseFloat(String(item.calories)) || 0,
          protein: parseFloat(String(item.protein)) || 0,
          carbs: parseFloat(String(item.carbs)) || 0,
          fat: parseFloat(String(item.fat)) || 0,
          saturated_fat: parseFloat(String(item.saturated_fat)) || 0,
          polyunsaturated_fat:
            parseFloat(String(item.polyunsaturated_fat)) || 0,
          monounsaturated_fat:
            parseFloat(String(item.monounsaturated_fat)) || 0,
          trans_fat: parseFloat(String(item.trans_fat)) || 0,
          cholesterol: parseFloat(String(item.cholesterol)) || 0,
          sodium: parseFloat(String(item.sodium)) || 0,
          potassium: parseFloat(String(item.potassium)) || 0,
          dietary_fiber: parseFloat(String(item.dietary_fiber)) || 0,
          sugars: parseFloat(String(item.sugars)) || 0,
          vitamin_a: parseFloat(String(item.vitamin_a)) || 0,
          vitamin_c: parseFloat(String(item.vitamin_c)) || 0,
          calcium: parseFloat(String(item.calcium)) || 0,
          iron: parseFloat(String(item.iron)) || 0,
          caffeine_mg: parseFloat(String(item.caffeine_mg)) || 0,
          alcohol_g: parseFloat(String(item.alcohol_g)) || 0,
          added_sugars: parseFloat(String(item.added_sugars)) || 0,
          water: waterByDate.get(String(item.date)) || 0,
        };
        FOOD_VARIANT_NUTRIENT_FIELDS.forEach((nutrient) => {
          mappedItem[`food_${nutrient}`] =
            parseFloat(String(item[`food_${nutrient}`])) || 0;
          mappedItem[`supplement_${nutrient}`] =
            parseFloat(String(item[`supplement_${nutrient}`])) || 0;
        });
        // Map custom nutrients dynamically
        customNutrients.forEach((cn: CustomNutrientDefinition) => {
          const key = cn.name; // Use exact name as key, matching frontend expectation
          mappedItem[key] = parseFloat(String(item[key])) || 0;
          mappedItem[`food_${key}`] =
            parseFloat(String(item[`food_${key}`])) || 0;
          mappedItem[`supplement_${key}`] =
            parseFloat(String(item[`supplement_${key}`])) || 0;
        });
        return mappedItem;
      }
    );
    // BMR Calculation
    if (userProfile && userPreferences) {
      const gender = userProfile.gender;
      nutritionData.forEach((day: Record<string, unknown>) => {
        // The settings in force on that day, not today's (#1795).
        const dayPreferences = preferencesOnDay(
          userPreferences,
          calorieRuleHistory,
          String(day.date).slice(0, 10)
        );
        const bmrAlgorithm = dayPreferences.bmr_algorithm;
        const age = ageOnDay(
          userProfile.date_of_birth,
          String(day.date).slice(0, 10)
        );
        // Find the most recent measurement on or before the current day
        const relevantMeasurements = (measurementData as MeasurementEntry[])
          .filter(
            (m: MeasurementEntry) =>
              new Date(m.entry_date as string) <= new Date(day.date as string)
          )

          .sort(
            // @ts-expect-error
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (a: any, b: any) => new Date(b.entry_date) - new Date(a.entry_date)
          );
        const latestMeasurement = relevantMeasurements[0];
        const weight =
          latestMeasurement?.weight !== null &&
          latestMeasurement?.weight !== undefined
            ? Number(latestMeasurement.weight)
            : undefined;
        const height =
          latestMeasurement?.height !== null &&
          latestMeasurement?.height !== undefined
            ? Number(latestMeasurement.height)
            : undefined;
        const bodyFat =
          latestMeasurement?.body_fat_percentage !== null &&
          latestMeasurement?.body_fat_percentage !== undefined
            ? Number(latestMeasurement.body_fat_percentage)
            : undefined;
        // Exact date, unlike the body metrics above: a measured BMR describes the
        // day it was taken, so it is never carried forward onto later days.
        const measuredBmr = (measurementData as MeasurementEntry[]).find(
          (m: MeasurementEntry) =>
            String(m.entry_date).slice(0, 10) ===
              String(day.date).slice(0, 10) &&
            m.bmr !== null &&
            m.bmr !== undefined
        )?.bmr;
        let formulaBmr: number | null = null;
        if (weight && height && age && gender && bmrAlgorithm) {
          try {
            formulaBmr = bmrService.calculateBmr(
              bmrAlgorithm,
              weight,
              height,
              age,
              gender,
              bodyFat
            );
          } catch (error) {
            log(
              'warn',
              // @ts-expect-error TS(2571): Object is of type 'unknown'.
              `Could not calculate BMR for user ${targetUserId} on date ${day.date}: ${error.message}`
            );
            formulaBmr = null;
          }
        }
        // The measured reading wins only if it is plausible against this person's
        // own formula estimate; with no estimate to compare, the absolute bounds
        // decide on their own.
        day.bmr =
          dayPreferences.use_external_bmr &&
          isUsableMeasuredBmr(measuredBmr, formulaBmr)
            ? Number(measuredBmr)
            : formulaBmr;
        day.include_bmr_in_net_calories =
          dayPreferences.include_bmr_in_net_calories;
      });
    }
    const exerciseEntries = exerciseEntriesRaw.map((entry: WorkoutEntry) => ({
      ...entry,

      exercises: {
        id: entry.exercise_id,
        name: entry.exercise_name,
        category: entry.exercise_category,
        calories_per_hour: entry.exercise_calories_per_hour,
        equipment: parseJsonArrayField(entry.exercise_equipment),
        primary_muscles: parseJsonArrayField(entry.exercise_primary_muscles),
        secondary_muscles: parseJsonArrayField(
          entry.exercise_secondary_muscles
        ),
        instructions: parseJsonArrayField(entry.exercise_instructions),
        images: parseJsonArrayField(entry.exercise_images),
        source: entry.exercise_source,
        source_id: entry.exercise_source_id,
        user_id: entry.exercise_user_id,
        is_custom: entry.exercise_is_custom,
        level: entry.exercise_level,
        force: entry.exercise_force,
        mechanic: entry.exercise_mechanic,
        modality: resolveExerciseModality(
          entry.exercise_modality,
          entry.exercise_category
        ),
        load_convention: entry.exercise_load_convention ?? 'total',
        bodyweight_percentage:
          (entry as { exercise_bodyweight_percentage?: number | null })
            .exercise_bodyweight_percentage ?? 100,
      },
    }));

    // Fetch titration steps in a single query (avoid N+1 pattern)
    const medIds = new Set(medications.map((m: any) => m.id));
    const allTitrationSteps =
      await titrationRepository.listStepsForUser(targetUserId);
    const titrationSteps = allTitrationSteps.filter((step: any) =>
      medIds.has(step.medication_id)
    );

    return {
      nutritionData,
      tabularData,
      exerciseEntries, // Include exercise entries
      measurementData,
      customCategories: customCategoriesResult,
      customMeasurementsData,
      sleepAnalyticsData, // New: Include sleep analytics data
      medications,
      medicationEntries,
      symptomEntries,
      injections,
      titrationSteps,
    };
  } catch (error) {
    log(
      'error',
      `Error fetching reports data for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getMiniNutritionTrends(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  try {
    if (!targetUserId) {
      log(
        'error',
        'getMiniNutritionTrends: targetUserId is undefined. Returning empty array.'
      );
      return [];
    }
    // Fetch custom nutrients to include in the trends
    const customNutrients =
      await customNutrientService.getCustomNutrients(targetUserId);
    const result = await reportRepository.getMiniNutritionTrends(
      targetUserId,
      startDate,
      endDate,
      customNutrients
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const formattedResults = result.map((row: any) => {
      const mappedRow = {
        date: row.entry_date,
        calories: parseFloat(row.total_calories || 0),
        protein: parseFloat(row.total_protein || 0),
        carbs: parseFloat(row.total_carbs || 0),
        fat: parseFloat(row.total_fat || 0),
        saturated_fat: parseFloat(row.total_saturated_fat) || 0,
        polyunsaturated_fat: parseFloat(row.total_polyunsaturated_fat) || 0,
        monounsaturated_fat: parseFloat(row.total_monounsaturated_fat) || 0,
        trans_fat: parseFloat(row.total_trans_fat) || 0,
        cholesterol: parseFloat(row.total_cholesterol) || 0,
        sodium: parseFloat(row.total_sodium) || 0,
        potassium: parseFloat(row.total_potassium) || 0,
        dietary_fiber: parseFloat(row.total_dietary_fiber) || 0,
        sugars: parseFloat(row.total_sugars) || 0,
        vitamin_a: parseFloat(row.total_vitamin_a) || 0,
        vitamin_c: parseFloat(row.total_vitamin_c) || 0,
        calcium: parseFloat(row.total_calcium) || 0,
        iron: parseFloat(row.total_iron) || 0,
        caffeine_mg: parseFloat(row.total_caffeine_mg) || 0,
        alcohol_g: parseFloat(row.total_alcohol_g) || 0,
        added_sugars: parseFloat(row.total_added_sugars) || 0,
      };
      // Map custom nutrients dynamically
      customNutrients.forEach((cn: CustomNutrientDefinition) => {
        // The repository will return them as columns like "MyNutrient", matching the nutrient name
        // However, standard nutrients in this query are prefixed with "total_", so let's check how we implement the repo.
        // Usually, for consistency, I might prefix them or just use the name.
        // Let's assume for now I will use the raw name in the repo query to match getNutritionData pattern.
        // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
        mappedRow[cn.name] = parseFloat(row[cn.name] || 0);
      });
      return mappedRow;
    });
    return formattedResults;
  } catch (error) {
    log(
      'error',
      `Error fetching mini nutrition trends for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getNutritionTrendsWithGoals(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  try {
    // Fetch daily nutrition data
    const nutritionData = await reportRepository.getNutritionData(
      targetUserId,
      startDate,
      endDate
    );
    // Fetch daily goals for range with adjustments (deficit targets, adaptive TDEE offset)
    const rangeGoals = (await goalService.getUserGoals(
      targetUserId,
      startDate,
      endDate,
      true // adjust = true
    )) as Record<string, any>;

    // Create a map for quick lookup of nutrition data by date
    const nutritionMap = new Map(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      nutritionData.map((item: any) => [item.date, item])
    );
    const trendData = [];
    let currentDay = startDate;
    while (compareDays(currentDay, endDate) <= 0) {
      const dailyNutrition = nutritionMap.get(currentDay) || {};
      const dailyGoal = rangeGoals[currentDay] || {};

      trendData.push({
        date: currentDay,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        calories: parseFloat(dailyNutrition.calories || 0),
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        protein: parseFloat(dailyNutrition.protein || 0),
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        carbs: parseFloat(dailyNutrition.carbs || 0),
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        fat: parseFloat(dailyNutrition.fat || 0),
        calorieGoal: parseFloat(dailyGoal.calories || 0),
        proteinGoal: parseFloat(dailyGoal.protein || 0),
        carbsGoal: parseFloat(dailyGoal.carbs || 0),
        fatGoal: parseFloat(dailyGoal.fat || 0),
      });
      currentDay = addDays(currentDay, 1);
    }
    return trendData;
  } catch (error) {
    log(
      'error',
      `Error fetching nutrition trends with goals for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
type SetLoad = (
  entry: Pick<
    WorkoutEntry,
    'entry_date' | 'exercise_modality' | 'exercise_category'
  >,
  set: { weight?: string | number | null }
) => number;

/**
 * The load a set moved (`effectiveLoadKg`): its weight, or for a bodyweight
 * exercise the lifter's body weight that day plus it. Body weight is looked
 * up once per day from `readings`.
 */
function makeSetLoad(
  readings: readonly { date: string; weightKg: number }[]
): SetLoad {
  const byDay = new Map<string, number | null>();
  return (entry, set) => {
    const day = String(entry.entry_date).slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, bodyWeightOnDay(readings, day));
    return effectiveLoadKg(
      parseFloat(String(set.weight)) || 0,
      resolveExerciseModality(entry.exercise_modality, entry.exercise_category),
      byDay.get(day)
    );
  };
}
// Helper function to categorize rep ranges
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getRepRangeCategory(reps: any) {
  if (reps >= 1 && reps <= 5) return '1-5 Reps';
  if (reps >= 6 && reps <= 8) return '6-8 Reps';
  if (reps >= 9 && reps <= 12) return '9-12 Reps';
  if (reps > 12) return '12+ Reps';
  return 'N/A';
}
// Helper function to calculate workout consistency
function calculateWorkoutConsistency(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseEntries: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any,
  timezone = 'UTC'
) {
  if (!exerciseEntries || exerciseEntries.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      weeklyFrequency: 0,
      monthlyFrequency: 0,
    };
  }
  const workoutDates = [
    ...new Set(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      exerciseEntries.map((e: any) => {
        const d = String(e.entry_date);
        return d.length === 10 ? d : d.slice(0, 10);
      })
    ),
  ].sort();
  let currentStreak = 0;
  let longestStreak = 0;
  if (workoutDates.length > 0) {
    // Calculate streaks using string-based day comparison
    let streak = 1;
    for (let i = 1; i < workoutDates.length; i++) {
      const prev = workoutDates[i - 1];
      // @ts-expect-error
      const next = addDays(prev, 1);
      if (workoutDates[i] === next) {
        streak++;
      } else {
        longestStreak = Math.max(longestStreak, streak);
        streak = 1;
      }
    }
    longestStreak = Math.max(longestStreak, streak);
    // Check if the most recent workout was yesterday or today to determine current streak
    const lastWorkout = workoutDates[workoutDates.length - 1];
    const today = todayInZone(timezone);
    const yesterday = addDays(today, -1);
    if (lastWorkout === today || lastWorkout === yesterday) {
      currentStreak = streak;
    } else {
      currentStreak = 0;
    }
  }
  // Calculate frequencies
  const start = new Date(startDate);
  const end = new Date(endDate);
  // @ts-expect-error TS(2362): The left-hand side of an arithmetic operation must... Remove this comment to see the full error message
  const diffTime = Math.abs(end - start);
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
  const totalWorkouts = workoutDates.length;
  const weeklyFrequency = (totalWorkouts / diffDays) * 7;
  const monthlyFrequency = (totalWorkouts / diffDays) * 30;
  return {
    currentStreak,
    longestStreak,
    weeklyFrequency: isNaN(weeklyFrequency) ? 0 : weeklyFrequency,
    monthlyFrequency: isNaN(monthlyFrequency) ? 0 : monthlyFrequency,
  };
}
// Helper function to calculate PR progression
function calculatePrProgression(
  exerciseEntries: WorkoutEntry[],
  setLoad: SetLoad
) {
  const progression: Record<string, PrRecord[]> = {};
  // Sort entries by date ascending to process in chronological order
  const sortedEntries = [...exerciseEntries].sort(
    (a, b) =>
      new Date(a.entry_date).getTime() - new Date(b.entry_date).getTime()
  );
  sortedEntries.forEach((entry) => {
    // Only standard strength sessions feed PR records; exclude interval / WOD formats (Tabata, EMOM, AMRAP, For Time).
    const format = entry.workout_format ?? 'standard';
    if (format !== 'standard') return;

    if (entry.sets && entry.sets.length > 0) {
      entry.sets.forEach((set) => {
        const weight = setLoad(entry, set);
        const reps = parseInt(String(set.reps)) || 0;
        const oneRM = epleyOneRepMaxKg(weight, reps);
        if (!progression[entry.exercise_name]) {
          progression[entry.exercise_name] = [];
        }
        const exerciseProgression = progression[entry.exercise_name];
        const lastPr =
          exerciseProgression.length > 0
            ? exerciseProgression[exerciseProgression.length - 1]
            : null;
        if (
          !lastPr ||
          oneRM > (lastPr.oneRM ?? 0) ||
          weight > lastPr.maxWeight ||
          reps > lastPr.maxReps
        ) {
          progression[entry.exercise_name].push({
            date: entry.entry_date,
            // A long set has no estimate (0); it can still be a weight or rep
            // record, and keeps the 1RM reached so far. With none yet, null
            // leaves a gap in the chart instead of a 0 kg estimate.
            oneRM: oneRM || (lastPr?.oneRM ?? null),
            maxWeight: weight,
            maxReps: reps,
          });
        }
      });
    }
  });
  return progression;
}
// Helper function to analyze set performance (first vs. middle vs. last sets)
function calculateSetPerformance(exerciseEntries: WorkoutEntry[]) {
  const setPerformance: Record<string, ExercisePerformance> = {};
  exerciseEntries.forEach((entry) => {
    if (entry.sets && entry.sets.length >= 3) {
      const exerciseName = entry.exercise_name;
      if (!setPerformance[exerciseName]) {
        setPerformance[exerciseName] = {
          firstSet: { reps: [], weight: [] },
          middleSet: { reps: [], weight: [] },
          lastSet: { reps: [], weight: [] },
        };
      }
      const firstSet = entry.sets[0];
      const lastSet = entry.sets[entry.sets.length - 1];
      const middleIndex = Math.floor(entry.sets.length / 2);
      const middleSet = entry.sets[middleIndex];
      setPerformance[exerciseName].firstSet.reps.push(Number(firstSet.reps));
      setPerformance[exerciseName].firstSet.weight.push(
        Number(firstSet.weight)
      );
      setPerformance[exerciseName].middleSet.reps.push(Number(middleSet.reps));
      setPerformance[exerciseName].middleSet.weight.push(
        Number(middleSet.weight)
      );
      setPerformance[exerciseName].lastSet.reps.push(Number(lastSet.reps));
      setPerformance[exerciseName].lastSet.weight.push(Number(lastSet.weight));
    }
  });
  // Averaging the results for a cleaner data structure
  for (const exercise in setPerformance) {
    const data = setPerformance[exercise];
    data.firstSet.avgReps =
      data.firstSet.reps.reduce((a, b) => a + b, 0) / data.firstSet.reps.length;
    data.firstSet.avgWeight =
      data.firstSet.weight.reduce((a, b) => a + b, 0) /
      data.firstSet.weight.length;
    data.middleSet.avgReps =
      data.middleSet.reps.reduce((a, b) => a + b, 0) /
      data.middleSet.reps.length;
    data.middleSet.avgWeight =
      data.middleSet.weight.reduce((a, b) => a + b, 0) /
      data.middleSet.weight.length;
    data.lastSet.avgReps =
      data.lastSet.reps.reduce((a, b) => a + b, 0) / data.lastSet.reps.length;
    data.lastSet.avgWeight =
      data.lastSet.weight.reduce((a, b) => a + b, 0) /
      data.lastSet.weight.length;
  }
  return setPerformance;
}
async function getExerciseDashboardData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  targetUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  equipment: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  muscle: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exercise: any
) {
  try {
    const allExerciseEntries = await reportRepository.getExerciseEntries(
      targetUserId,
      startDate,
      endDate,
      equipment,
      muscle,
      exercise
    );
    // Synced device calorie summaries (e.g. Apple Health "Active Calories") are
    // logged as exercise entries but aren't true workouts — exclude them so
    // every counter on the Exercise Reports dashboard matches user expectations.
    const exerciseEntries = allExerciseEntries.filter(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (entry: any) => entry.exercise_name !== 'Active Calories'
    );
    // Volume, 1RM and PRs are measured on the load each set moved, which for
    // a bodyweight exercise includes the lifter's body weight that day.
    const setLoad = makeSetLoad(
      await reportRepository.getBodyWeightReadings(
        targetUserId,
        startDate,
        endDate
      )
    );
    let totalVolume = 0;
    let totalReps = 0;
    const totalWorkouts = new Set(); // To count unique workout days
    const prData: Record<
      string,
      { oneRM: number; date: string | Date; weight: number; reps: number }
    > = {};
    const bestSetRepRange: Record<
      string,
      Record<string, { weight: number; reps: number; date: string | Date }>
    > = {};
    const muscleGroupVolume: Record<string, number> = {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    exerciseEntries.forEach((entry: any) => {
      totalWorkouts.add(entry.entry_date); // Add unique dates
      // Interval / WOD formats (Tabata, EMOM, AMRAP, For Time) are high-fatigue conditioning
      // sessions and must not feed 1RM PR calculations or best-set-per-rep-range records.
      // They still count toward totalVolume, totalReps, and muscleGroupVolume.
      const format = entry.workout_format ?? 'standard';
      const isStrengthFormat = format === 'standard';

      if (entry.sets && entry.sets.length > 0) {
        const primaryMuscles = primaryMusclesOf(entry);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        entry.sets.forEach((set: any) => {
          const weight = setLoad(entry, set);
          const reps = parseInt(set.reps) || 0;
          // The exercise's load convention counts per-hand weights and
          // per-side reps in volume; 1RM and PRs below keep the logged weight.
          const volumeFactor = volumeMultiplier(
            entry.exercise_load_convention,
            set.side
          );
          // Calculate total volume and reps
          totalVolume += weight * reps * volumeFactor;
          totalReps += reps;

          if (isStrengthFormat) {
            // Calculate 1RM and track PRs
            const oneRM = epleyOneRepMaxKg(weight, reps);
            if (
              !prData[entry.exercise_name] ||
              oneRM > prData[entry.exercise_name].oneRM ||
              // Long sets have no estimate (0), so the heavier set stands in.
              (oneRM === 0 &&
                prData[entry.exercise_name].oneRM === 0 &&
                weight > prData[entry.exercise_name].weight)
            ) {
              prData[entry.exercise_name] = {
                oneRM,
                date: entry.entry_date,
                weight,
                reps,
              };
            }
            // Best set per rep range
            const repRange = getRepRangeCategory(reps);
            if (repRange !== 'N/A') {
              if (!bestSetRepRange[entry.exercise_name]) {
                bestSetRepRange[entry.exercise_name] = {};
              }
              if (
                !bestSetRepRange[entry.exercise_name][repRange] ||
                weight > bestSetRepRange[entry.exercise_name][repRange].weight
              ) {
                bestSetRepRange[entry.exercise_name][repRange] = {
                  weight,
                  reps,
                  date: entry.entry_date,
                };
              }
            }
          }
          for (const muscle of primaryMuscles) {
            muscleGroupVolume[muscle] =
              (muscleGroupVolume[muscle] || 0) + weight * reps * volumeFactor;
          }
        });
      }
    });
    const timezone = await loadUserTimezone(targetUserId);
    const consistencyData = calculateWorkoutConsistency(
      exerciseEntries,
      startDate,
      endDate,
      timezone
    );
    const recoveryData = calculateMuscleGroupRecovery(exerciseEntries);
    const muscleGroupSets = calculateMuscleGroupSets(exerciseEntries);
    const prProgressionData = calculatePrProgression(exerciseEntries, setLoad);
    const exerciseVarietyData = calculateExerciseVariety(exerciseEntries);
    const setPerformanceData = calculateSetPerformance(exerciseEntries);
    return {
      keyStats: {
        totalWorkouts: totalWorkouts.size,
        totalVolume: totalVolume,
        totalReps: totalReps,
      },
      prData,
      bestSetRepRange,
      muscleGroupVolume,
      muscleGroupSets,
      consistencyData, // Add consistency data to the response
      recoveryData, // Add recovery data to the response
      prProgressionData, // Add PR progression data to the response
      exerciseVarietyData, // Add exercise variety data
      setPerformanceData, // Add set performance data
      exerciseEntries, // Return raw entries for tabular display
    };
  } catch (error) {
    log(
      'error',
      `Error fetching exercise dashboard data for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
/**
 * Training days, weekly streak and this-vs-last-week sets per muscle, for the
 * consistency view. Looks back a fixed `TRAINING_CONSISTENCY_WEEKS` weeks from
 * today in the user's timezone, independent of the dashboard's chosen range.
 */
async function getTrainingConsistency(
  authenticatedUserId: string,
  targetUserId: string,
  modality: TrainingConsistencyModality = 'all'
): Promise<TrainingConsistency> {
  try {
    const timezone = await loadUserTimezone(targetUserId);
    const today = todayInZone(timezone);
    const firstDayOfWeek = await loadFirstDayOfWeek(targetUserId);
    const startDate = addDays(
      weekStartOf(today, firstDayOfWeek),
      -7 * (TRAINING_CONSISTENCY_WEEKS - 1)
    );
    const entries = await reportRepository.getExerciseEntries(
      targetUserId,
      startDate,
      today
    );
    // Synced calorie summaries are logged as exercise entries but are not
    // workouts, the same exclusion the exercise dashboard makes.
    // Anyone but the owner sees the dates as typed, not the extension of an
    // unanswered sick break, which would show the reason.
    const pauses =
      authenticatedUserId === targetUserId
        ? await getTimeOffDays(targetUserId, today)
        : await getRecordedTimeOffDays(targetUserId, today);
    return buildTrainingConsistency(
      filterEntriesByModality(
        entries.filter(
          (entry: { exercise_name?: string }) =>
            entry.exercise_name !== 'Active Calories'
        ),
        modality
      ),
      today,
      TRAINING_CONSISTENCY_WEEKS,
      firstDayOfWeek,
      pauses
    );
  } catch (error) {
    log(
      'error',
      `Error building training consistency for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
export { getReportsData };
export { getMiniNutritionTrends };
export { getNutritionTrendsWithGoals };
export { getExerciseDashboardData };
/**
 * Acute against chronic training load over the last four weeks, from every
 * logged workout (cardio and strength) plus walking outside workouts (the
 * steps samples, as Strain counts them). Intensity is judged against the
 * person's heart rate zones (their own settings, else their date of birth).
 */
async function getTrainingLoad(
  authenticatedUserId: string,
  targetUserId: string
): Promise<TrainingLoad> {
  try {
    const timezone = await loadUserTimezone(targetUserId);
    const today = todayInZone(timezone);
    const start = addDays(today, -(LOAD_WEEKS * 7 - 1));
    const [sessions, zones, walking] = await Promise.all([
      reportRepository.getTrainingLoadSessions(targetUserId, start, today),
      heartRateZoneService.resolveZonesForUser(targetUserId),
      getDailyWalkingLoads(targetUserId, start, today, timezone),
    ]);
    return computeTrainingLoad(sessions, today, zones.floors, walking);
  } catch (error) {
    log(
      'error',
      `Error building training load for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

/**
 * How far back the readiness baseline (resting heart rate, HRV, respiration,
 * skin temperature) reaches: about two months, the window HRV-guided training
 * builds its usual range over.
 */
const READINESS_BASELINE_DAYS = 60;
/** The running estimates keep their recent resting heart rate (two weeks). */
const RUNNING_RESTING_HR_BASELINE_DAYS = 14;

/**
 * The fitness / fatigue / form curve over the 90 days up to `day`: logged
 * workouts plus walking outside them, as the training load. Intensity uses the
 * person's resolved heart rate zones, the same as the training load. It reads
 * 174 days of workouts and step samples, so ask for it only when it is needed.
 */
async function loadFitnessFatigue(
  userId: string,
  day: string
): Promise<FitnessFatigue> {
  const curveStart = addDays(day, -(CURVE_DAYS + WARMUP_DAYS - 1));
  const timezone = await loadUserTimezone(userId);
  const [sessions, zones, walking] = await Promise.all([
    reportRepository.getTrainingLoadSessions(userId, curveStart, day),
    heartRateZoneService.resolveZonesForUser(userId),
    getDailyWalkingLoads(userId, curveStart, day, timezone),
  ]);
  return computeFitnessFatigue(
    sessions,
    day,
    zones.floors,
    CURVE_DAYS,
    walking
  );
}

/**
 * What the readiness score for the morning of `day` is worked out from: the
 * last seven nights of HRV and resting heart rate against the person's usual
 * from the 60 nights before them, recent sleep against their need, and last
 * night's respiration and skin temperature as warnings. `sleepNeedHours`
 * stands in for the stored daily sleep need, for a caller that has just worked
 * it out.
 */
async function loadReadinessInput(
  userId: string,
  day: string,
  sleepNeedHours?: number | null
): Promise<Omit<ReadinessInput, 'fitnessFatigue'>> {
  const recentStart = addDays(day, -(RECENT_NIGHTS - 1));
  const [vitals, storedNeed] = await Promise.all([
    reportRepository.getReadinessVitals(
      userId,
      day,
      recentStart,
      addDays(recentStart, -READINESS_BASELINE_DAYS)
    ),
    sleepNeedHours === undefined
      ? sleepScienceRepository.getDailyNeed(userId, day)
      : null,
  ]);
  return {
    ...vitals,
    sleepNeedHours:
      sleepNeedHours !== undefined
        ? sleepNeedHours
        : storedNeed?.total_need
          ? Number(storedNeed.total_need)
          : null,
  };
}

/** The curve and that morning's readiness score. Form is context only. */
async function buildFitnessFatigue(
  userId: string,
  day: string
): Promise<{ fitnessFatigue: FitnessFatigue; readiness: Readiness }> {
  const [fitnessFatigue, input] = await Promise.all([
    loadFitnessFatigue(userId, day),
    loadReadinessInput(userId, day),
  ]);
  return {
    fitnessFatigue,
    readiness: computeReadiness({ fitnessFatigue, ...input }),
  };
}

/**
 * Stands in for a curve that was not read. Training never changes the score:
 * `computeReadiness` reads the curve only for `overreachingPattern`, which
 * needs a tired status, so this one says whether the real curve matters.
 */
const ASSUMED_TIRED: FitnessFatigue = {
  points: [],
  today: null,
  status: 'tired',
};

/**
 * The readiness for the morning of `day`, the same as `buildFitnessFatigue`
 * gives, without reading the curve unless the overreaching note depends on it.
 */
async function buildReadiness(userId: string, day: string): Promise<Readiness> {
  const input = await loadReadinessInput(userId, day);
  const readiness = computeReadiness({
    fitnessFatigue: ASSUMED_TIRED,
    ...input,
  });
  if (!readiness.overreachingPattern) return readiness;
  return computeReadiness({
    fitnessFatigue: await loadFitnessFatigue(userId, day),
    ...input,
  });
}

/** Recovery's headline for the morning of `day`: never reads the curve. */
async function getReadinessHeadline(
  userId: string,
  day: string,
  sleepNeedHours?: number | null
): Promise<Pick<Readiness, 'score' | 'learning'>> {
  const { score, learning } = computeReadiness({
    fitnessFatigue: ASSUMED_TIRED,
    ...(await loadReadinessInput(userId, day, sleepNeedHours)),
  });
  return { score, learning };
}

/** Today's fitness / fatigue / form curve and readiness score. */
async function getFitnessFatigue(
  authenticatedUserId: string,
  targetUserId: string
): Promise<{ fitnessFatigue: FitnessFatigue; readiness: Readiness }> {
  try {
    const timezone = await loadUserTimezone(targetUserId);
    return await buildFitnessFatigue(targetUserId, todayInZone(timezone));
  } catch (error) {
    log(
      'error',
      `Error building fitness and fatigue for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

/**
 * The readiness score (0 to 100) for the morning of `day`, for the daily sleep
 * need's recovery figure; null when there is nothing to base it on.
 */
async function getRecoveryScore(
  userId: string,
  day: string,
  sleepNeedHours: number
): Promise<number | null> {
  return (await getReadinessHeadline(userId, day, sleepNeedHours)).score;
}

/**
 * VO2 max and average running power estimated from recent runs: the runs are
 * the cardio entries sport detection calls running, the resting heart rate is
 * the person's recent average from sleep (else the one in their heart rate zone
 * settings, else 60), the maximum is their resolved heart rate zone maximum and
 * the weight is the latest check-in on or before today. Both figures are estimates from a model, not measurements.
 */
async function getRunningEstimates(
  authenticatedUserId: string,
  targetUserId: string
): Promise<RunningEstimates> {
  try {
    const timezone = await loadUserTimezone(targetUserId);
    const today = todayInZone(timezone);
    const yesterday = addDays(today, -1);
    const [candidates, zones, vitals, weights] = await Promise.all([
      reportRepository.getRunCandidates(
        targetUserId,
        addDays(today, -(VO2_WINDOW_DAYS - 1)),
        today
      ),
      heartRateZoneService.resolveZonesForUser(targetUserId),
      reportRepository.getReadinessVitals(
        targetUserId,
        today,
        yesterday,
        addDays(yesterday, -RUNNING_RESTING_HR_BASELINE_DAYS)
      ),
      reportRepository.getBodyWeightReadings(
        targetUserId,
        addDays(today, -365),
        today
      ),
    ]);
    const runs = candidates.filter(
      (candidate) =>
        classifyActivitySport({
          exerciseName: candidate.exerciseName,
          category: candidate.category,
          notes: candidate.notes,
          providerName: candidate.providerName,
          detailData: candidate.detailData,
          exerciseSourceId: candidate.exerciseSourceId,
        }).sport === 'running'
    );
    return computeRunningEstimates(runs, today, {
      // A reading with no baseline nights (a new watch) has no usual yet.
      restingHeartRate:
        vitals.restingHeartRate && vitals.restingHeartRate.nights > 0
          ? vitals.restingHeartRate.baseline
          : zones.restingHr,
      maxHeartRate: zones.maxHr,
      // bodyWeightOnDay falls back to a later reading; power only wants one on or before today.
      bodyWeightKg: bodyWeightOnDay(
        weights.filter((reading) => reading.date <= today),
        today
      ),
    });
  } catch (error) {
    log(
      'error',
      `Error building running estimates for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

/** The fields of a diary row the planned-row filter reads. */
type PlannedCheckEntry = {
  exercise_name?: string;
  exercise_source?: string | null;
  edited?: boolean;
  sets?: PlannedEntryRowInput['sets'];
  session?: PlannedEntryRowInput['session'];
};

/**
 * Weekly hard sets per muscle for this and last week, and whether a lighter
 * week is worth taking. Reads a fixed window of recent weeks in the user's
 * timezone and week start; it changes nothing.
 */
async function getStrengthVolume(
  authenticatedUserId: string,
  targetUserId: string
): Promise<StrengthVolume> {
  try {
    const timezone = await loadUserTimezone(targetUserId);
    const today = todayInZone(timezone);
    const firstDayOfWeek = await loadFirstDayOfWeek(targetUserId);
    const startDate = addDays(
      weekStartOf(today, firstDayOfWeek),
      -7 * (DELOAD_HISTORY_WEEKS - 1)
    );
    const [allEntries, bodyWeights, recovery] = await Promise.all([
      reportRepository.getExerciseEntries(targetUserId, startDate, today),
      reportRepository.getBodyWeightReadings(targetUserId, startDate, today),
      reportRepository.getRecoveryReadings(
        targetUserId,
        addDays(today, -35),
        today
      ),
    ]);
    // Synced calorie summaries are logged as exercise entries but are not
    // workouts, and a plan-prefilled workout nobody has started is planned,
    // not done (the shared rule challenges and trend charts count by).
    const entries = allEntries.filter(
      (entry: PlannedCheckEntry) =>
        entry.exercise_name !== 'Active Calories' &&
        !isPlannedEntryRow({
          source: entry.exercise_source ?? null,
          edited: entry.edited ?? false,
          sets: entry.sets ?? null,
          session: entry.session ?? null,
        })
    );
    const volume = buildMuscleVolume(entries, today, firstDayOfWeek);
    // Time off and the way back already ease the training, and sessions done
    // light on purpose are not a sign of tiredness.
    // Only the owner's own view reflects time off, so the result cannot tell
    // another viewer what kind of break it is.
    const timeOff =
      authenticatedUserId === targetUserId
        ? await getTimeOffStateOrNone(targetUserId)
        : { quiet: false, lightDays: [] };
    const deloadEntries = timeOff.quiet
      ? []
      : entries.filter(
          (entry: { entry_date: string }) =>
            !timeOff.lightDays.some(
              (light) =>
                entry.entry_date >= light.start && entry.entry_date <= light.end
            )
        );
    return {
      today,
      firstDayOfWeek,
      thisWeekStart: volume.thisWeekStart,
      lastWeekStart: volume.lastWeekStart,
      range: { min: WEEKLY_HARD_SETS_MIN, max: WEEKLY_HARD_SETS_MAX },
      muscles: volume.rows,
      deload: suggestDeload({
        entries: deloadEntries.map(
          (
            entry: PlannedCheckEntry & {
              bodyweight_percentage?: number | null;
              exercise_bodyweight_percentage?: number | null;
            }
          ) => ({
            ...entry,
            bodyweight_percentage:
              entry.bodyweight_percentage ??
              entry.exercise_bodyweight_percentage ??
              null,
          })
        ),
        today,
        firstDayOfWeek,
        bodyWeights,
        recovery,
      }),
    };
  } catch (error) {
    log(
      'error',
      `Error building strength volume for user ${targetUserId} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

export { getStrengthVolume };
export { getTrainingConsistency };
export { getTrainingLoad };
export { getFitnessFatigue };
export { buildFitnessFatigue };
export { buildReadiness };
export { getReadinessHeadline };
export { getRecoveryScore };
export { getRunningEstimates };
export default {
  buildFitnessFatigue,
  buildReadiness,
  getReadinessHeadline,
  getReportsData,
  getMiniNutritionTrends,
  getNutritionTrendsWithGoals,
  getExerciseDashboardData,
  getTrainingConsistency,
  getStrengthVolume,
  getTrainingLoad,
  getFitnessFatigue,
  getRecoveryScore,
  getRunningEstimates,
};
