import fs from 'fs';
import path from 'path';
import {
  getDateLocale,
  getLanguageDisplayName,
  getSupportedLanguages,
  matchesLanguageQuery,
} from '@/utils/languageUtils';

describe('getDateLocale', () => {
  it.each([
    ['bg', 'bg'],
    ['cs', 'cs'],
    ['de', 'de'],
    ['pt-BR', 'pt-BR'],
    ['vi', 'vi'],
    ['zh-Hans', 'zh-CN'],
  ])('maps %s to the matching date-fns locale', (language, expectedCode) => {
    expect(getDateLocale(language).code).toBe(expectedCode);
  });

  it('falls back to English for an unsupported locale', () => {
    expect(getDateLocale('unsupported').code).toBe('en-US');
  });
});

describe('language menu', () => {
  it('names Bulgarian and Vietnamese in their own language (#4021)', () => {
    expect(getSupportedLanguages()).toEqual(
      expect.arrayContaining(['bg', 'vi'])
    );
    expect(getLanguageDisplayName('bg')).toBe('Български');
    expect(getLanguageDisplayName('vi')).toBe('Tiếng Việt');
  });

  // A language translated on Weblate and synced into public/locales is not
  // selectable until it is listed here (#4021). Fails when a well-translated
  // locale is missing from the menu; almost-empty ones are rightly left out.
  it('offers every locale that has a real translation', () => {
    const localesDir = path.resolve(__dirname, '../../../public/locales');
    const countStrings = (value: unknown): number =>
      value !== null && typeof value === 'object'
        ? Object.values(value).reduce<number>(
            (sum, v) => sum + countStrings(v),
            0
          )
        : 1;
    const wellTranslated = fs.readdirSync(localesDir).filter((dir) => {
      const file = path.join(localesDir, dir, 'translation.json');
      return (
        fs.existsSync(file) &&
        countStrings(JSON.parse(fs.readFileSync(file, 'utf8'))) >= 1000
      );
    });

    expect(wellTranslated.length).toBeGreaterThan(20);
    expect(getSupportedLanguages()).toEqual(
      expect.arrayContaining(wellTranslated)
    );
  });

  it('matches native names, English names, and language codes when searching', () => {
    expect(matchesLanguageQuery('bg', 'bulg')).toBe(true);
    expect(matchesLanguageQuery('bg', 'Българ')).toBe(true);
    expect(matchesLanguageQuery('bg', 'bg')).toBe(true);
    expect(matchesLanguageQuery('vi', 'vietnamese')).toBe(true);
    expect(matchesLanguageQuery('vi', 'tiếng')).toBe(true);
    expect(matchesLanguageQuery('zh-Hans', 'chinese')).toBe(true);
    expect(matchesLanguageQuery('vi', 'french')).toBe(false);
  });

  it('includes all public/locales directories including stub locales', () => {
    expect(getSupportedLanguages()).toEqual(
      expect.arrayContaining(['el', 'fa', 'guz', 'hr', 'sr'])
    );
    expect(matchesLanguageQuery('el', 'greek')).toBe(true);
    expect(matchesLanguageQuery('fa', 'persian')).toBe(true);
    expect(matchesLanguageQuery('guz', 'gusii')).toBe(true);
    expect(matchesLanguageQuery('hr', 'croatian')).toBe(true);
    expect(matchesLanguageQuery('sr', 'serbian')).toBe(true);
  });
});
