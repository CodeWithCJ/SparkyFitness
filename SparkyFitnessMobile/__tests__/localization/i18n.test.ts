import { getLocales } from 'expo-localization';

jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [
    {
      languageCode: 'en',
      languageTag: 'en-US',
      regionCode: 'US',
      textDirection: 'ltr',
    },
  ]),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(() => Promise.resolve()),
}));

import {
  normalizeLanguage,
  getDeviceLanguage,
  SUPPORTED_LANGUAGES,
} from '../../src/localization/i18n';
import registry from '../../src/localization/localeRegistry.json';
import { catalogText } from '../helpers/catalogText';

describe('normalizeLanguage', () => {
  it('maps Polish tags to pl', () => {
    expect(normalizeLanguage('pl')).toBe('pl');
    expect(normalizeLanguage('pl-PL')).toBe('pl');
    expect(normalizeLanguage('PL')).toBe('pl');
  });

  it('maps Spanish tags to es', () => {
    expect(normalizeLanguage('es')).toBe('es');
    expect(normalizeLanguage('es-ES')).toBe('es');
    expect(normalizeLanguage('ES')).toBe('es');
  });

  it('maps Swedish tags to sv', () => {
    expect(normalizeLanguage('sv')).toBe('sv');
    expect(normalizeLanguage('sv-SE')).toBe('sv');
    expect(normalizeLanguage('SV')).toBe('sv');
  });

  it('maps everything else to en', () => {
    expect(normalizeLanguage('en')).toBe('en');
    expect(normalizeLanguage('xx')).toBe('en');
    expect(normalizeLanguage(null)).toBe('en');
    expect(normalizeLanguage(undefined)).toBe('en');
  });
});

describe('getDeviceLanguage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns pl for Polish locale', () => {
    (getLocales as jest.Mock).mockReturnValue([
      {
        languageCode: 'pl',
        languageTag: 'pl-PL',
        regionCode: 'PL',
        textDirection: 'ltr',
      },
    ]);
    expect(getDeviceLanguage()).toBe('pl');
  });

  it('returns es for Spanish locale', () => {
    (getLocales as jest.Mock).mockReturnValue([
      {
        languageCode: 'es',
        languageTag: 'es-ES',
        regionCode: 'ES',
        textDirection: 'ltr',
      },
    ]);
    expect(getDeviceLanguage()).toBe('es');
  });

  it('returns en for English locale', () => {
    (getLocales as jest.Mock).mockReturnValue([
      {
        languageCode: 'en',
        languageTag: 'en-US',
        regionCode: 'US',
        textDirection: 'ltr',
      },
    ]);
    expect(getDeviceLanguage()).toBe('en');
  });

  it('returns sv for Swedish locale (sv-SE)', () => {
    (getLocales as jest.Mock).mockReturnValue([
      {
        languageCode: 'sv',
        languageTag: 'sv-SE',
        regionCode: 'SE',
        textDirection: 'ltr',
      },
    ]);
    expect(getDeviceLanguage()).toBe('sv');
  });

  it('returns en for unsupported device locale (xx-XX)', () => {
    (getLocales as jest.Mock).mockReturnValue([
      {
        languageCode: 'xx',
        languageTag: 'xx-XX',
        regionCode: 'XX',
        textDirection: 'ltr',
      },
    ]);
    expect(getDeviceLanguage()).toBe('en');
  });

  it('maps pl-PL to pl (region suffix is not required)', () => {
    (getLocales as jest.Mock).mockReturnValue([
      {
        languageCode: 'pl-PL',
        languageTag: 'pl-PL',
        regionCode: 'PL',
        textDirection: 'ltr',
      },
    ]);
    expect(getDeviceLanguage()).toBe('pl');
  });
});

describe('SUPPORTED_LANGUAGES', () => {
  it('lists every shipped locale in registry order', () => {
    expect(SUPPORTED_LANGUAGES).toEqual(Object.keys(registry.locales));
  });
});

