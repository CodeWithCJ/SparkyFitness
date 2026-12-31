import {
  bodyScanDestinationOptions,
  bodyScanImportBody,
  matchBodyScanCategory,
  planBodyScanImport,
  readPrintedTestDate,
  type BodyScanReview,
} from '@workspace/shared';
import { describe, expect, it } from 'vitest';

const plan = (review: Partial<BodyScanReview>) =>
  planBodyScanImport({
    values: {},
    massUnit: 'kg',
    edits: {},
    choices: {},
    categories: [],
    dayValues: {},
    ...review,
  });

describe('planBodyScanImport', () => {
  it('does not take a year for a date that printed none', () => {
    expect(readPrintedTestDate('05.02', '2025-05-02', '2026-01-01')).toEqual({
      date: null,
      alternative: null,
    });
  });

  it('shows and reads BMR in kJ, and keeps the scanned kcal', () => {
    const review = { values: { bmr: 1370 }, energyUnit: 'kJ' as const };
    expect(plan(review)[0]).toMatchObject({ text: '5732', stored: 1370 });
    expect(plan({ ...review, edits: { bmr: '6000' } })[0]?.stored).toBeCloseTo(
      1434.035
    );
  });

  it('tells a ratio apart by its second decimal', () => {
    const [row] = plan({
      values: { ecw_tbw_ratio: 0.39 },
      categories: [{ id: 'r', name: 'ecw_tbw_ratio', measurement_type: 'N/A' }],
      dayValues: { ecw_tbw_ratio: 0.38 },
    });
    expect(row).toMatchObject({ alreadySaved: false, existing: 0.38 });
  });

  it('refuses a name that another value is about to be created under', () => {
    const rows = plan({
      values: { body_fat_mass: 30, skeletal_muscle_mass: 40 },
      destinations: { skeletal_muscle_mass: { name: 'body_fat_mass' } },
    });
    expect(rows[1]?.blocked).toBe('same_destination');
  });

  it('refuses a measurement that keeps every reading', () => {
    const [row] = plan({
      values: { skeletal_muscle_mass: 40 },
      categories: [
        {
          id: 'a',
          name: 'skeletal_muscle_mass',
          measurement_type: 'kg',
          frequency: 'All',
        },
      ],
    });
    expect(row?.blocked).toBe('category_unit');
  });

  it('ignores archived categories when matching destinations and listing picker options', () => {
    const categories = [
      {
        id: 'hidden-smm',
        name: 'skeletal_muscle_mass',
        display_name: 'Skeletal Muscle Mass',
        measurement_type: 'kg',
        frequency: 'Daily',
        is_archived: true,
      },
      {
        id: 'active-mass',
        name: 'Active Mass',
        display_name: 'Active Mass',
        measurement_type: 'kg',
        frequency: 'Daily',
        is_archived: false,
      },
    ];

    expect(matchBodyScanCategory('skeletal_muscle_mass', categories)).toEqual({
      kind: 'new',
    });
    expect(
      matchBodyScanCategory('skeletal_muscle_mass', categories, {
        category_id: 'hidden-smm',
      })
    ).toEqual({ kind: 'new' });

    const options = bodyScanDestinationOptions(
      'skeletal_muscle_mass',
      categories,
      ''
    );
    expect(options.existing).toEqual([
      { id: 'active-mass', label: 'Active Mass' },
    ]);
    expect(options.createName).toBe('Skeletal Muscle Mass');

    const [row] = plan({
      values: { skeletal_muscle_mass: 40 },
      categories,
      destinations: { skeletal_muscle_mass: { category_id: 'hidden-smm' } },
    });
    expect(row).toMatchObject({
      isNew: true,
      destination: { categoryId: null, name: 'Skeletal Muscle Mass' },
    });
    expect(bodyScanImportBody([row!], '2025-05-02').items).toEqual([
      { field: 'skeletal_muscle_mass', value: 40, replace: false },
    ]);
  });
});
