import type { PoolClient } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { addDays } from '@workspace/shared';
import { openFoodFactsImage } from './providerImages.js';
import {
  atTime,
  clamp,
  dayOfWeek,
  formatMinutes,
  hashString,
  insertRows,
  intBetween,
  roundTo,
  type SeedSqlValue,
} from './seedUtils.js';

export interface FoodDefinition {
  key: string;
  name: string;
  servingSize: number;
  servingUnit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  dietaryFiber: number;
  sugars: number;
  caffeineMg: number;
  alcoholGrams: number;
  /** Open Food Facts front photo for the closest matching provider product. */
  providerImageUrl: string;
}

export const DEMO_FOODS: readonly FoodDefinition[] = [
  {
    key: 'oatmeal',
    name: 'Oatmeal with Blueberries & Almond Butter',
    servingSize: 80,
    servingUnit: 'g',
    calories: 420,
    protein: 14,
    carbs: 58,
    fat: 16,
    dietaryFiber: 7,
    sugars: 12,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('085/587/300/8420/front_en.3.400.jpg'),
  },
  {
    key: 'chicken',
    name: 'Grilled Chicken Breast with Jasmine Rice & Broccoli',
    servingSize: 350,
    servingUnit: 'g',
    calories: 650,
    protein: 52,
    carbs: 68,
    fat: 14,
    dietaryFiber: 5,
    sugars: 2,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('00684699/front_en.23.400.jpg'),
  },
  {
    key: 'espressoApple',
    name: 'Double Espresso & Fresh Apple',
    servingSize: 180,
    servingUnit: 'g',
    calories: 100,
    protein: 1,
    carbs: 25,
    fat: 0.2,
    dietaryFiber: 4,
    sugars: 19,
    caffeineMg: 126,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage(
      '085/456/000/5001/front_en.17.400.jpg'
    ),
  },
  {
    key: 'avocadoToast',
    name: 'Avocado Toast with 2 Poached Eggs',
    servingSize: 220,
    servingUnit: 'g',
    calories: 510,
    protein: 22,
    carbs: 45,
    fat: 28,
    dietaryFiber: 8,
    sugars: 3,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage(
      '004/082/234/4883/front_en.40.400.jpg'
    ),
  },
  {
    key: 'salmon',
    name: 'Fresh Salmon Poke Bowl',
    servingSize: 400,
    servingUnit: 'g',
    calories: 720,
    protein: 44,
    carbs: 75,
    fat: 26,
    dietaryFiber: 6,
    sugars: 8,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('805/804/588/1544/front_it.3.400.jpg'),
  },
  {
    key: 'steak',
    name: 'Lean Flank Steak with Roasted Sweet Potatoes',
    servingSize: 380,
    servingUnit: 'g',
    calories: 680,
    protein: 48,
    carbs: 55,
    fat: 22,
    dietaryFiber: 6,
    sugars: 6,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('085/006/216/9302/front_en.4.400.jpg'),
  },
  {
    key: 'yogurt',
    name: 'Greek Yogurt with Raw Honey',
    servingSize: 170,
    servingUnit: 'g',
    calories: 220,
    protein: 18,
    carbs: 24,
    fat: 4,
    dietaryFiber: 0,
    sugars: 20,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage(
      '001/138/423/2017/front_en.16.400.jpg'
    ),
  },
  {
    key: 'paleAle',
    name: 'Pale Ale (330 ml)',
    servingSize: 330,
    servingUnit: 'ml',
    calories: 145,
    protein: 1.5,
    carbs: 11,
    fat: 0,
    dietaryFiber: 0,
    sugars: 0,
    caffeineMg: 0,
    alcoholGrams: 13,
    providerImageUrl: openFoodFactsImage('506/077/195/2736/front_en.3.400.jpg'),
  },
  {
    key: 'wine',
    name: 'Red Wine (150 ml)',
    servingSize: 150,
    servingUnit: 'ml',
    calories: 125,
    protein: 0.1,
    carbs: 4,
    fat: 0,
    dietaryFiber: 0,
    sugars: 0.5,
    caffeineMg: 0,
    alcoholGrams: 15,
    providerImageUrl: openFoodFactsImage(
      '931/122/000/4343/front_en.11.400.jpg'
    ),
  },
  {
    key: 'rice',
    name: 'Steamed White Rice',
    servingSize: 150,
    servingUnit: 'g',
    calories: 195,
    protein: 4,
    carbs: 42,
    fat: 0.4,
    dietaryFiber: 0.6,
    sugars: 0.1,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('501/073/700/7161/front_en.3.400.jpg'),
  },
  {
    key: 'salad',
    name: 'Mixed Garden Salad',
    servingSize: 120,
    servingUnit: 'g',
    calories: 90,
    protein: 2,
    carbs: 8,
    fat: 6,
    dietaryFiber: 3,
    sugars: 4,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('007/143/001/1355/front_en.6.400.jpg'),
  },
  {
    key: 'eggsToast',
    name: 'Scrambled Eggs on Sourdough Toast',
    servingSize: 200,
    servingUnit: 'g',
    calories: 380,
    protein: 24,
    carbs: 30,
    fat: 18,
    dietaryFiber: 2,
    sugars: 2,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('335/638/729/6985/front_fr.7.400.jpg'),
  },
  {
    key: 'veggiePasta',
    name: 'Mushroom & Spinach Pasta',
    servingSize: 350,
    servingUnit: 'g',
    calories: 520,
    protein: 16,
    carbs: 82,
    fat: 13,
    dietaryFiber: 7,
    sugars: 6,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('859/571/771/3326/front_en.4.400.jpg'),
  },
  {
    key: 'hummusSnack',
    name: 'Carrot Sticks & Hummus',
    servingSize: 130,
    servingUnit: 'g',
    calories: 150,
    protein: 5,
    carbs: 16,
    fat: 7,
    dietaryFiber: 4,
    sugars: 4,
    caffeineMg: 0,
    alcoholGrams: 0,
    providerImageUrl: openFoodFactsImage('071/752/430/4445/front_en.3.400.jpg'),
  },
];