describe('representative PR3 strings', () => {
  it('renders the language settings, shell and save strings in English', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');

      expect(i18n.t('settings.language.title')).toBe('Language');
      expect(i18n.t('settings.language.system')).toBe('System');
      expect(i18n.t('settings.language.english')).toBe('English');
      expect(i18n.t('settings.language.polish')).toBe('Polski');
      expect(i18n.t('settings.language.pickerHint')).toBe(
        'Opens language selection menu'
      );
      expect(i18n.t('settings.app')).toBe('App Settings');
      expect(i18n.t('navigation.settings')).toBe('Settings');
      expect(i18n.t('common.save')).toBe('Save');
      expect(i18n.t('common.saving')).toBe('Saving…');
    });
  });

  it('renders the language settings, shell and save strings in Polish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');

      expect(i18n.t('settings.language.title')).toBe(
        catalogText('pl', 'settings.language.title')
      );
      expect(i18n.t('settings.language.system')).toBe(
        catalogText('pl', 'settings.language.system')
      );
      expect(i18n.t('settings.language.english')).toBe('English');
      expect(i18n.t('settings.language.polish')).toBe('Polski');
      expect(i18n.t('settings.language.pickerHint')).toBe(
        catalogText('pl', 'settings.language.pickerHint')
      );
      expect(i18n.t('settings.app')).toBe(catalogText('pl', 'settings.app'));
      expect(i18n.t('navigation.settings')).toBe(
        catalogText('pl', 'navigation.settings')
      );
      expect(i18n.t('common.save')).toBe(catalogText('pl', 'common.save'));
      expect(i18n.t('common.saving')).toBe(catalogText('pl', 'common.saving'));
    });
  });

  it('renders the language settings, shell and save strings in Spanish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('es');

      expect(i18n.t('settings.language.title')).toBe(
        catalogText('es', 'settings.language.title')
      );
      expect(i18n.t('settings.language.system')).toBe(
        catalogText('es', 'settings.language.system')
      );
      expect(i18n.t('settings.language.english')).toBe('English');
      expect(i18n.t('settings.language.polish')).toBe('Polski');
      expect(i18n.t('settings.language.spanish')).toBe('Español');
      expect(i18n.t('settings.language.pickerHint')).toBe(
        catalogText('es', 'settings.language.pickerHint')
      );
      expect(i18n.t('settings.app')).toBe(catalogText('es', 'settings.app'));
      expect(i18n.t('navigation.settings')).toBe(
        catalogText('es', 'navigation.settings')
      );
      expect(i18n.t('common.save')).toBe(catalogText('es', 'common.save'));
      expect(i18n.t('common.saving')).toBe(catalogText('es', 'common.saving'));
    });
  });

  it('keeps the endonym Polski in the English catalog', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      expect(i18n.t('settings.language.polish')).toBe('Polski');
    });
  });
});

describe('English fallback contract', () => {
  it('resolves a Polish key that exists to Polish text', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      expect(i18n.t('settings.language.title')).toBe(
        catalogText('pl', 'settings.language.title')
      );
    });
  });

  it('falls back to English when a Polish translation is empty', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      i18n.addResource(
        'en',
        'translation',
        'emptyFallbackProbe',
        'New feature'
      );
      i18n.addResource('pl', 'translation', 'emptyFallbackProbe', '');
      expect(i18n.t('emptyFallbackProbe')).toBe('New feature');
    });
  });

  it('falls back to the English resource when a Polish key is missing', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      // The probe key exists only in the en resource; with fallbackLng 'en' the
      // pl lookup must resolve to the English value instead of the raw key.
      i18n.addResource(
        'en',
        'translation',
        'fallbackProbeKey',
        'English fallback text'
      );
      expect(i18n.t('fallbackProbeKey')).toBe('English fallback text');
    });
  });

  it('uses the explicit fallback string when the resource is missing entirely', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      expect(i18n.t('no.such.key', 'Fallback label')).toBe('Fallback label');
      expect(i18n.t('no.such.key', { defaultValue: 'Fallback label' })).toBe(
        'Fallback label'
      );
    });
  });

  it('never leaks a raw translation key into the UI', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      expect(i18n.t('missing.key.with.fallback', 'Readable text')).toBe(
        'Readable text'
      );
      await i18n.changeLanguage('pl');
      // Missing in pl AND en → explicit fallback still wins.
      expect(i18n.t('missing.key.with.fallback', 'Readable text')).toBe(
        'Readable text'
      );
    });
  });

  it('interpolates the explicit fallback template', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      expect(
        i18n.t('example.greeting', {
          name: 'Kamil',
          defaultValue: 'Hello, {{name}}',
        })
      ).toBe('Hello, Kamil');
    });
  });
});

describe('initializeI18n error resilience', () => {
  it('falls back to English when the requested language init fails', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      const initSpy = jest.spyOn(i18n, 'init');
      initSpy.mockRejectedValueOnce(new Error('pl init failed'));

      const result = await initializeI18n('pl');

      expect(result).toBeUndefined();
      expect(i18n.isInitialized).toBe(true);
      expect(i18n.resolvedLanguage).toBe('en');
      expect(i18n.t('settings.language.title', 'Language')).toBe('Language');
      initSpy.mockRestore();
    });
  });

  it('keeps the session retryable when the English fallback also fails', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      const initSpy = jest.spyOn(i18n, 'init');
      initSpy
        .mockRejectedValueOnce(new Error('pl init failed'))
        .mockRejectedValueOnce(new Error('en init failed'));

      // Both the primary and the fallback init fail; the call still completes
      // (resilient contract) without initializing the instance.
      await expect(initializeI18n('pl')).resolves.toBeUndefined();
      expect(i18n.isInitialized).toBeFalsy();

      // The cached failed promise must be cleared: the second call retries and
      // a successful attempt initializes the instance.
      initSpy.mockRestore();
      await expect(initializeI18n('pl')).resolves.toBeUndefined();
      expect(i18n.isInitialized).toBe(true);
      expect(i18n.resolvedLanguage).toBe('pl');
      initSpy.mockRestore();
    });
  });
});

