import { describe, expect, it } from 'vitest';
import {
  RECIPE_LIMITS,
  hasRecipeDetails,
  mealRecipeFieldsSchema,
  normalizeRecipeTags,
  parseRecipeDurationMinutes,
  recipeTotalMinutes,
} from '@workspace/shared';
import { mealieRecipeDetails } from '../integrations/mealie/mealieRecipeDetails.js';

describe('normalizeRecipeTags', () => {
  it('trims, collapses spaces, drops empties and case-insensitive duplicates', () => {
    expect(
      normalizeRecipeTags([
        '  Dinner ',
        'dinner',
        '',
        '   ',
        'Quick   and  easy',
        'DINNER',
      ])
    ).toEqual(['Dinner', 'Quick and easy']);
  });

  it('caps the length of each tag and the number of tags', () => {
    const long = 'x'.repeat(RECIPE_LIMITS.tagMaxLength + 20);
    expect(normalizeRecipeTags([long])[0]).toHaveLength(
      RECIPE_LIMITS.tagMaxLength
    );
    const many = Array.from({ length: 50 }, (_, i) => `tag ${i}`);
    expect(normalizeRecipeTags(many)).toHaveLength(RECIPE_LIMITS.maxTags);
  });
});

describe('mealRecipeFieldsSchema', () => {
  it('normalizes steps so absent section and timer are null', () => {
    const parsed = mealRecipeFieldsSchema.parse({
      recipe_steps: [
        { text: '  Chop the onions  ' },
        { text: 'Simmer', section: 'Sauce', timer_seconds: '600' },
        { text: 'Serve', section: '  ', timer_seconds: '' },
      ],
    });
    expect(parsed.recipe_steps).toEqual([
      { text: 'Chop the onions', section: null, timer_seconds: null },
      { text: 'Simmer', section: 'Sauce', timer_seconds: 600 },
      { text: 'Serve', section: null, timer_seconds: null },
    ]);
  });

  it('rejects an empty step', () => {
    expect(
      mealRecipeFieldsSchema.safeParse({ recipe_steps: [{ text: '   ' }] })
        .success
    ).toBe(false);
  });

  it('rejects more steps than the limit', () => {
    const steps = Array.from({ length: RECIPE_LIMITS.maxSteps + 1 }, () => ({
      text: 'step',
    }));
    expect(
      mealRecipeFieldsSchema.safeParse({ recipe_steps: steps }).success
    ).toBe(false);
  });

  it('accepts numeric strings for times and blank as clearing them', () => {
    expect(
      mealRecipeFieldsSchema.parse({ prep_minutes: '15', cook_minutes: '' })
    ).toEqual({ prep_minutes: 15, cook_minutes: null });
  });

  it('rejects negative, fractional and too long times', () => {
    for (const value of [-1, 2.5, RECIPE_LIMITS.maxMinutes + 1, 'soon']) {
      expect(
        mealRecipeFieldsSchema.safeParse({ prep_minutes: value }).success
      ).toBe(false);
    }
  });

  it('only accepts http(s) source URLs and treats blank as clearing it', () => {
    expect(
      mealRecipeFieldsSchema.parse({
        source_url: ' https://example.com/r/1 ',
      }).source_url
    ).toBe('https://example.com/r/1');
    expect(mealRecipeFieldsSchema.parse({ source_url: '' }).source_url).toBe(
      null
    );
    for (const bad of ['javascript:alert(1)', 'ftp://example.com', 'nope']) {
      expect(
        mealRecipeFieldsSchema.safeParse({ source_url: bad }).success
      ).toBe(false);
    }
  });

  it('leaves omitted keys out of the result', () => {
    expect(mealRecipeFieldsSchema.parse({})).toEqual({});
  });
});