export type MealTypeKey = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type WaterContainerKey = 'bottle' | 'glass';

interface MenuItem {
  foodKey: string;
  mealType: MealTypeKey;
  baseMinutes: number;
}

interface NutritionDayTheme {
  items: readonly MenuItem[];
  extras: readonly MenuItem[];
  targetCalories: number;
}

const ALCOHOL_FOOD_KEYS: ReadonlySet<string> = new Set(['paleAle', 'wine']);

function isAlcohol(foodKey: string): boolean {
  return ALCOHOL_FOOD_KEYS.has(foodKey);
}

// One menu rhythm per weekday: lighter/valley days alternate with heartier
// peaks, and each day leans on a different mix of protein, carbs and fats.
const DAY_THEMES: readonly NutritionDayTheme[] = [
  // Sunday: lighter day with low fiber, carbs and sugar, and no caffeine.
  {
    items: [
      { foodKey: 'eggsToast', mealType: 'breakfast', baseMinutes: 8 * 60 + 20 },
      { foodKey: 'chicken', mealType: 'lunch', baseMinutes: 12 * 60 + 45 },
      { foodKey: 'yogurt', mealType: 'snack', baseMinutes: 16 * 60 },
      { foodKey: 'steak', mealType: 'dinner', baseMinutes: 19 * 60 + 30 },
    ],
    extras: [],
    targetCalories: 1780,
  },
  // Monday: high protein with coffee and a yogurt snack.
  {
    items: [
      {
        foodKey: 'avocadoToast',
        mealType: 'breakfast',
        baseMinutes: 8 * 60 + 30,
      },
      { foodKey: 'chicken', mealType: 'lunch', baseMinutes: 12 * 60 + 45 },
      {
        foodKey: 'espressoApple',
        mealType: 'snack',
        baseMinutes: 15 * 60 + 30,
      },
      { foodKey: 'steak', mealType: 'dinner', baseMinutes: 19 * 60 + 30 },
    ],
    extras: [
      { foodKey: 'yogurt', mealType: 'snack', baseMinutes: 10 * 60 + 30 },
    ],
    targetCalories: 2080,
  },
  // Tuesday: high carb and sugar, with coffee and a rice side.
  {
    items: [
      { foodKey: 'oatmeal', mealType: 'breakfast', baseMinutes: 8 * 60 + 15 },
      { foodKey: 'salmon', mealType: 'lunch', baseMinutes: 13 * 60 },
      {
        foodKey: 'espressoApple',
        mealType: 'snack',
        baseMinutes: 15 * 60 + 30,
      },
      { foodKey: 'chicken', mealType: 'dinner', baseMinutes: 19 * 60 + 45 },
    ],
    extras: [
      { foodKey: 'yogurt', mealType: 'snack', baseMinutes: 10 * 60 + 30 },
      { foodKey: 'rice', mealType: 'lunch', baseMinutes: 12 * 60 + 55 },
    ],
    targetCalories: 2200,
  },
  // Wednesday: protein peak with yogurt and no coffee.
  {
    items: [
      {
        foodKey: 'avocadoToast',
        mealType: 'breakfast',
        baseMinutes: 8 * 60 + 30,
      },
      { foodKey: 'chicken', mealType: 'lunch', baseMinutes: 12 * 60 + 45 },
      { foodKey: 'yogurt', mealType: 'snack', baseMinutes: 16 * 60 },
      { foodKey: 'steak', mealType: 'dinner', baseMinutes: 19 * 60 + 30 },
    ],
    extras: [],
    targetCalories: 2300,
  },
  // Thursday: deep calorie, protein and sugar valley with pasta and a light
  // salad lunch.
  {
    items: [
      { foodKey: 'eggsToast', mealType: 'breakfast', baseMinutes: 8 * 60 + 20 },
      { foodKey: 'salad', mealType: 'lunch', baseMinutes: 12 * 60 + 30 },
      {
        foodKey: 'hummusSnack',
        mealType: 'snack',
        baseMinutes: 15 * 60 + 30,
      },
      {
        foodKey: 'veggiePasta',
        mealType: 'dinner',
        baseMinutes: 19 * 60 + 15,
      },
    ],
    extras: [{ foodKey: 'rice', mealType: 'lunch', baseMinutes: 12 * 60 + 55 }],
    targetCalories: 1600,
  },
  // Friday: fat and fiber peak with a glass of wine and low sugar.
  {
    items: [
      {
        foodKey: 'avocadoToast',
        mealType: 'breakfast',
        baseMinutes: 8 * 60 + 30,
      },
      { foodKey: 'salmon', mealType: 'lunch', baseMinutes: 13 * 60 },
      {
        foodKey: 'hummusSnack',
        mealType: 'snack',
        baseMinutes: 15 * 60 + 30,
      },
      { foodKey: 'steak', mealType: 'dinner', baseMinutes: 19 * 60 + 30 },
    ],
    extras: [
      { foodKey: 'salad', mealType: 'lunch', baseMinutes: 12 * 60 + 55 },
      { foodKey: 'wine', mealType: 'dinner', baseMinutes: 20 * 60 + 15 },
    ],
    targetCalories: 2320,
  },
  // Saturday: sugar and coffee peak with a glass of wine.
  {
    items: [
      { foodKey: 'oatmeal', mealType: 'breakfast', baseMinutes: 8 * 60 + 15 },
      { foodKey: 'salmon', mealType: 'lunch', baseMinutes: 13 * 60 },
      {
        foodKey: 'espressoApple',
        mealType: 'snack',
        baseMinutes: 15 * 60 + 30,
      },
      { foodKey: 'chicken', mealType: 'dinner', baseMinutes: 19 * 60 + 45 },
    ],
    extras: [
      { foodKey: 'yogurt', mealType: 'snack', baseMinutes: 10 * 60 + 30 },
      { foodKey: 'wine', mealType: 'dinner', baseMinutes: 20 * 60 + 15 },
    ],
    targetCalories: 2350,
  },
];

