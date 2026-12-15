import i18n, { initializeI18n } from '../../src/localization/i18n';
import {
  localizeFoodUnit,
  localizeFoodUnitGroup,
  formatLocalizedUnitQuantity,
} from '../../src/utils/foodUnitLocalization';
import { catalogText } from '../helpers/catalogText';

describe('food unit presentation localization', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  describe('group labels', () => {
    test('EN -> Weight / Volume / Quantity', async () => {
      await i18n.changeLanguage('en');
      expect(localizeFoodUnitGroup('Weight', i18n.t)).toBe('Weight');
      expect(localizeFoodUnitGroup('Volume', i18n.t)).toBe('Volume');
      expect(localizeFoodUnitGroup('Quantity', i18n.t)).toBe('Quantity');
    });

    test('PL reads the group labels from its catalog', async () => {
      await i18n.changeLanguage('pl');
      expect(localizeFoodUnitGroup('Weight', i18n.t)).toBe(
        catalogText('pl', 'foodUnit.groups.weight')
      );
      expect(localizeFoodUnitGroup('Volume', i18n.t)).toBe(
        catalogText('pl', 'foodUnit.groups.volume')
      );
      expect(localizeFoodUnitGroup('Quantity', i18n.t)).toBe(
        catalogText('pl', 'foodUnit.groups.quantity')
      );
    });
  });

  describe('controlled units', () => {
    test('weight symbols remain unchanged in both locales', async () => {
      for (const unit of ['g', 'kg', 'mg']) {
        await i18n.changeLanguage('en');
        expect(localizeFoodUnit(unit, i18n.t)).toBe(unit);
        await i18n.changeLanguage('pl');
        expect(localizeFoodUnit(unit, i18n.t)).toBe(unit);
      }
    });

    test('oz/lb stay conventional in EN, localize in PL', async () => {
      await i18n.changeLanguage('en');
      expect(localizeFoodUnit('oz', i18n.t)).toBe('oz');
      expect(localizeFoodUnit('lb', i18n.t)).toBe('lb');
      expect(localizeFoodUnit('lbs', i18n.t)).toBe('lbs');

      await i18n.changeLanguage('pl');
      // Symbol/invariant model: oz/lb stay as invariant measurement symbols, not
      // declined Polish nouns (avoids invalid "2 uncja").
      expect(localizeFoodUnit('oz', i18n.t)).toBe('oz');
      expect(localizeFoodUnit('lb', i18n.t)).toBe('lb');
      expect(localizeFoodUnit('lbs', i18n.t)).toBe('lb');
    });

    test('volume containers localize in PL', async () => {
      await i18n.changeLanguage('en');
      expect(localizeFoodUnit('cup', i18n.t)).toBe('cup');
      expect(localizeFoodUnit('cups', i18n.t)).toBe('cups');
      expect(localizeFoodUnit('tbsp', i18n.t)).toBe('tbsp');
      expect(localizeFoodUnit('tsp', i18n.t)).toBe('tsp');

      await i18n.changeLanguage('pl');
      for (const unit of ['cup', 'cups', 'tbsp', 'tsp']) {
        expect(localizeFoodUnit(unit, i18n.t)).toBe(
          catalogText('pl', `foodUnit.units.${unit}`)
        );
      }
    });

    test('quantity-style units localize in PL', async () => {
      const units = [
        'piece',
        'slice',
        'serving',
        'portion',
        'can',
        'bottle',
        'packet',
        'bag',
        'bowl',
        'plate',
        'handful',
        'scoop',
        'bar',
        'stick',
        'whole',
      ];
      await i18n.changeLanguage('pl');
      for (const raw of units) {
        expect(localizeFoodUnit(raw, i18n.t)).toBe(
          catalogText('pl', `foodUnit.units.${raw}`)
        );
      }
      await i18n.changeLanguage('en');
      for (const raw of units) {
        expect(localizeFoodUnit(raw, i18n.t)).toBe(raw);
      }
    });
  });

  describe('quantity + unit presentation (grammar-correct)', () => {
    test('metric symbols stay plain (no inflection)', async () => {
      await i18n.changeLanguage('en');
      expect(formatLocalizedUnitQuantity(100, 'g', i18n.t)).toBe('100 g');
      expect(formatLocalizedUnitQuantity(250, 'ml', i18n.t)).toBe('250 ml');
      expect(formatLocalizedUnitQuantity(1.5, 'l', i18n.t)).toBe('1.5 l');

      await i18n.changeLanguage('pl');
      expect(formatLocalizedUnitQuantity(100, 'g', i18n.t)).toBe('100 g');
      expect(formatLocalizedUnitQuantity(250, 'ml', i18n.t)).toBe('250 ml');
      expect(formatLocalizedUnitQuantity(1.5, 'l', i18n.t)).toBe('1,5 l');
    });

    test('oz / lb / liter aliases stay invariant symbols in both locales', async () => {
      await i18n.changeLanguage('en');
      // oz
      expect(formatLocalizedUnitQuantity(1, 'oz', i18n.t)).toBe('1 oz');
      expect(formatLocalizedUnitQuantity(2, 'oz', i18n.t)).toBe('2 oz');
      expect(formatLocalizedUnitQuantity(1.5, 'oz', i18n.t)).toBe('1.5 oz');
      // lb / lbs
      expect(formatLocalizedUnitQuantity(1, 'lb', i18n.t)).toBe('1 lb');
      expect(formatLocalizedUnitQuantity(2, 'lb', i18n.t)).toBe('2 lb');
      expect(formatLocalizedUnitQuantity(5, 'lbs', i18n.t)).toBe('5 lbs');
      // liter / liters aliases
      expect(formatLocalizedUnitQuantity(1, 'liter', i18n.t)).toBe('1 l');
      expect(formatLocalizedUnitQuantity(2, 'liter', i18n.t)).toBe('2 l');
      expect(formatLocalizedUnitQuantity(1.5, 'liters', i18n.t)).toBe('1.5 l');

      await i18n.changeLanguage('pl');
      // oz
      expect(formatLocalizedUnitQuantity(1, 'oz', i18n.t)).toBe('1 oz');
      expect(formatLocalizedUnitQuantity(2, 'oz', i18n.t)).toBe('2 oz');
      expect(formatLocalizedUnitQuantity(1.5, 'oz', i18n.t)).toBe('1,5 oz');
      // lb / lbs
      expect(formatLocalizedUnitQuantity(1, 'lb', i18n.t)).toBe('1 lb');
      expect(formatLocalizedUnitQuantity(2, 'lb', i18n.t)).toBe('2 lb');
      expect(formatLocalizedUnitQuantity(5, 'lbs', i18n.t)).toBe('5 lb');
      // liter / liters aliases
      expect(formatLocalizedUnitQuantity(1, 'liter', i18n.t)).toBe('1 l');
      expect(formatLocalizedUnitQuantity(2, 'liter', i18n.t)).toBe('2 l');
      expect(formatLocalizedUnitQuantity(1.5, 'liters', i18n.t)).toBe('1,5 l');
    });

    test('cup declension: fractional / singular / few / many', async () => {
      await i18n.changeLanguage('en');
      expect(formatLocalizedUnitQuantity(1.5, 'cup', i18n.t)).toBe('1.5 cups');
      expect(formatLocalizedUnitQuantity(1, 'cup', i18n.t)).toBe('1 cup');
      expect(formatLocalizedUnitQuantity(2, 'cup', i18n.t)).toBe('2 cups');
      expect(formatLocalizedUnitQuantity(5, 'cup', i18n.t)).toBe('5 cups');

      await i18n.changeLanguage('pl');
      // A fraction takes the few form in Polish (see i18n.ts).
      const cup = (form: string) =>
        catalogText('pl', `foodUnit.unitPlurals.cup_${form}`);
      expect(formatLocalizedUnitQuantity(1.5, 'cup', i18n.t)).toBe(
        `1,5 ${cup('few')}`
      );
      expect(formatLocalizedUnitQuantity(1, 'cup', i18n.t)).toBe(
        `1 ${cup('one')}`
      );
      expect(formatLocalizedUnitQuantity(2, 'cup', i18n.t)).toBe(
        `2 ${cup('few')}`
      );
      expect(formatLocalizedUnitQuantity(5, 'cup', i18n.t)).toBe(
        `5 ${cup('many')}`
      );
    });

    test('another countable unit (bottle) declines in PL', async () => {
      await i18n.changeLanguage('en');
      expect(formatLocalizedUnitQuantity(2, 'bottle', i18n.t)).toBe(
        '2 bottles'
      );
      expect(formatLocalizedUnitQuantity(1, 'bottle', i18n.t)).toBe('1 bottle');

      await i18n.changeLanguage('pl');
      const bottle = (form: string) =>
        catalogText('pl', `foodUnit.unitPlurals.bottle_${form}`);
      expect(formatLocalizedUnitQuantity(1, 'bottle', i18n.t)).toBe(
        `1 ${bottle('one')}`
      );
      expect(formatLocalizedUnitQuantity(2, 'bottle', i18n.t)).toBe(
        `2 ${bottle('few')}`
      );
      expect(formatLocalizedUnitQuantity(5, 'bottle', i18n.t)).toBe(
        `5 ${bottle('many')}`
      );
    });

    test('unknown/custom unit falls back to literal with the quantity', async () => {
      await i18n.changeLanguage('pl');
      expect(formatLocalizedUnitQuantity(2, 'my custom scoop', i18n.t)).toBe(
        '2 my custom scoop'
      );
      await i18n.changeLanguage('en');
      expect(formatLocalizedUnitQuantity(1.5, 'mini box', i18n.t)).toBe(
        '1.5 mini box'
      );
    });
  });

  describe('unknown / custom units remain literal (standalone)', () => {
    test('custom input stays exactly literal in both EN and PL', async () => {
      for (const unit of ['my custom scoop', 'mini box', 'śrubka']) {
        await i18n.changeLanguage('en');
        expect(localizeFoodUnit(unit, i18n.t)).toBe(unit);
        await i18n.changeLanguage('pl');
        expect(localizeFoodUnit(unit, i18n.t)).toBe(unit);
      }
    });

    test('null/undefined unit returns empty', async () => {
      expect(localizeFoodUnit(null, i18n.t)).toBe('');
      expect(localizeFoodUnit(undefined, i18n.t)).toBe('');
    });
  });
});

it('passes a typed unit through unchanged (#4161)', () => {
  expect(localizeFoodUnit('My bottle', i18n.t)).toBe('My bottle');
});
