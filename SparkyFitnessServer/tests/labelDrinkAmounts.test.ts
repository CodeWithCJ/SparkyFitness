import { describe, expect, it } from 'vitest';
import {
  caffeineFromLabelText,
  caffeineStatedPerServing,
  labelCaffeineMg,
  labelWaterMl,
} from '@workspace/shared';

describe('caffeineFromLabelText', () => {
  it.each([
    ['High caffeine content (32 mg/100 ml)', null, 32],
    ['Erhöhter Koffeingehalt (32mg/100ml)', null, 32],
    ['Teneur élevée en caféine (32 mg / 100 ml)', null, 32],
    ['Caffeine content: 160 mg/16 fl oz', null, 33.8],
    ['Caffeine 160 mg per 16 fl. oz', null, 33.8],
    ['Caffeine 32 mg (per 100 ml)', null, 32],
    ['Caffeine 80 mg (per serving)', 80, null],
    ['Caffeine (32 mg) per 100 ml', null, 32],
    ['Caffeine (80 mg) per serving', 80, null],
    ['Caffeine 80 mg', 80, null],
    ['Caffeine: 80mg per serving (32 mg/100 ml caffeine)', 80, null],
    ['Contains 160 mg of caffeine', 160, null],
    ['Taurine 1000 mg Caffeine 80 mg', 80, null],
    ['Caffeine 0 mg', 0, null],
    ['Caffeine 80 mg\nHigh caffeine content (32 mg/100 ml)', 80, 32],
  ])('reads "%s"', (text, perServing, per100Ml) => {
    expect(caffeineFromLabelText(text)).toEqual({
      caffeine_mg: perServing,
      caffeine_mg_per_100ml: per100Ml,
    });
  });

  it.each([
    '',
    'Caffeine free',
    'Sodium 95 mg caffeine free',
    'Taurine 1000 mg Caffeine',
    'Taurine 1000 mg, caffeine, sugar',
    'Caffeine\n80 mg',
    'Caffeine 80 mg per can',
    'Caffeine 80 mg (per can)',
    'Caffeine 32 mg 80 mg',
    'Caffeine 32 mg | 80 mg',
    'Caffeine 80 mg\nCaffeine 90 mg',
    'Caffeine 8000 mg',
  ])('reads no caffeine from "%s"', (text) => {
    expect(caffeineFromLabelText(text)).toEqual({
      caffeine_mg: null,
      caffeine_mg_per_100ml: null,
    });
  });
});

describe('caffeineStatedPerServing', () => {
  it('is true only when the label says the amount is per serving', () => {
    expect(caffeineStatedPerServing('Caffeine 80 mg per serving')).toBe(true);
    expect(caffeineStatedPerServing('Caffeine 80 mg')).toBe(false);
    expect(caffeineStatedPerServing('Caffeine 32 mg/100 ml')).toBe(false);
  });
});

describe('labelCaffeineMg', () => {
  const can = {
    caffeine_mg: null,
    caffeine_mg_per_100ml: 32,
    serving_size: 250,
    serving_unit: 'ml',
  };

  it('scales the per 100 ml amount to the serving', () => {
    expect(labelCaffeineMg(can)).toBe(80);
    expect(labelCaffeineMg({ ...can, caffeine_mg: 0 })).toBe(80);
    expect(labelCaffeineMg({ ...can, caffeine_mg: 32 })).toBe(80);
    expect(labelCaffeineMg({ ...can, serving_size: 100 })).toBe(32);
  });

  it('prefers an amount printed for the serving', () => {
    expect(labelCaffeineMg({ ...can, caffeine_mg: 78 })).toBe(78);
    expect(
      labelCaffeineMg({ ...can, caffeine_mg: 78, caffeine_mg_per_100ml: null })
    ).toBe(78);
  });

  it.each([
    ['milliliters', 250],
    ['mls', 250],
    ['cl', 25],
    ['dl', 2.5],
  ])('reads a serving in %s', (serving_unit, serving_size) => {
    expect(labelCaffeineMg({ ...can, serving_size, serving_unit })).toBe(80);
  });

  it('stays empty when the serving has no known volume', () => {
    expect(
      labelCaffeineMg({ ...can, serving_size: 1, serving_unit: 'can' })
    ).toBeNull();
    expect(labelCaffeineMg({ ...can, serving_size: null })).toBeNull();
  });
});

describe('labelWaterMl', () => {
  const drink = {
    water_ml: null,
    alcohol_g: null,
    carbs: 0,
    protein: 0,
    fat: 0,
    serving_size: 330,
    serving_unit: 'ml',
  };

  // Within 2% of what food composition tables give for each drink.
  it.each([
    ['water', {}, 330],
    ['cola', { carbs: 35 }, 308],
    ['lager', { carbs: 10.6, protein: 1.3, alcohol_g: 13.019 }, 306],
    ['whole milk', { serving_size: 237, carbs: 12, protein: 8, fat: 8 }, 215],
  ])('works out the water in %s', (_name, amounts, water) => {
    expect(labelWaterMl({ ...drink, ...amounts })).toBe(water);
  });

  it('prefers printed water, but not a 0', () => {
    expect(labelWaterMl({ ...drink, water_ml: 300 })).toBe(300);
    expect(labelWaterMl({ ...drink, water_ml: 0 })).toBe(330);
  });

  it.each([
    ['milliliters', 330],
    ['mls', 330],
    ['cl', 33],
    ['dl', 3.3],
    ['litre', 0.33],
    ['liters', 0.33],
  ])('reads a serving in %s', (serving_unit, serving_size) => {
    expect(labelWaterMl({ ...drink, serving_size, serving_unit })).toBe(330);
  });

  it('counts fat, protein and alcohol the label left out as none', () => {
    expect(labelWaterMl({ ...drink, protein: null, fat: null })).toBe(330);
  });

  it('stays empty for solids, spoons, cups, oil and unread carbs', () => {
    for (const other of [
      { serving_unit: 'g' },
      { serving_unit: 'cup', serving_size: 1, carbs: 40 },
      { serving_unit: 'tbsp', serving_size: 1 },
      { serving_unit: null },
      { serving_size: 15, fat: 14 },
      { carbs: null },
    ]) {
      expect(labelWaterMl({ ...drink, ...other })).toBeNull();
    }
  });
});