/** FNV-1a values cluster for similar date strings, so mix the bits first. */
function stableFraction(seed: string): number {
  let x = hashString(seed) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 0x100000000;
}

/** Slow drift keeps weeks distinct while the weekday themes make the waves. */
function dailyEnergyTarget(day: string, themeTarget: number): number {
  const ordinal = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
  const slowWave = 55 * Math.sin((2 * Math.PI * ordinal) / 23 + 0.5);
  const quickWave = 30 * Math.sin((2 * Math.PI * ordinal) / 6.1 + 1.4);
  const jitter = (stableFraction(`${day}:energy`) - 0.5) * 50;
  return clamp(themeTarget + slowWave + quickWave + jitter, 1540, 2385);
}

export interface PlannedFoodEntry {
  foodKey: string;
  mealType: MealTypeKey;
  entryTime: string;
  quantity: number;
}

export interface PlannedWaterEntry {
  amountMl: number;
  time: string;
  container: WaterContainerKey;
}

export interface PlannedNutritionDay {
  day: string;
  foods: PlannedFoodEntry[];
  water: PlannedWaterEntry[];
  calories: number;
  waterMl: number;
}

function foodFor(key: string): FoodDefinition {
  const food = DEMO_FOODS.find((f) => f.key === key);
  if (!food) throw new Error(`Unknown demo food: ${key}`);
  return food;
}

