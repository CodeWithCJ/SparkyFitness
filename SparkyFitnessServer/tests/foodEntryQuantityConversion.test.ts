import { describe, expect, it } from 'vitest';
import { convertEntryQuantity } from '../utils/foodEntryQuantityConversion.js';

describe('convertEntryQuantity', () => {
  it('leaves the quantity alone when the unit is unchanged', () => {
    // Same grams eaten, whatever the new serving size is.
    expect(convertEntryQuantity(150, 100, 'g', 30, 'g')).toBeNull();
  });

  it('converts between weight units', () => {
    expect(convertEntryQuantity(150, 100, 'g', 1, 'oz')).toBe(5.2911);
    expect(convertEntryQuantity(2, 1, 'oz', 100, 'g')).toBe(56.699);
  });

  it('converts between volume units', () => {
    expect(convertEntryQuantity(1, 1, 'cup', 250, 'ml')).toBe(236.588);
  });

  it('keeps the number of servings when units cannot be converted', () => {
    // 150 g of a 100 g serving is 1.5 servings, now 1.5 slices.
    expect(convertEntryQuantity(150, 100, 'g', 1, 'slice')).toBe(1.5);
    // Weight to volume needs a density, which is unknown.
    expect(convertEntryQuantity(200, 100, 'g', 250, 'ml')).toBe(500);
  });

  it('converts an alias spelling of a unit to its standard form', () => {
    // "ounces" is the same unit as "oz": 2 oz is 56.699 g, whatever the new serving size is.
    expect(convertEntryQuantity(2, 1, 'ounces', 100, 'g')).toBe(56.699);
    expect(convertEntryQuantity(1, 1, 'litres', 1000, 'ml')).toBe(1000);
  });

  it('treats alias spellings of the same unit as the same unit', () => {
    // 150 g stays 150 g when the unit is only spelled differently.
    expect(convertEntryQuantity(150, 100, 'grams', 250, 'g')).toBeNull();
    expect(convertEntryQuantity(150, 100, 'gram', 250, 'g')).toBeNull();
  });

  it('leaves the quantity alone when the old serving is unknown', () => {
    expect(convertEntryQuantity(3, null, 'piece', 100, 'g')).toBeNull();
    expect(convertEntryQuantity(3, 0, 'piece', 100, 'g')).toBeNull();
  });
});