describe('initializeI18n idempotency', () => {
  it('multiple calls do not initialize i18n instance twice', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        initializeI18n,
        default: i18n,
      } = require('../../src/localization/i18n');
      const initSpy = jest.spyOn(i18n, 'init');

      await initializeI18n('en');
      await initializeI18n('en');

      expect(initSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('parallel calls return the same in-flight initialization', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        initializeI18n,
        default: i18n,
      } = require('../../src/localization/i18n');
      const initSpy = jest.spyOn(i18n, 'init');

      await Promise.all([initializeI18n('en'), initializeI18n('en')]);

      expect(initSpy).toHaveBeenCalledTimes(1);
    });
  });
});

describe('ImportHistory pluralization', () => {
  it('uses singular and plural English forms for day counters', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      const progress = (count: number) =>
        i18n.t('importHistory.progress.ofDays', {
          defaultValue: 'of {{formattedCount}} days',
          count,
          formattedCount: String(count),
        });
      const imported = (count: number) =>
        i18n.t('importHistory.done.daysImported', {
          defaultValue: '{{formattedCount}} days imported',
          count,
          formattedCount: String(count),
        });
      expect(progress(1)).toBe('of 1 day');
      expect(progress(2)).toBe('of 2 days');
      expect(imported(1)).toBe('1 day imported');
      expect(imported(12)).toBe('12 days imported');
    });
  });

  it('uses Polish one/few/many forms for representative day counts', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      const progress = (count: number) =>
        i18n.t('importHistory.progress.ofDays', {
          defaultValue: 'of {{formattedCount}} days',
          count,
          formattedCount: String(count),
        });
      const imported = (count: number) =>
        i18n.t('importHistory.done.daysImported', {
          defaultValue: '{{formattedCount}} days imported',
          count,
          formattedCount: String(count),
        });
      const forms = [
        [0, 'many'],
        [1, 'one'],
        [2, 'few'],
        [5, 'many'],
        [12, 'many'],
        [22, 'few'],
        [25, 'many'],
      ] as const;
      for (const [count, form] of forms) {
        expect(progress(count)).toBe(
          catalogText('pl', `importHistory.progress.ofDays_${form}`, {
            formattedCount: count,
          })
        );
        expect(imported(count)).toBe(
          catalogText('pl', `importHistory.done.daysImported_${form}`, {
            formattedCount: count,
          })
        );
      }
    });
  });

  it('uses Spanish one/other forms for representative day counts', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('es');
      const progress = (count: number) =>
        i18n.t('importHistory.progress.ofDays', {
          defaultValue: 'of {{formattedCount}} days',
          count,
          formattedCount: String(count),
        });
      const imported = (count: number) =>
        i18n.t('importHistory.done.daysImported', {
          defaultValue: '{{formattedCount}} days imported',
          count,
          formattedCount: String(count),
        });
      expect(progress(1)).toBe(
        catalogText('es', 'importHistory.progress.ofDays_one', {
          formattedCount: 1,
        })
      );
      expect(progress(2)).toBe(
        catalogText('es', 'importHistory.progress.ofDays_other', {
          formattedCount: 2,
        })
      );
      expect(imported(1)).toBe(
        catalogText('es', 'importHistory.done.daysImported_one', {
          formattedCount: 1,
        })
      );
      expect(imported(12)).toBe(
        catalogText('es', 'importHistory.done.daysImported_other', {
          formattedCount: 12,
        })
      );
    });
  });
});

describe('controlled glycemic index translations', () => {
  it('resolves all GI enum labels in English, Polish and Spanish from the catalogs', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      const keys = [
        ['nutrients.glycemicIndexNone', 'None'],
        ['nutrients.glycemicIndexVeryLow', 'Very Low'],
        ['nutrients.glycemicIndexLow', 'Low'],
        ['nutrients.glycemicIndexMedium', 'Medium'],
        ['nutrients.glycemicIndexHigh', 'High'],
        ['nutrients.glycemicIndexVeryHigh', 'Very High'],
      ] as const;
      for (const [key, fallback] of keys) {
        expect(i18n.t(key, { defaultValue: fallback })).toBe(fallback);
      }
      for (const language of ['pl', 'es'] as const) {
        await i18n.changeLanguage(language);
        for (const [key, fallback] of keys) {
          expect(i18n.t(key, { defaultValue: fallback })).toBe(
            catalogText(language, key)
          );
        }
      }
    });
  });
});