/**
 * The beer is logged 45 minutes before the seed runs, so the blood alcohol
 * card shows a real "estimated now" instead of a drink still in the future.
 * A run just after midnight would land on the day before, so it is clamped
 * to the first minute of today, which is never in the future.
 */
export function computeBeerTime(
  today: string,
  nowMs: number = Date.now()
): string {
  const beerAt = new Date(nowMs - 45 * 60 * 1000);
  return beerAt.toISOString().slice(0, 10) === today
    ? beerAt.toISOString().slice(11, 16)
    : '00:00';
}

/**
 * Builds each day's menu from a weekday rhythm of lighter and heartier days,
 * with a slower energy drift and portions between 0.85x and 1.3x. This gives
 * the 14-day nutrition chart clear ups and downs instead of a flat line,
 * keeps each day between roughly 1,500 and 2,400 kcal, and generates every
 * day once (no template copy that doubles yesterday). Beer stays a single
 * serving at the end of today; wine appears on Friday and Saturday evenings.
 */
export function buildNutritionPlan(
  today: string,
  days: number,
  beerTime: string
): PlannedNutritionDay[] {
  const totalDays = Math.max(1, Math.round(days));
  const plan: PlannedNutritionDay[] = [];
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const day = addDays(today, -offset);
    const theme = DAY_THEMES[dayOfWeek(day)]!;
    let extras = [...theme.extras];
    if (offset <= 1) {
      // Keep today (which adds the pale ale) and yesterday to six/five entries
      // or fewer, and leave yesterday alcohol-free.
      extras = extras.filter((extra) => !isAlcohol(extra.foodKey)).slice(0, 1);
    }
    const menu: MenuItem[] = [...theme.items, ...extras];
    if (offset === 0) {
      menu.push({
        foodKey: 'paleAle',
        mealType: 'dinner',
        baseMinutes: 19 * 60 + 30,
      });
    }
    const fixedCalories = menu
      .filter((item) => isAlcohol(item.foodKey))
      .reduce((sum, item) => sum + foodFor(item.foodKey).calories, 0);
    const baseCalories = menu
      .filter((item) => !isAlcohol(item.foodKey))
      .reduce((sum, item) => sum + foodFor(item.foodKey).calories, 0);
    const targetCalories = dailyEnergyTarget(day, theme.targetCalories);
    const factor = roundTo(
      clamp((targetCalories - fixedCalories) / baseCalories, 0.85, 1.3),
      3
    );
    const foods: PlannedFoodEntry[] = menu.map((item) => {
      const food = foodFor(item.foodKey);
      const quantity = isAlcohol(item.foodKey)
        ? food.servingSize
        : roundTo(
            clamp(
              food.servingSize * factor,
              food.servingSize * 0.85,
              food.servingSize * 1.3
            ),
            1
          );
      return {
        foodKey: item.foodKey,
        mealType: item.mealType,
        entryTime:
          offset === 0 && item.foodKey === 'paleAle'
            ? beerTime
            : formatMinutes(
                item.baseMinutes +
                  intBetween(
                    `${day}:menu:time:${item.foodKey}:${item.mealType}`,
                    -10,
                    10
                  )
              ),
        quantity,
      };
    });
    const calories = Math.round(
      foods.reduce((sum, entry) => {
        const food = foodFor(entry.foodKey);
        return sum + (food.calories * entry.quantity) / food.servingSize;
      }, 0)
    );

    const amounts = [
      intBetween(`${day}:water:0`, 450, 600),
      intBetween(`${day}:water:1`, 450, 600),
      intBetween(`${day}:water:2`, 200, 350),
      intBetween(`${day}:water:3`, 650, 850),
    ];
    const baseTimes = [8 * 60 + 30, 11 * 60 + 45, 14 * 60 + 30, 18 * 60];
    const water: PlannedWaterEntry[] = amounts.map((amountMl, index) => ({
      amountMl,
      time: formatMinutes(
        baseTimes[index] + intBetween(`${day}:water:time:${index}`, -15, 15)
      ),
      container: index === 2 ? 'glass' : 'bottle',
    }));
    const waterMl = amounts.reduce((sum, amount) => sum + amount, 0);
    plan.push({ day, foods, water, calories, waterMl });
  }
  return plan;
}

