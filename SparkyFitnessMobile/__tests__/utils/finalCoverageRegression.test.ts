import i18n, { initializeI18n } from '../../src/localization/i18n';
import {
  localizeBabyWeek,
  formatBabyLength,
} from '../../src/utils/pregnancyContentLocalization';
import {
  localizeSafetyName,
  localizeSafetyNote,
  lookupSafetyLocalized,
} from '../../src/utils/pregnancySafetyLocalization';
import { FOOD_SAFETY, MED_SAFETY } from '@workspace/shared';
import { catalogText } from '../helpers/catalogText';

describe('semantic pluralization (final coverage)', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  const counts = [1, 2, 5, 12, 22, 25];
  /** The Polish plural form each count must pick. */
  const PL_FORM: Record<number, 'one' | 'few' | 'many'> = {
    1: 'one',
    2: 'few',
    5: 'many',
    12: 'many',
    22: 'few',
    25: 'many',
  };

  test('fertility.days pluralization (EN/PL 1/2/5/12/22/25)', async () => {
    const enExp: Record<number, string> = {
      1: '1 day',
      2: '2 days',
      5: '5 days',
      12: '12 days',
      22: '22 days',
      25: '25 days',
    };

    await i18n.changeLanguage('en');
    for (const n of counts)
      expect(
        i18n.t('fertility.days', { defaultValue: '{{count}} days', count: n })
      ).toBe(enExp[n]);
    await i18n.changeLanguage('pl');
    for (const n of counts)
      expect(
        i18n.t('fertility.days', { defaultValue: '{{count}} days', count: n })
      ).toBe(catalogText('pl', `fertility.days_${PL_FORM[n]}`, { count: n }));
  });

  test('fertility.daysPastOvulation pluralization (no unit interpolation)', async () => {
    const enExp: Record<number, string> = {
      1: '1 day past ovulation',
      2: '2 days past ovulation',
      5: '5 days past ovulation',
    };

    await i18n.changeLanguage('en');
    for (const n of [1, 2, 5])
      expect(
        i18n.t('fertility.daysPastOvulation', {
          defaultValue: '{{count}} days past ovulation',
          count: n,
        })
      ).toBe(enExp[n]);
    await i18n.changeLanguage('pl');
    for (const n of counts)
      expect(
        i18n.t('fertility.daysPastOvulation', {
          defaultValue: '{{count}} days past ovulation',
          count: n,
        })
      ).toBe(
        catalogText('pl', `fertility.daysPastOvulation_${PL_FORM[n]}`, {
          count: n,
        })
      );
  });

  test('pregnancy.weekBanner.daysToGo (PL verb-inflected)', async () => {
    await i18n.changeLanguage('pl');
    for (const n of counts)
      expect(
        i18n.t('pregnancy.weekBanner.daysToGo', {
          defaultValue: '{{days}} days to go',
          days: String(n),
          count: n,
        })
      ).toBe(
        catalogText('pl', `pregnancy.weekBanner.daysToGo_${PL_FORM[n]}`, {
          days: n,
        })
      );
  });

  test('pregnancy.weekBanner.daysToGo EN', async () => {
    await i18n.changeLanguage('en');
    expect(
      i18n.t('pregnancy.weekBanner.daysToGo', {
        defaultValue: '{{days}} days to go',
        days: '1',
        count: 1,
      })
    ).toBe('1 day to go');
    expect(
      i18n.t('pregnancy.weekBanner.daysToGo', {
        defaultValue: '{{days}} days to go',
        days: '5',
        count: 5,
      })
    ).toBe('5 days to go');
  });

  test('cycleCard.periodLate (PL, no raw day/days unit)', async () => {
    await i18n.changeLanguage('pl');
    for (const n of counts)
      expect(
        i18n.t('cycleCard.periodLate', {
          defaultValue: 'Period {{count}} day late',
          count: n,
        })
      ).toBe(
        catalogText('pl', `cycleCard.periodLate_${PL_FORM[n]}`, { count: n })
      );
  });

  test('cycleCard.daysToDue (PL)', async () => {
    await i18n.changeLanguage('pl');
    for (const n of counts)
      expect(
        i18n.t('cycleCard.daysToDue', {
          defaultValue: '{{count}} days to due date',
          count: n,
        })
      ).toBe(
        catalogText('pl', `cycleCard.daysToDue_${PL_FORM[n]}`, { count: n })
      );
  });

  test('workoutComplete.labels.allSets (PL seria/serie/serii)', async () => {
    await i18n.changeLanguage('pl');
    for (const n of [1, 2, 5, 12, 22, 25])
      expect(
        i18n.t('workoutComplete.labels.allSets', {
          defaultValue: '{{count}} sets',
          count: n,
        })
      ).toBe(
        catalogText('pl', `workoutComplete.labels.allSets_${PL_FORM[n]}`, {
          count: n,
        })
      );
  });

  test('cycleHub ring Day/cycle localized (EN/PL)', async () => {
    await i18n.changeLanguage('en');
    expect(
      i18n.t('cycleHub.ring.day', { defaultValue: 'Day {{day}}', day: 18 })
    ).toBe('Day 18');
    expect(
      i18n.t('cycleHub.ring.dayCycle', {
        defaultValue: '{{count}}-day cycle',
        count: 28,
      })
    ).toBe('28-day cycle');
    await i18n.changeLanguage('pl');
    expect(
      i18n.t('cycleHub.ring.day', { defaultValue: 'Day {{day}}', day: 18 })
    ).toBe(catalogText('pl', 'cycleHub.ring.day', { day: 18 }));
    expect(
      i18n.t('cycleHub.ring.dayCycle', {
        defaultValue: '{{count}}-day cycle',
        count: 28,
      })
    ).toBe(catalogText('pl', 'cycleHub.ring.dayCycle_many', { count: 28 }));
  });

  test('medication cyclic schedule dual counts (PL)', async () => {
    const cases: [number, number][] = [
      [1, 1],
      [2, 1],
      [1, 2],
      [2, 5],
      [5, 2],
    ];
    await i18n.changeLanguage('pl');
    for (const [on, off] of cases) {
      const expected = catalogText('pl', 'medications.scheduleSummary.cycle', {
        on: catalogText(
          'pl',
          `medications.scheduleSummary.cycleOn_${PL_FORM[on]}`,
          {
            count: on,
          }
        ),
        off: catalogText(
          'pl',
          `medications.scheduleSummary.cycleOff_${PL_FORM[off]}`,
          {
            count: off,
          }
        ),
      });
      const onText = i18n.t('medications.scheduleSummary.cycleOn', {
        defaultValue: '{{count}} days on',
        count: on,
      });
      const offText = i18n.t('medications.scheduleSummary.cycleOff', {
        defaultValue: '{{count}} days off',
        count: off,
      });
      const combined = i18n.t('medications.scheduleSummary.cycle', {
        defaultValue: '{{on}}, {{off}}',
        on: onText,
        off: offText,
      });
      expect(combined).toBe(expected);
    }
  });
});