describe('ImportHistory pluralization matrix', () => {
  it.each([0, 1, 2, 5, 12, 22, 25])(
    'resolves Polish daysImported for count %s',
    async (count) => {
      await jest.isolateModulesAsync(async () => {
        const {
          default: i18n,
          initializeI18n,
        } = require('../../src/localization/i18n');
        await initializeI18n('pl');
        const result = i18n.t('importHistory.done.daysImported', {
          defaultValue: '{{formattedCount}} days imported',
          count,
          formattedCount: String(count),
        });
        const form =
          count === 1 ? 'one' : [2, 22].includes(count) ? 'few' : 'many';
        expect(result).toBe(
          catalogText('pl', `importHistory.done.daysImported_${form}`, {
            formattedCount: count,
          })
        );
      });
    }
  );
});

describe('ImportHistory plural fallback contract', () => {
  it('keeps English fallback grammatically correct when plural resources are missing', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      expect(
        i18n.t('missing.importHistory.ofDays', {
          defaultValue: 'of {{formattedCount}} days',
          defaultValue_one: 'of {{formattedCount}} day',
          defaultValue_other: 'of {{formattedCount}} days',
          count: 1,
          formattedCount: '1',
        })
      ).toBe('of 1 day');
      expect(
        i18n.t('missing.importHistory.ofDays', {
          defaultValue: 'of {{formattedCount}} days',
          defaultValue_one: 'of {{formattedCount}} day',
          defaultValue_other: 'of {{formattedCount}} days',
          count: 2,
          formattedCount: '2',
        })
      ).toBe('of 2 days');
      expect(
        i18n.t('missing.importHistory.daysImported', {
          defaultValue: '{{formattedCount}} days imported',
          defaultValue_one: '{{formattedCount}} day imported',
          defaultValue_other: '{{formattedCount}} days imported',
          count: 1,
          formattedCount: '1',
        })
      ).toBe('1 day imported');
      expect(
        i18n.t('missing.importHistory.daysImported', {
          defaultValue: '{{formattedCount}} days imported',
          defaultValue_one: '{{formattedCount}} day imported',
          defaultValue_other: '{{formattedCount}} days imported',
          count: 12,
          formattedCount: '12',
        })
      ).toBe('12 days imported');
    });
  });

  it('resolves the Polish other category for decimal day counts', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      expect(
        i18n.t('importHistory.progress.ofDays', {
          defaultValue: 'of {{formattedCount}} days',
          defaultValue_one: 'of {{formattedCount}} day',
          defaultValue_other: 'of {{formattedCount}} days (default)',
          count: 1.2,
          formattedCount: '1,2',
        })
      ).toBe(
        catalogText('pl', 'importHistory.progress.ofDays_few', {
          formattedCount: '1,2',
        })
      );
      expect(
        i18n.t('importHistory.done.daysImported', {
          defaultValue: '{{formattedCount}} days imported',
          defaultValue_one: '{{formattedCount}} day imported',
          defaultValue_other: '{{formattedCount}} days imported (default)',
          count: 1.2,
          formattedCount: '1,2',
        })
      ).toBe(
        catalogText('pl', 'importHistory.done.daysImported_few', {
          formattedCount: '1,2',
        })
      );
    });
  });
});

