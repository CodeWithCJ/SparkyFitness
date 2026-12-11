import type { Locale } from 'date-fns';
import {
  ar,
  bg,
  ca,
  cs,
  da,
  de,
  el,
  enUS,
  es,
  faIR,
  fi,
  fr,
  he,
  hr,
  hu,
  id,
  it,
  ja,
  kk,
  ko,
  lv,
  nb,
  nl,
  pl,
  pt,
  ptBR,
  ro,
  ru,
  sk,
  sl,
  sr,
  sv,
  ta,
  te,
  tr,
  uk,
  vi,
  zhCN,
  zhHK,
  zhTW,
} from 'date-fns/locale';

const dateLocales: Record<string, Locale> = {
  ar,
  bg,
  ca,
  cs,
  da,
  de,
  el,
  en: enUS,
  es,
  fa: faIR,
  fi,
  fr,
  he,
  hr,
  hu,
  id,
  it,
  ja,
  kk,
  ko,
  lv,
  'nb-NO': nb,
  nl,
  pl,
  pt,
  'pt-BR': ptBR,
  ro,
  ru,
  sk,
  sl,
  sr,
  sv,
  ta,
  te,
  tr,
  uk,
  vi,
  'yue-Hant': zhHK,
  'zh-Hans': zhCN,
  'zh-Hant': zhTW,
};

export const getDateLocale = (language: string): Locale => {
  const baseLanguage = language.split('-')[0];
  return (
    dateLocales[language] ??
    (baseLanguage ? dateLocales[baseLanguage] : undefined) ??
    enUS
  );
};

const languageDisplayNames: Record<string, string> = {
  ar: 'العربية',
  bg: 'Български',
  ca: 'Català',
  cs: 'Čeština',
  da: 'Dansk',
  de: 'Deutsch',
  el: 'Ελληνικά',
  en: 'English',
  es: 'Español',
  fa: 'فارسی',
  fi: 'Suomi',
  fr: 'Français',
  guz: 'Ekegusii',
  he: 'עברית',
  hr: 'Hrvatski',
  hu: 'Magyar',
  id: 'Bahasa Indonesia',
  it: 'Italiano',
  ja: '日本語',
  kk: 'Қазақ тілі',
  ko: '한국어',
  lv: 'Latviešu',
  'nb-NO': 'Norsk bokmål',
  nl: 'Nederlands',
  pl: 'Polski',
  pt: 'Português',
  'pt-BR': 'Português (Brasil)',
  ro: 'Română',
  ru: 'Русский',
  sk: 'Slovenčina',
  sl: 'Slovenščina',
  sr: 'Српски',
  sv: 'Svenska',
  ta: 'தமிழ்',
  te: 'తెలుగు',
  tr: 'Türkçe',
  uk: 'Українська',
  vi: 'Tiếng Việt',
  'yue-Hant': '正體粵語',
  'zh-Hans': '简体中文',
  'zh-Hant': '正體中文',
};

const languageEnglishNames: Record<string, string> = {
  ar: 'Arabic',
  bg: 'Bulgarian',
  ca: 'Catalan',
  cs: 'Czech',
  da: 'Danish',
  de: 'German',
  el: 'Greek',
  en: 'English',
  es: 'Spanish',
  fa: 'Persian',
  fi: 'Finnish',
  fr: 'French',
  guz: 'Gusii',
  he: 'Hebrew',
  hr: 'Croatian',
  hu: 'Hungarian',
  id: 'Indonesian',
  it: 'Italian',
  ja: 'Japanese',
  kk: 'Kazakh',
  ko: 'Korean',
  lv: 'Latvian',
  'nb-NO': 'Norwegian Bokmal',
  nl: 'Dutch',
  pl: 'Polish',
  pt: 'Portuguese',
  'pt-BR': 'Portuguese (Brazil)',
  ro: 'Romanian',
  ru: 'Russian',
  sk: 'Slovak',
  sl: 'Slovenian',
  sr: 'Serbian',
  sv: 'Swedish',
  ta: 'Tamil',
  te: 'Telugu',
  tr: 'Turkish',
  uk: 'Ukrainian',
  vi: 'Vietnamese',
  'yue-Hant': 'Cantonese (Traditional)',
  'zh-Hans': 'Chinese (Simplified)',
  'zh-Hant': 'Chinese (Traditional)',
};

function resolveIntlLanguageName(
  langCode: string,
  displayLocale: string
): string | undefined {
  try {
    return (
      new Intl.DisplayNames([displayLocale], { type: 'language' }).of(
        langCode
      ) ?? undefined
    );
  } catch {
    return undefined;
  }
}

// Auto-populated by Vite from `public/locales/*/translation.json` so new
// Weblate locales appear automatically without manual edits; falls back to
// `languageDisplayNames` in non-Vite environments (e.g. Jest).
export const getSupportedLanguages = (): string[] =>
  typeof __AVAILABLE_LOCALES__ !== 'undefined' &&
  __AVAILABLE_LOCALES__.length > 0
    ? __AVAILABLE_LOCALES__
    : Object.keys(languageDisplayNames);

export const getLanguageDisplayName = (langCode: string): string =>
  languageDisplayNames[langCode] ??
  resolveIntlLanguageName(langCode, langCode) ??
  langCode;

export const matchesLanguageQuery = (
  langCode: string,
  query: string
): boolean => {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  const nativeName = getLanguageDisplayName(langCode).toLowerCase();
  const englishName = (
    languageEnglishNames[langCode] ??
    resolveIntlLanguageName(langCode, 'en') ??
    ''
  ).toLowerCase();
  return (
    nativeName.includes(normalized) ||
    englishName.includes(normalized) ||
    langCode.toLowerCase().includes(normalized)
  );
};
