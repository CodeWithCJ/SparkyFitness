import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { FOOD_VARIANT_NUTRIENT_FIELDS } from '@workspace/shared';
import { standaloneCaffeineSql } from '../utils/standaloneCaffeineSql.js';

// Behaviour against real rows is in standaloneCaffeine.integration.test.ts,
// which needs a database; these run everywhere.
describe('standaloneCaffeineSql', () => {
  const sql = standaloneCaffeineSql('fe');

  it('requires a loose HealthKit sample with caffeine', () => {
    expect(sql).toContain("fe.source = 'healthkit'");
    expect(sql).toContain(String.raw`fe.source_id ~ '^.+:\d{4}-\d{2}-\d{2}T'`);
    expect(sql).toContain('fe.food_entry_meal_id IS NULL');
    expect(sql).toContain('fe.caffeine_mg > 0');
    expect(sql).toContain('fe.custom_nutrients IS NULL');
  });

  it('leaves an entry the user wrote a note on in the diary', () => {
    expect(sql).toContain("NULLIF(TRIM(fe.notes), '') IS NULL");
  });

  it('requires every other nutrient to be absent', () => {
    for (const field of [...FOOD_VARIANT_NUTRIENT_FIELDS, 'water_ml']) {
      if (field === 'caffeine_mg') continue;
      expect(sql).toContain(`fe.${field} IS NULL`);
    }
    expect(sql).not.toContain('fe.caffeine_mg IS NULL');
    expect(sql).not.toContain('glycemic_index');
  });

  it('is never NULL', () => {
    expect(sql).toMatch(/IS TRUE\)$/);
  });

  it.each([
    ['foodEntry', 5],
    ['reportRepository', 1],
    ['compareRepository', 1],
    ['dailyCompletenessRepository', 1],
    ['engagementRepository', 1],
    ['coachRepository', 3],
    ['symptomContextRepository', 1],
    ['mealCopyRepository', 1],
    ['yearInReviewRepository', 2],
  ])('is excluded by the reads in %s', (file, count) => {
    const source = readFileSync(
      new URL(`../models/${file}.ts`, import.meta.url),
      'utf8'
    );
    expect(source.split('AND NOT ${standaloneCaffeineSql(')).toHaveLength(
      count + 1
    );
  });
});