describe('FoodEntryAdd localization', () => {
  it('resolves serving and meal yield plurals in English, Polish and Spanish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      expect(
        i18n.t('foodEntryAdd.labels.serving', {
          defaultValue: 'serving',
          count: 1,
        })
      ).toBe('serving');
      expect(
        i18n.t('foodEntryAdd.labels.serving', {
          defaultValue: 'serving',
          count: 2,
        })
      ).toBe('servings');
      expect(
        i18n.t('foodEntryAdd.labels.mealMakes', {
          defaultValue: 'meal makes {{formattedCount}} serving',
          defaultValue_one: 'meal makes {{formattedCount}} serving',
          defaultValue_other: 'meal makes {{formattedCount}} servings',
          count: 1,
          formattedCount: '1',
        })
      ).toBe('meal makes 1 serving');
      expect(
        i18n.t('foodEntryAdd.labels.mealMakes', {
          defaultValue: 'meal makes {{formattedCount}} serving',
          defaultValue_one: 'meal makes {{formattedCount}} serving',
          defaultValue_other: 'meal makes {{formattedCount}} servings',
          count: 2,
          formattedCount: '2',
        })
      ).toBe('meal makes 2 servings');
      await i18n.changeLanguage('pl');
      expect(
        i18n.t('foodEntryAdd.labels.serving', {
          defaultValue: 'serving',
          count: 1,
        })
      ).toBe(catalogText('pl', 'foodEntryAdd.labels.serving_one'));
      expect(
        i18n.t('foodEntryAdd.labels.serving', {
          defaultValue: 'serving',
          count: 2,
        })
      ).toBe(catalogText('pl', 'foodEntryAdd.labels.serving_few'));
      expect(
        i18n.t('foodEntryAdd.labels.serving', {
          defaultValue: 'serving',
          count: 5,
        })
      ).toBe(catalogText('pl', 'foodEntryAdd.labels.serving_many'));
      expect(
        i18n.t('foodEntryAdd.labels.mealMakes', {
          defaultValue: 'meal makes {{formattedCount}} serving',
          defaultValue_one: 'meal makes {{formattedCount}} serving',
          defaultValue_other: 'meal makes {{formattedCount}} servings',
          count: 1,
          formattedCount: '1',
        })
      ).toBe(
        catalogText('pl', 'foodEntryAdd.labels.mealMakes_one', {
          formattedCount: '1',
        })
      );
      expect(
        i18n.t('foodEntryAdd.labels.mealMakes', {
          defaultValue: 'meal makes {{formattedCount}} serving',
          defaultValue_one: 'meal makes {{formattedCount}} serving',
          defaultValue_other: 'meal makes {{formattedCount}} servings',
          count: 2,
          formattedCount: '2',
        })
      ).toBe(
        catalogText('pl', 'foodEntryAdd.labels.mealMakes_few', {
          formattedCount: '2',
        })
      );
      expect(
        i18n.t('foodEntryAdd.labels.mealMakes', {
          defaultValue: 'meal makes {{formattedCount}} serving',
          defaultValue_one: 'meal makes {{formattedCount}} serving',
          defaultValue_other: 'meal makes {{formattedCount}} servings',
          count: 5,
          formattedCount: '5',
        })
      ).toBe(
        catalogText('pl', 'foodEntryAdd.labels.mealMakes_many', {
          formattedCount: '5',
        })
      );
      await i18n.changeLanguage('es');
      expect(
        i18n.t('foodEntryAdd.labels.serving', {
          defaultValue: 'serving',
          count: 1,
        })
      ).toBe(catalogText('es', 'foodEntryAdd.labels.serving_one'));
      expect(
        i18n.t('foodEntryAdd.labels.serving', {
          defaultValue: 'serving',
          count: 2,
        })
      ).toBe(catalogText('es', 'foodEntryAdd.labels.serving_other'));
      expect(
        i18n.t('foodEntryAdd.labels.mealMakes', {
          defaultValue: 'meal makes {{formattedCount}} serving',
          defaultValue_one: 'meal makes {{formattedCount}} serving',
          defaultValue_other: 'meal makes {{formattedCount}} servings',
          count: 1,
          formattedCount: '1',
        })
      ).toBe(
        catalogText('es', 'foodEntryAdd.labels.mealMakes_one', {
          formattedCount: '1',
        })
      );
      expect(
        i18n.t('foodEntryAdd.labels.mealMakes', {
          defaultValue: 'meal makes {{formattedCount}} serving',
          defaultValue_one: 'meal makes {{formattedCount}} serving',
          defaultValue_other: 'meal makes {{formattedCount}} servings',
          count: 2,
          formattedCount: '2',
        })
      ).toBe(
        catalogText('es', 'foodEntryAdd.labels.mealMakes_other', {
          formattedCount: '2',
        })
      );
    });
  });
});