export async function insertNutritionSeedData(
  client: PoolClient,
  userId: string,
  today: string,
  days: number,
  nowMs: number = Date.now()
): Promise<void> {
  const now = new Date();
  const beerTime = computeBeerTime(today, nowMs);
  const plan = buildNutritionPlan(today, days, beerTime);

  // Standard meal types (Breakfast, Lunch, Dinner, Snack).
  const mealTypesRes = await client.query(
    'SELECT id, name FROM meal_types WHERE user_id IS NULL OR user_id = $1 ORDER BY sort_order ASC',
    [userId]
  );
  const mealTypesByName = new Map<string, string>();
  for (const row of mealTypesRes.rows) {
    if (typeof row.id === 'string' && typeof row.name === 'string') {
      mealTypesByName.set(row.name.toLowerCase(), row.id);
    }
  }
  const mealTypeRows = mealTypesRes.rows;
  // Default meal types are lowercase and ordered breakfast, lunch, snacks,
  // dinner, so match the plural "snacks" name before falling back by order.
  const findMealTypeId = (
    names: readonly string[],
    fallbackIndex: number
  ): string => {
    for (const name of names) {
      const id = mealTypesByName.get(name);
      if (id) return id;
    }
    const fallbackId: unknown = mealTypeRows[fallbackIndex]?.id;
    return typeof fallbackId === 'string' ? fallbackId : uuidv4();
  };
  const breakfastId = findMealTypeId(['breakfast'], 0);
  const lunchId = findMealTypeId(['lunch'], 1);
  const snackId = findMealTypeId(['snacks', 'snack'], 2);
  const dinnerId = findMealTypeId(['dinner'], 3);
  const mealTypeIdFor = (key: MealTypeKey): string => {
    if (key === 'breakfast') return breakfastId;
    if (key === 'lunch') return lunchId;
    if (key === 'dinner') return dinnerId;
    return snackId;
  };

  // Water containers.
  const bottleRes = await client.query(
    `INSERT INTO user_water_containers (user_id, name, volume, unit, is_primary, servings_per_container, created_at, updated_at)
     VALUES ($1, 'Hydro Flask', 750, 'ml', true, 1, NOW(), NOW())
     RETURNING id`,
    [userId]
  );
  const glassRes = await client.query(
    `INSERT INTO user_water_containers (user_id, name, volume, unit, is_primary, servings_per_container, created_at, updated_at)
     VALUES ($1, 'Standard Glass', 250, 'ml', false, 1, NOW(), NOW())
     RETURNING id`,
    [userId]
  );
  const bottleId = bottleRes.rows[0]?.id ?? null;
  const glassId = glassRes.rows[0]?.id ?? null;

  // Custom foods and their default variants.
  const foodIds = new Map<string, string>();
  const variantIds = new Map<string, string>();
  const foodRows: SeedSqlValue[][] = [];
  const variantRows: SeedSqlValue[][] = [];
  for (const food of DEMO_FOODS) {
    const foodId = uuidv4();
    const variantId = uuidv4();
    foodIds.set(food.key, foodId);
    variantIds.set(food.key, variantId);
    foodRows.push([
      foodId,
      userId,
      food.name,
      true,
      now,
      now,
      JSON.stringify([food.providerImageUrl]),
    ]);
    variantRows.push([
      variantId,
      foodId,
      food.servingSize,
      food.servingUnit,
      food.calories,
      food.protein,
      food.carbs,
      food.fat,
      food.dietaryFiber,
      food.sugars,
      food.alcoholGrams,
      true,
      'manual',
      now,
      now,
    ]);
  }
  await insertRows(
    client,
    'foods',
    [
      'id',
      'user_id',
      'name',
      'is_custom',
      'created_at',
      'updated_at',
      'images',
    ],
    foodRows,
    {
      casts: [null, null, null, null, null, null, '::jsonb'],
    }
  );
  await insertRows(
    client,
    'food_variants',
    [
      'id',
      'food_id',
      'serving_size',
      'serving_unit',
      'calories',
      'protein',
      'carbs',
      'fat',
      'dietary_fiber',
      'sugars',
      'alcohol_g',
      'is_default',
      'source',
      'created_at',
      'updated_at',
    ],
    variantRows
  );

  const foodEntryRows: SeedSqlValue[][] = [];
  for (const dayPlan of plan) {
    for (const entry of dayPlan.foods) {
      const food = foodFor(entry.foodKey);
      foodEntryRows.push([
        uuidv4(),
        userId,
        foodIds.get(entry.foodKey) ?? null,
        mealTypeIdFor(entry.mealType),
        food.name,
        food.calories,
        food.protein,
        food.carbs,
        food.fat,
        food.dietaryFiber,
        food.sugars,
        food.caffeineMg,
        entry.quantity,
        food.servingSize,
        food.servingUnit,
        dayPlan.day,
        entry.entryTime,
        now,
        food.alcoholGrams,
        JSON.stringify([food.providerImageUrl]),
      ]);
    }
  }
  await insertRows(
    client,
    'food_entries',
    [
      'id',
      'user_id',
      'food_id',
      'meal_type_id',
      'food_name',
      'calories',
      'protein',
      'carbs',
      'fat',
      'dietary_fiber',
      'sugars',
      'caffeine_mg',
      'quantity',
      'serving_size',
      'serving_unit',
      'entry_date',
      'entry_time',
      'created_at',
      'alcohol_g',
      'images',
    ],
    foodEntryRows,
    {
      casts: [
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        '::jsonb',
      ],
    }
  );

  const waterEntryRows: SeedSqlValue[][] = [];
  const waterAggregateRows: SeedSqlValue[][] = [];
  for (const dayPlan of plan) {
    for (const drink of dayPlan.water) {
      const isBottle = drink.container === 'bottle';
      waterEntryRows.push([
        uuidv4(),
        userId,
        dayPlan.day,
        drink.amountMl,
        isBottle ? bottleId : glassId,
        isBottle ? 'Hydro Flask' : 'Standard Glass',
        'manual',
        now,
        userId,
        atTime(dayPlan.day, drink.time),
      ]);
    }
    waterAggregateRows.push([
      uuidv4(),
      userId,
      dayPlan.day,
      dayPlan.waterMl,
      'manual',
      now,
      now,
    ]);
  }
  await insertRows(
    client,
    'water_intake_entries',
    [
      'id',
      'user_id',
      'entry_date',
      'water_ml',
      'container_id',
      'container_name',
      'source',
      'created_at',
      'created_by_user_id',
      'logged_at',
    ],
    waterEntryRows
  );
  await insertRows(
    client,
    'water_intake',
    [
      'id',
      'user_id',
      'entry_date',
      'water_ml',
      'source',
      'created_at',
      'updated_at',
    ],
    waterAggregateRows
  );

  // A saved meal with three of the account's own foods.
  const mealId = uuidv4();
  await client.query(
    `INSERT INTO meals (id, user_id, name, description, images)
     VALUES ($1, $2, 'Chicken rice bowl', 'A saved lunch from the sample set', $3::jsonb)`,
    [mealId, userId, JSON.stringify([foodFor('chicken').providerImageUrl])]
  );
  const mealFoodRows: SeedSqlValue[][] = ['chicken', 'rice', 'salad'].map(
    (key): SeedSqlValue[] => {
      const food = foodFor(key);
      return [
        mealId,
        foodIds.get(key) ?? null,
        variantIds.get(key) ?? null,
        food.servingSize,
        food.servingUnit,
        food.servingSize,
        food.servingUnit,
        food.calories,
        food.protein,
        food.carbs,
        food.fat,
        food.dietaryFiber,
        food.sugars,
        food.alcoholGrams,
      ];
    }
  );
  await insertRows(
    client,
    'meal_foods',
    [
      'meal_id',
      'food_id',
      'variant_id',
      'quantity',
      'unit',
      'serving_size',
      'serving_unit',
      'calories',
      'protein',
      'carbs',
      'fat',
      'dietary_fiber',
      'sugars',
      'alcohol_g',
    ],
    mealFoodRows
  );
}