describe('hasRecipeDetails and recipeTotalMinutes', () => {
  it('is false for a plain meal and true once any recipe detail is set', () => {
    expect(hasRecipeDetails({ tags: [], recipe_steps: [] })).toBe(false);
    expect(hasRecipeDetails(null)).toBe(false);
    expect(hasRecipeDetails({ prep_minutes: 0 })).toBe(true);
    expect(hasRecipeDetails({ tags: ['dinner'] })).toBe(true);
    expect(
      hasRecipeDetails({
        recipe_steps: [{ text: 'Mix', section: null, timer_seconds: null }],
      })
    ).toBe(true);
  });

  it('adds prep and cook time, and is null when neither is set', () => {
    expect(recipeTotalMinutes({})).toBeNull();
    expect(recipeTotalMinutes({ prep_minutes: 10 })).toBe(10);
    expect(recipeTotalMinutes({ prep_minutes: 10, cook_minutes: 25 })).toBe(35);
  });
});

describe('parseRecipeDurationMinutes', () => {
  it('reads ISO 8601 durations', () => {
    expect(parseRecipeDurationMinutes('PT1H30M')).toBe(90);
    expect(parseRecipeDurationMinutes('PT45M')).toBe(45);
    expect(parseRecipeDurationMinutes('P1DT2H')).toBe(1560);
    expect(parseRecipeDurationMinutes('PT90S')).toBe(2);
  });

  it('reads bare numbers and English phrases', () => {
    expect(parseRecipeDurationMinutes(20)).toBe(20);
    expect(parseRecipeDurationMinutes('25')).toBe(25);
    expect(parseRecipeDurationMinutes('1 hour 15 minutes')).toBe(75);
    expect(parseRecipeDurationMinutes('45 min')).toBe(45);
    expect(parseRecipeDurationMinutes('2 hrs')).toBe(120);
  });

  it('returns null for what it cannot read or is out of range', () => {
    expect(parseRecipeDurationMinutes('')).toBeNull();
    expect(parseRecipeDurationMinutes('PT')).toBeNull();
    expect(parseRecipeDurationMinutes('overnight')).toBeNull();
    expect(parseRecipeDurationMinutes('3 fortnights')).toBeNull();
    expect(parseRecipeDurationMinutes(-5)).toBeNull();
    expect(parseRecipeDurationMinutes('P30D')).toBeNull();
    expect(parseRecipeDurationMinutes(null)).toBeNull();
  });
});

describe('mealieRecipeDetails', () => {
  const base = { slug: 'soup', name: 'Soup' };

  it('maps instructions, times, tags, categories and source', () => {
    expect(
      mealieRecipeDetails({
        ...base,
        orgURL: 'https://example.com/soup',
        prepTime: '15 minutes',
        performTime: 'PT30M',
        tags: [{ name: 'Quick' }, { name: 'quick' }],
        recipeCategory: [{ name: 'Dinner' }],
        recipeInstructions: [
          { title: 'Sauce', text: 'Fry the garlic.' },
          { text: '   ' },
          { summary: 'Simmer.' },
        ],
      })
    ).toEqual({
      recipe_steps: [
        { text: 'Fry the garlic.', section: 'Sauce', timer_seconds: null },
        { text: 'Simmer.', section: null, timer_seconds: null },
      ],
      prep_minutes: 15,
      cook_minutes: 30,
      tags: ['Quick', 'Dinner'],
      source_url: 'https://example.com/soup',
    });
  });

  it('works out cook time from total minus prep', () => {
    const details = mealieRecipeDetails({
      ...base,
      prepTime: '10 min',
      totalTime: '1 hour',
    });
    expect(details.cook_minutes).toBe(50);
  });

  it('drops only a field it cannot use', () => {
    const details = mealieRecipeDetails({
      ...base,
      orgURL: 'not a url',
      prepTime: 'overnight',
    });
    expect(details).not.toHaveProperty('source_url');
    expect(details.prep_minutes).toBeNull();
    expect(details.recipe_steps).toEqual([]);
    expect(details.tags).toEqual([]);
  });
});