describe('ExerciseSearch localization', () => {
  it('resolves exercise search copy and ownership filter labels in English, Polish and Spanish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      expect(
        i18n.t('exerciseSearch.tabs.search', { defaultValue: 'Search' })
      ).toBe('Search');
      expect(
        i18n.t('exerciseSearch.actions.clearSearch', {
          defaultValue: 'Clear search',
        })
      ).toBe('Clear search');
      expect(
        i18n.t('exerciseSearch.filter.emptyTitle', {
          defaultValue: 'No {{noun}} in {{filter}}',
          noun: 'exercises',
          filter: 'Mine',
        })
      ).toBe('No exercises in Mine');
      expect(
        i18n.t('exerciseSearch.accessibility.provider', {
          defaultValue: 'Exercise provider {{provider}}',
          provider: 'Wger',
        })
      ).toBe('Exercise provider Wger');
      await i18n.changeLanguage('pl');
      expect(
        i18n.t('exerciseSearch.tabs.search', { defaultValue: 'Search' })
      ).toBe(catalogText('pl', 'exerciseSearch.tabs.search'));
      expect(
        i18n.t('exerciseSearch.actions.clearSearch', {
          defaultValue: 'Clear search',
        })
      ).toBe(catalogText('pl', 'exerciseSearch.actions.clearSearch'));
      expect(
        i18n.t('exerciseSearch.filter.emptyTitle', {
          defaultValue: 'No {{noun}} in {{filter}}',
          noun: catalogText('pl', 'exerciseSearch.filter.noun'),
          filter: catalogText('pl', 'ownership.mine'),
        })
      ).toBe(
        catalogText('pl', 'exerciseSearch.filter.emptyTitle', {
          noun: catalogText('pl', 'exerciseSearch.filter.noun'),
          filter: catalogText('pl', 'ownership.mine'),
        })
      );
      expect(
        i18n.t('exerciseSearch.accessibility.provider', {
          defaultValue: 'Exercise provider {{provider}}',
          provider: 'Wger',
        })
      ).toBe(
        catalogText('pl', 'exerciseSearch.accessibility.provider', {
          provider: 'Wger',
        })
      );
      await i18n.changeLanguage('es');
      expect(
        i18n.t('exerciseSearch.tabs.search', { defaultValue: 'Search' })
      ).toBe(catalogText('es', 'exerciseSearch.tabs.search'));
      expect(
        i18n.t('exerciseSearch.actions.clearSearch', {
          defaultValue: 'Clear search',
        })
      ).toBe(catalogText('es', 'exerciseSearch.actions.clearSearch'));
      expect(
        i18n.t('exerciseSearch.filter.emptyTitle', {
          defaultValue: 'No {{noun}} in {{filter}}',
          noun: catalogText('es', 'exerciseSearch.filter.noun'),
          filter: catalogText('es', 'ownership.mine'),
        })
      ).toBe(
        catalogText('es', 'exerciseSearch.filter.emptyTitle', {
          noun: catalogText('es', 'exerciseSearch.filter.noun'),
          filter: catalogText('es', 'ownership.mine'),
        })
      );
      expect(
        i18n.t('exerciseSearch.accessibility.provider', {
          defaultValue: 'Exercise provider {{provider}}',
          provider: 'Wger',
        })
      ).toBe(
        catalogText('es', 'exerciseSearch.accessibility.provider', {
          provider: 'Wger',
        })
      );
    });
  });
});

describe('FoodSearch localization', () => {
  it('resolves food search copy and filter labels in English, Polish and Spanish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('en');
      expect(
        i18n.t('foodSearch.menu.newFood', { defaultValue: 'New Food' })
      ).toBe('New Food');
      expect(
        i18n.t('foodSearch.search.placeholder', {
          defaultValue: 'Search foods...',
        })
      ).toBe('Search foods...');
      expect(
        i18n.t('foodSearch.states.noFilteredFoods', {
          defaultValue: 'No foods in {{filter}}',
          filter: 'Mine',
        })
      ).toBe('No foods in Mine');
      await i18n.changeLanguage('pl');
      expect(
        i18n.t('foodSearch.menu.newFood', { defaultValue: 'New Food' })
      ).toBe(catalogText('pl', 'foodSearch.menu.newFood'));
      expect(
        i18n.t('foodSearch.search.placeholder', {
          defaultValue: 'Search foods...',
        })
      ).toBe(catalogText('pl', 'foodSearch.search.placeholder'));
      expect(
        i18n.t('foodSearch.states.noFilteredFoods', {
          defaultValue: 'No foods in {{filter}}',
          filter: catalogText('pl', 'ownership.mine'),
        })
      ).toBe(
        catalogText('pl', 'foodSearch.states.noFilteredFoods', {
          filter: catalogText('pl', 'ownership.mine'),
        })
      );
      await i18n.changeLanguage('es');
      expect(
        i18n.t('foodSearch.menu.newFood', { defaultValue: 'New Food' })
      ).toBe(catalogText('es', 'foodSearch.menu.newFood'));
      expect(
        i18n.t('foodSearch.search.placeholder', {
          defaultValue: 'Search foods...',
        })
      ).toBe(catalogText('es', 'foodSearch.search.placeholder'));
      expect(
        i18n.t('foodSearch.states.noFilteredFoods', {
          defaultValue: 'No foods in {{filter}}',
          filter: catalogText('es', 'ownership.mine'),
        })
      ).toBe(
        catalogText('es', 'foodSearch.states.noFilteredFoods', {
          filter: catalogText('es', 'ownership.mine'),
        })
      );
    });
  });
});

