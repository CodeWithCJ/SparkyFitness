import { describe, expect, it } from 'vitest';
import { abvFromLabelText, labelAlcoholGrams } from '@workspace/shared';

describe('abvFromLabelText', () => {
  it.each([
    ['5% ABV', 5],
    ['Lager 4.8% alc./vol 330 ml', 4.8],
    ['Vin rouge 12,5 % vol', 12.5],
    ['ALC. 5.2% BY VOL.', 5.2],
    ['Alcohol by volume: 40%', 40],
    ['Alc/Vol 5%', 5],
    ['Alkohol 5,4% vol', 5.4],
    ['5% vol. front, ABV 5.0% back', 5],
    ['Alcohol free 0.0% ABV', 0],
  ])('reads %s', (text, abv) => {
    expect(abvFromLabelText(text)).toBe(abv);
  });

  it.each([
    '',
    'Total Fat 7 g 9% Sodium 95 mg 4%',
    'Contains 10% juice',
    'Sugar alcohol 5%\nVolume 330 ml',
    'Sugar Alcohol 3 g',
    'Sugar-alcohol 5%',
    'Sugar\nAlcohol 5%',
    '4% vol or 5% vol',
    '100% vol',
  ])('reads no strength from "%s"', (text) => {
    expect(abvFromLabelText(text)).toBeNull();
  });
});

describe('labelAlcoholGrams', () => {
  const beer = {
    alcohol_g: null,
    abv_percent: 5,
    serving_size: 330,
    serving_unit: 'ml',
  };

  it('uses the strength and the serving', () => {
    expect(labelAlcoholGrams(beer)).toBeCloseTo(13.019, 3);
    expect(labelAlcoholGrams({ ...beer, serving_size: 100 })).toBeCloseTo(
      3.945,
      3
    );
  });

  it('prefers printed grams, but not a 0 next to a strength', () => {
    expect(labelAlcoholGrams({ ...beer, alcohol_g: 12.8 })).toBe(12.8);
    expect(labelAlcoholGrams({ ...beer, alcohol_g: 0 })).toBeCloseTo(13.019, 3);
  });

  it('is 0 for an alcohol-free drink', () => {
    expect(labelAlcoholGrams({ ...beer, abv_percent: 0 })).toBe(0);
  });

  it('stays empty when the serving has no known volume', () => {
    expect(labelAlcoholGrams({ ...beer, serving_size: null })).toBeNull();
    expect(
      labelAlcoholGrams({ ...beer, serving_size: 1, serving_unit: 'can' })
    ).toBeNull();
  });

  it.each([
    ['milliliters', 330],
    ['millilitres', 330],
    ['cl', 33],
    ['dl', 3.3],
    ['mls', 330],
    ['litres', 0.33],
  ])('reads a serving in %s', (serving_unit, serving_size) => {
    expect(
      labelAlcoholGrams({ ...beer, serving_size, serving_unit })
    ).toBeCloseTo(13.019, 3);
  });

  it('ignores an impossible strength', () => {
    expect(labelAlcoholGrams({ ...beer, abv_percent: 330 })).toBeNull();
  });
});
