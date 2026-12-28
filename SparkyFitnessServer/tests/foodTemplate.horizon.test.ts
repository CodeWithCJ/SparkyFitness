import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-f... Remove this comment to see the full error message
import format from 'pg-format';
import { getClient } from '../db/poolManager.js';
import foodEntryMealRepository from '../models/foodEntryMealRepository.js';
import {
  createFoodEntriesFromTemplate,
  MAX_TEMPLATE_FOOD_ENTRIES,
} from '../models/foodTemplate.js';

/**
 * A plan's end_date comes from the client unchecked, and every day up to it is
 * built in memory before one insert, so a plan years long could stall the
 * server for everyone (found in review of #3846). Materialization stops a year
 * from the first day written and at a fixed number of rows.
 */

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/foodEntryMealRepository.js', () => ({
  default: {
    createFoodEntryMealWithClient: vi.fn(async () => ({ id: 'entry-meal-1' })),
  },
}));
vi.mock('pg-format', () => ({ default: vi.fn(() => 'INSERT') }));

const USER_ID = 'user-1';
const TEMPLATE_ID = 'template-1';
const TODAY = '2026-12-17';
const PLAN_START = '2026-12-01';
const FOOD_ID = 'food-1';
const VARIANT_ID = 'variant-1';
const MEAL_ID = 'meal-1';
const ENTRY_DATE_COLUMN = 5;

const FOOD_ITEM = {
  item_type: 'food',
  food_id: FOOD_ID,
  variant_id: VARIANT_ID,
  quantity: 1,
  unit: 'g',
};
const MEAL_ITEM = {
  item_type: 'meal',
  meal_id: MEAL_ID,
  quantity: 1,
  unit: 'serving',
};
const FOOD_ROW = { id: FOOD_ID, name: 'Oats', brand: null };
const VARIANT_ROW = { id: VARIANT_ID, serving_size: 100, serving_unit: 'g' };

const everyDayAssignments = (perDay: number, item: object) =>
  Array.from({ length: 7 }, (_, day_of_week) =>
    Array.from({ length: perDay }, (_, slot) => ({
      day_of_week,
      meal_type_id: `meal-type-${slot}`,
      ...item,
    }))
  ).flat();

// Lookup rows in the order the model queries them after the template.
const stubQueries = (
  endDate: string | null,
  assignments: object[],
  lookups: object[][],
  startDate = PLAN_START
) => {
  const results = [
    { rows: [] },
    { rows: [{ start_date: startDate, end_date: endDate, assignments }] },
    ...lookups.map((rows) => ({ rows })),
  ];
  const query = vi.fn(async () => results.shift() ?? { rows: [] });
  vi.mocked(getClient).mockResolvedValue({ query, release: vi.fn() } as never);
};

const stubTemplate = (endDate: string | null, perDay = 1) =>
  stubQueries(endDate, everyDayAssignments(perDay, FOOD_ITEM), [
    [FOOD_ROW],
    [VARIANT_ROW],
  ]);

const insertedRows = (): unknown[][] => vi.mocked(format).mock.calls[0][1];
const entryDates = () => insertedRows().map((row) => row[ENTRY_DATE_COLUMN]);

describe('createFoodEntriesFromTemplate bounds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fills a year from today for an end_date decades away', async () => {
    stubTemplate('2099-12-31');

    await createFoodEntriesFromTemplate(TEMPLATE_ID, USER_ID, TODAY);

    expect(entryDates()[0]).toBe(TODAY);
    expect(entryDates().at(-1)).toBe('2027-12-16');
    expect(insertedRows()).toHaveLength(365);
  });

  it('stops at an end_date inside the year', async () => {
    stubTemplate('2027-06-30');

    await createFoodEntriesFromTemplate(TEMPLATE_ID, USER_ID, TODAY);

    expect(entryDates()[0]).toBe(TODAY);
    expect(entryDates().at(-1)).toBe('2027-06-30');
  });

  it('keeps the open-ended default of a year from the plan start', async () => {
    stubTemplate(null);

    await createFoodEntriesFromTemplate(TEMPLATE_ID, USER_ID, TODAY);

    expect(entryDates()[0]).toBe(TODAY);
    expect(entryDates().at(-1)).toBe('2027-12-01');
  });

  it('writes the days of a plan at the end of year 9999', async () => {
    stubQueries(
      '9999-12-02',
      everyDayAssignments(1, FOOD_ITEM),
      [[FOOD_ROW], [VARIANT_ROW]],
      '9999-12-01'
    );

    await createFoodEntriesFromTemplate(TEMPLATE_ID, USER_ID, TODAY);

    expect(entryDates()).toEqual(['9999-12-01', '9999-12-02']);
  });

  it('stops at the row cap however many assignments a day holds', async () => {
    stubTemplate('2027-12-31', 200);

    await createFoodEntriesFromTemplate(TEMPLATE_ID, USER_ID, TODAY);

    expect(insertedRows()).toHaveLength(MAX_TEMPLATE_FOOD_ENTRIES);
  });

  it('creates no empty parent if the last component variant disappears', async () => {
    stubQueries(TODAY, everyDayAssignments(1, MEAL_ITEM), [
      [
        {
          meal_id: MEAL_ID,
          food_id: FOOD_ID,
          variant_id: VARIANT_ID,
          quantity: 1,
          unit: 'g',
        },
      ],
      [{ id: MEAL_ID, name: 'Bowl' }],
      [],
    ]);
    await createFoodEntriesFromTemplate(TEMPLATE_ID, USER_ID, TODAY);
    expect(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).not.toHaveBeenCalled();
    expect(format).not.toHaveBeenCalled();
  });

  it('passes the preceding generated meal ID only within the same day', async () => {
    const meals = ['Bowl', 'Porridge'].map((name) => ({ id: name, name }));
    const assignments = meals.flatMap(({ id }) =>
      everyDayAssignments(1, { ...MEAL_ITEM, meal_id: id })
    );
    stubQueries('2026-12-18', assignments, [
      meals.map(({ id }) => ({ ...FOOD_ITEM, meal_id: id })),
      meals,
      [VARIANT_ROW],
    ]);
    const create = vi.mocked(
      foodEntryMealRepository.createFoodEntryMealWithClient
    );
    create
      .mockResolvedValueOnce({ id: 'first' })
      .mockResolvedValueOnce({ id: 'second' })
      .mockResolvedValueOnce({ id: 'third' });

    await createFoodEntriesFromTemplate(TEMPLATE_ID, USER_ID, TODAY);

    expect(create.mock.calls.map((call) => call[3])).toEqual([
      null,
      'first',
      null,
      'third',
    ]);
  });

  it('skips the meal that would pass the row cap without creating its parent', async () => {
    const components = 7;
    stubQueries('2027-12-31', everyDayAssignments(20, MEAL_ITEM), [
      Array.from({ length: components }, () => ({
        meal_id: MEAL_ID,
        food_id: FOOD_ID,
        variant_id: VARIANT_ID,
        quantity: 1,
        unit: 'g',
      })),
      [{ id: MEAL_ID, name: 'Bowl' }],
      [VARIANT_ROW],
    ]);

    await createFoodEntriesFromTemplate(TEMPLATE_ID, USER_ID, TODAY);

    const mealsThatFit = Math.floor(MAX_TEMPLATE_FOOD_ENTRIES / components);
    expect(
      vi.mocked(foodEntryMealRepository.createFoodEntryMealWithClient)
    ).toHaveBeenCalledTimes(mealsThatFit);
    expect(insertedRows()).toHaveLength(mealsThatFit * components);
  });
});