describe('EditBarcode localization', () => {
  it('resolves barcode confirmation, validation, and action copy in Polish and Spanish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      expect(i18n.t('editBarcode.title', { defaultValue: 'Barcode' })).toBe(
        catalogText('pl', 'editBarcode.title')
      );
      expect(
        i18n.t('editBarcode.confirm.inUseMessage', {
          defaultValue:
            'This barcode is already attached to "{{otherName}}". Attach it to "{{foodName}}" anyway?',
          otherName: 'A',
          foodName: 'B',
        })
      ).toBe(
        catalogText('pl', 'editBarcode.confirm.inUseMessage', {
          otherName: 'A',
          foodName: 'B',
        })
      );
      expect(
        i18n.t('editBarcode.errors.invalidFormat', {
          defaultValue: 'Barcode must be 8-14 digits.',
        })
      ).toContain('8');
      expect(
        i18n.t('editBarcode.actions.attach', { defaultValue: 'Attach' })
      ).toBe(catalogText('pl', 'editBarcode.actions.attach'));
      await i18n.changeLanguage('es');
      expect(i18n.t('editBarcode.title', { defaultValue: 'Barcode' })).toBe(
        catalogText('es', 'editBarcode.title')
      );
      expect(
        i18n.t('editBarcode.confirm.inUseMessage', {
          defaultValue:
            'This barcode is already attached to "{{otherName}}". Attach it to "{{foodName}}" anyway?',
          otherName: 'A',
          foodName: 'B',
        })
      ).toBe(
        catalogText('es', 'editBarcode.confirm.inUseMessage', {
          otherName: 'A',
          foodName: 'B',
        })
      );
      expect(
        i18n.t('editBarcode.errors.invalidFormat', {
          defaultValue: 'Barcode must be 8-14 digits.',
        })
      ).toContain('8');
      expect(
        i18n.t('editBarcode.actions.attach', { defaultValue: 'Attach' })
      ).toBe(catalogText('es', 'editBarcode.actions.attach'));
    });
  });
});

describe('WorkoutDetail localization', () => {
  it('resolves workout summary and editing copy in Polish and Spanish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      expect(
        i18n.t('workoutDetail.summary.exercise_one', {
          defaultValue: 'Exercise',
        })
      ).toBe(catalogText('pl', 'workoutDetail.summary.exercise_one'));
      expect(
        i18n.t('workoutDetail.summary.exercise_few', {
          defaultValue: 'Exercises',
        })
      ).toBe(catalogText('pl', 'workoutDetail.summary.exercise_few'));
      expect(
        i18n.t('workoutDetail.summary.exercise_many', {
          defaultValue: 'Exercises',
        })
      ).toBe(catalogText('pl', 'workoutDetail.summary.exercise_many'));
      expect(
        i18n.t('workoutDetail.labels.details', { defaultValue: 'Details' })
      ).toBe(catalogText('pl', 'workoutDetail.labels.details'));
      expect(
        i18n.t('workoutDetail.title.edit', { defaultValue: 'Edit Workout' })
      ).toBe(catalogText('pl', 'workoutDetail.title.edit'));
      await i18n.changeLanguage('es');
      expect(
        i18n.t('workoutDetail.summary.exercise_one', {
          defaultValue: 'Exercise',
        })
      ).toBe(catalogText('es', 'workoutDetail.summary.exercise_one'));
      expect(
        i18n.t('workoutDetail.summary.exercise_other', {
          defaultValue: 'Exercises',
        })
      ).toBe(catalogText('es', 'workoutDetail.summary.exercise_other'));
      expect(
        i18n.t('workoutDetail.labels.details', { defaultValue: 'Details' })
      ).toBe(catalogText('es', 'workoutDetail.labels.details'));
      expect(
        i18n.t('workoutDetail.title.edit', { defaultValue: 'Edit Workout' })
      ).toBe(catalogText('es', 'workoutDetail.title.edit'));
    });
  });
});

describe('ActivityDetail localization', () => {
  it('resolves activity detail statistics and editing copy in Polish and Spanish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      expect(
        i18n.t('activityDetail.stats.duration', { defaultValue: 'Duration' })
      ).toBe(catalogText('pl', 'activityDetail.stats.duration'));
      expect(
        i18n.t('activityDetail.stats.avgHeartRate', {
          defaultValue: 'Avg Heart Rate',
        })
      ).toBe(catalogText('pl', 'activityDetail.stats.avgHeartRate'));
      expect(
        i18n.t('activityDetail.labels.secondsShort', { defaultValue: 'Sec' })
      ).toBe(catalogText('pl', 'activityDetail.labels.secondsShort'));
      expect(
        i18n.t('activityDetail.accessibility.edit', {
          defaultValue: 'Edit activity',
        })
      ).toBe(catalogText('pl', 'activityDetail.accessibility.edit'));
      await i18n.changeLanguage('es');
      expect(
        i18n.t('activityDetail.stats.duration', { defaultValue: 'Duration' })
      ).toBe(catalogText('es', 'activityDetail.stats.duration'));
      expect(
        i18n.t('activityDetail.stats.avgHeartRate', {
          defaultValue: 'Avg Heart Rate',
        })
      ).toBe(catalogText('es', 'activityDetail.stats.avgHeartRate'));
      expect(
        i18n.t('activityDetail.labels.secondsShort', { defaultValue: 'Sec' })
      ).toBe(catalogText('es', 'activityDetail.labels.secondsShort'));
      expect(
        i18n.t('activityDetail.accessibility.edit', {
          defaultValue: 'Edit activity',
        })
      ).toBe(catalogText('es', 'activityDetail.accessibility.edit'));
    });
  });
});

