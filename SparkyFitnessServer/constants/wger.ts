// Ids from wger's /api/v2/language/. Keys follow the app's locale registry
// codes; a locale with no wger language (hu, lv, yue-Hant) is left out and
// falls back to English, then to any translation the exercise has.
export const WGER_LANGUAGE_MAP: Record<string, number> = {
  de: 1,
  en: 2,
  es: 4,
  fr: 12,
  it: 13,
  pl: 14,
  nl: 6,
  ru: 5,
  tr: 16,
  'nb-NO': 11,
  'pt-BR': 7,
  'zh-Hans': 24,
  'zh-Hant': 24,
};