describe('baby development content (weeks 4-40)', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  test('every week 4-40 reads its PL comparison/baby/mom from the catalog', async () => {
    await i18n.changeLanguage('pl');
    for (let w = 4; w <= 40; w++) {
      expect(localizeBabyWeek(w, i18n.t)).toEqual({
        comparison: catalogText('pl', `pregnancy.babyDev.w${w}.comparison`),
        baby: catalogText('pl', `pregnancy.babyDev.w${w}.baby`),
        mom: catalogText('pl', `pregnancy.babyDev.w${w}.mom`),
      });
    }
  });

  test('out-of-range week returns null', () => {
    expect(localizeBabyWeek(3, i18n.t)).toBeNull();
    expect(localizeBabyWeek(41, i18n.t)).toBeNull();
  });

  test('fractional length uses locale decimal separator', async () => {
    await i18n.changeLanguage('en');
    expect(formatBabyLength(1.6)).toBe('1.6 cm');
    await i18n.changeLanguage('pl');
    expect(formatBabyLength(1.6)).toBe('1,6 cm');
  });
});

describe('pregnancy safety content', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  test('every FOOD_SAFETY and MED_SAFETY item has EN and PL name/note (PL != EN)', async () => {
    await i18n.changeLanguage('en');
    const lists: [typeof FOOD_SAFETY, 'food' | 'med'][] = [
      [FOOD_SAFETY, 'food'],
      [MED_SAFETY, 'med'],
    ];
    const enSnapshot: { name: string; note: string }[] = [];
    for (const [list, group] of lists) {
      for (const item of list) {
        const name = localizeSafetyName(item, group, i18n.t);
        const note = localizeSafetyNote(item, group, i18n.t);
        expect(item.key).toBeTruthy();
        expect(name.length).toBeGreaterThan(0);
        expect(note.length).toBeGreaterThan(0);
        enSnapshot.push({ name, note });
      }
    }
    await i18n.changeLanguage('pl');
    let i = 0;
    for (const [list, group] of lists) {
      for (const item of list) {
        const name = localizeSafetyName(item, group, i18n.t);
        const note = localizeSafetyNote(item, group, i18n.t);
        expect(name.length).toBeGreaterThan(0);
        expect(note.length).toBeGreaterThan(0);
        // PL must not fall through to raw English app-owned copy. Some drug
        // names are internationally recognized brands (Ibuprofen (Advil)) and
        // legitimately stay identical; the app-owned note must always differ.
        expect(note).not.toBe(enSnapshot[i].note);
        i++;
      }
    }
  });

  test('canonical EN search resolves the exact controlled keys', async () => {
    const salmonKeys = lookupSafetyLocalized(
      'salmon',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(salmonKeys).toContain('cooked_salmon');
    const rawFishKeys = lookupSafetyLocalized(
      'raw fish',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(rawFishKeys).toContain('sushi_raw');
    const softCheeseKeys = lookupSafetyLocalized(
      'soft cheese',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(softCheeseKeys).toContain('soft_cheese_unpasteurized');
  });

  test('Polish search resolves the exact controlled keys (łosoś, ser, paracetamol)', async () => {
    await i18n.changeLanguage('pl');
    const lososKeys = lookupSafetyLocalized(
      'łosoś',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(lososKeys).toContain('cooked_salmon');
    const serKeys = lookupSafetyLocalized(
      'ser miękki',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(serKeys).toContain('soft_cheese_unpasteurized');
    const paracetamolKeys = lookupSafetyLocalized(
      'paracetamol',
      MED_SAFETY,
      'med',
      i18n.t
    ).map((i) => i.key);
    expect(paracetamolKeys).toContain('acetaminophen');
    // 'surowa ryba' must resolve to sushi_raw, NOT undercooked_meat.
    const surowaRyba = lookupSafetyLocalized(
      'surowa ryba',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(surowaRyba).toContain('sushi_raw');
    expect(surowaRyba).not.toContain('undercooked_meat');
    // 'nimesulid' must NOT resolve to ibuprofen (it is a different drug).
    const nimesulidKeys = lookupSafetyLocalized(
      'nimesulid',
      MED_SAFETY,
      'med',
      i18n.t
    ).map((i) => i.key);
    expect(nimesulidKeys).not.toContain('ibuprofen');
  });

  test("Polish alias 'makrela królewska' resolves to swordfish", async () => {
    await i18n.changeLanguage('pl');
    expect(
      lookupSafetyLocalized(
        'makrela królewska',
        FOOD_SAFETY,
        'food',
        i18n.t
      ).map((i) => i.key)
    ).toContain('swordfish');
  });

  test('longer natural Polish queries resolve precise controlled keys', async () => {
    await i18n.changeLanguage('pl');
    const rawQuery = lookupSafetyLocalized(
      'czy mogę jeść surową rybę',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(rawQuery).toContain('sushi_raw');
    expect(rawQuery).not.toContain('undercooked_meat');
    const ibuQuery = lookupSafetyLocalized(
      'czy ibuprofen jest bezpieczny',
      MED_SAFETY,
      'med',
      i18n.t
    ).map((i) => i.key);
    expect(ibuQuery).toContain('ibuprofen');
    const softCheeseQuery = lookupSafetyLocalized(
      'mam ser miękki niepasteryzowany',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(softCheeseQuery).toContain('soft_cheese_unpasteurized');
  });

  test('broad category words do not imply any specific controlled item', async () => {
    await i18n.changeLanguage('pl');
    // 'ryba' must not imply cooked_salmon or sushi_raw from the generic word.
    const ryba = lookupSafetyLocalized('ryba', FOOD_SAFETY, 'food', i18n.t).map(
      (i) => i.key
    );
    expect(ryba).not.toContain('cooked_salmon');
    expect(ryba).not.toContain('sushi_raw');
    // 'ser' must not imply a specific cheese item (hard_cheese / soft_cheese).
    const ser = lookupSafetyLocalized('ser', FOOD_SAFETY, 'food', i18n.t).map(
      (i) => i.key
    );
    expect(ser).not.toContain('hard_cheese');
    expect(ser).not.toContain('soft_cheese_unpasteurized');
    // 'mięso' must not imply a specific meat item from the generic word.
    const mieso = lookupSafetyLocalized(
      'mięso',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(mieso).not.toContain('undercooked_meat');
    expect(mieso).not.toContain('deli_meat_cold');
  });

  test('precise Polish queries resolve their exact controlled keys (positive and negative)', async () => {
    await i18n.changeLanguage('pl');
    const twardy = lookupSafetyLocalized(
      'ser twardy',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(twardy).toContain('hard_cheese');
    expect(twardy).not.toContain('soft_cheese_unpasteurized');
    const miekkie = lookupSafetyLocalized(
      'ser miękki',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(miekkie).toContain('soft_cheese_unpasteurized');
    expect(miekkie).not.toContain('hard_cheese');
    const surowaRyba = lookupSafetyLocalized(
      'surowa ryba',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(surowaRyba).toContain('sushi_raw');
    expect(surowaRyba).not.toContain('undercooked_meat');
    const niedogotowane = lookupSafetyLocalized(
      'niedogotowane mięso',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(niedogotowane).toContain('undercooked_meat');
    const losos = lookupSafetyLocalized(
      'łosoś',
      FOOD_SAFETY,
      'food',
      i18n.t
    ).map((i) => i.key);
    expect(losos).toContain('cooked_salmon');
  });

  test('brand aliases work (Tylenol, Advil, Benadryl)', async () => {
    expect(
      lookupSafetyLocalized('Tylenol', MED_SAFETY, 'med', i18n.t).length
    ).toBeGreaterThan(0);
    expect(
      lookupSafetyLocalized('Advil', MED_SAFETY, 'med', i18n.t).length
    ).toBeGreaterThan(0);
    expect(
      lookupSafetyLocalized('Benadryl', MED_SAFETY, 'med', i18n.t).length
    ).toBeGreaterThan(0);
  });
});