describe('FoodSettings localization', () => {
  it('resolves food settings labels and descriptions in Polish and Spanish', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      expect(
        i18n.t('foodSettings.title', { defaultValue: 'Food Settings' })
      ).toBe(catalogText('pl', 'foodSettings.title'));
      expect(
        i18n.t('foodSettings.mealTypes.title', { defaultValue: 'Meal Types' })
      ).toBe(catalogText('pl', 'foodSettings.mealTypes.title'));
      expect(
        i18n.t('foodSettings.netCarbs.title', {
          defaultValue: 'Show Net Carbs',
        })
      ).toBe(catalogText('pl', 'foodSettings.netCarbs.title'));
      expect(
        i18n.t('foodSettings.barcode.retryTitle', {
          defaultValue: 'Retry with Open Food Facts',
        })
      ).toBe(catalogText('pl', 'foodSettings.barcode.retryTitle'));
      await i18n.changeLanguage('es');
      expect(
        i18n.t('foodSettings.title', { defaultValue: 'Food Settings' })
      ).toBe(catalogText('es', 'foodSettings.title'));
      expect(
        i18n.t('foodSettings.mealTypes.title', { defaultValue: 'Meal Types' })
      ).toBe(catalogText('es', 'foodSettings.mealTypes.title'));
      expect(
        i18n.t('foodSettings.netCarbs.title', {
          defaultValue: 'Show Net Carbs',
        })
      ).toBe(catalogText('es', 'foodSettings.netCarbs.title'));
      expect(
        i18n.t('foodSettings.barcode.retryTitle', {
          defaultValue: 'Retry with Open Food Facts',
        })
      ).toBe(catalogText('es', 'foodSettings.barcode.retryTitle'));
    });
  });
});

describe('WorkoutComplete localization', () => {
  it('resolves completion labels, RPE, and Polish and Spanish set plurals', async () => {
    await jest.isolateModulesAsync(async () => {
      const {
        default: i18n,
        initializeI18n,
      } = require('../../src/localization/i18n');
      await initializeI18n('pl');
      expect(
        i18n.t('workoutComplete.title', { defaultValue: 'Workout Complete' })
      ).toBe(catalogText('pl', 'workoutComplete.title'));
      expect(i18n.t('workoutComplete.rpe.hard', { defaultValue: 'Hard' })).toBe(
        catalogText('pl', 'workoutComplete.rpe.hard')
      );
      expect(
        i18n.t('workoutComplete.labels.sets', {
          defaultValue: '{{count}} sets',
          count: 1,
        })
      ).toBe(
        catalogText('pl', 'workoutComplete.labels.sets_one', { count: 1 })
      );
      expect(
        i18n.t('workoutComplete.actions.done', { defaultValue: 'Done' })
      ).toBe(catalogText('pl', 'workoutComplete.actions.done'));
      await i18n.changeLanguage('es');
      expect(
        i18n.t('workoutComplete.title', { defaultValue: 'Workout Complete' })
      ).toBe(catalogText('es', 'workoutComplete.title'));
      expect(i18n.t('workoutComplete.rpe.hard', { defaultValue: 'Hard' })).toBe(
        catalogText('es', 'workoutComplete.rpe.hard')
      );
      expect(
        i18n.t('workoutComplete.labels.sets', {
          defaultValue: '{{count}} sets',
          count: 1,
        })
      ).toBe(
        catalogText('es', 'workoutComplete.labels.sets_one', { count: 1 })
      );
      expect(
        i18n.t('workoutComplete.labels.sets', {
          defaultValue: '{{count}} sets',
          count: 2,
        })
      ).toBe(
        catalogText('es', 'workoutComplete.labels.sets_other', { count: 2 })
      );
      expect(
        i18n.t('workoutComplete.actions.done', { defaultValue: 'Done' })
      ).toBe(catalogText('es', 'workoutComplete.actions.done'));
    });
  });
});
