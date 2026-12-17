import fs from 'node:fs';
import path from 'node:path';

import { RESOURCE_MAP } from '../../src/localization/generatedLocaleResources';
import {
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
} from '../../src/localization/localeRegistry';

/**
 * Tests must not copy text out of a non-English locale file.
 *
 * Weblate owns every locale but English, and its sync pull request rewrites
 * them whenever a translator changes a string. A test that typed a Polish
 * label in breaks on that sync, far from the change that caused it. Compare
 * with `catalogText(language, key)` from `__tests__/helpers/catalogText.ts`
 * instead: it reads the same file, so the test still checks which key and
 * which plural form the code picked, but no longer the translator's wording.
 *
 * A file is checked against the languages it names (a quoted language code or
 * a `locales/<code>/` path). Test titles are not checked. Text that only looks
 * like a translation (a food name, a date the device formats) can be kept by
 * putting `i18n-literal-ok` in a comment on its line.
 */

const TESTS_ROOT = path.resolve(__dirname, '..');
const SELF = path.resolve(__filename);
const PLACEHOLDER = /\{\{[^}]*\}\}/;
const EDGE_PUNCTUATION = /^[\s.,:;·()…]+|[\s.,:;·()…]+$/g;
/** Where a test's own value (a name in quotes, a number) breaks a sentence. */
const VALUE_BREAK = /[„”“"«»‘’]|\d+(?:[.,]\d+)?/;
const MIN_EXACT = 4;
const MIN_CONTAINED = 10;
const ALLOW_MARKER = 'i18n-literal-ok';
const OTHER_LANGUAGES = SUPPORTED_LANGUAGES.filter(
  (language) => language !== 'en'
);

function flatten(node: unknown, prefix = '', out = new Map<string, string>()) {
  if (typeof node === 'string') {
    out.set(prefix, node);
  } else if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      flatten(value, prefix ? `${prefix}.${key}` : key, out);
    }
  }
  return out;
}

/** The fixed pieces of a translation, between its placeholders. */
function pieces(text: string, minLetters = 3): string[] {
  return text
    .split(PLACEHOLDER)
    .map((piece) => piece.replace(EDGE_PUNCTUATION, ''))
    .filter((piece) => new RegExp(`\\p{L}{${minLetters}}`, 'u').test(piece));
}

const english = flatten(RESOURCE_MAP.en.translation);
const englishPieces = new Set(
  [...english.values()].flatMap((value) => pieces(value))
);
const englishText = [...englishPieces].join('\u0000');
const englishWords = new Set(
  [...english.values()].flatMap((v) => pieces(v, 1))
);

/** Long enough, and worded like a sentence, to be a quote of a translation. */
function isQuotable(part: string): boolean {
  return (
    part.length >= MIN_CONTAINED &&
    /\p{L}{3}.*\s.*\p{L}{3}/u.test(part) &&
    !englishText.includes(part)
  );
}

type Catalog = {
  exact: Map<string, string>;
  contained: Map<string, string>;
  /** Every piece, joined, to find a quote of part of one. */
  text: string;
  /** Every piece, however short, to recognise a filled-in template. */
  words: Set<string>;
};
const catalogs = new Map<SupportedLanguage, Catalog>();

function catalogFor(language: SupportedLanguage): Catalog {
  const cached = catalogs.get(language);
  if (cached) return cached;
  const catalog: Catalog = {
    exact: new Map(),
    contained: new Map(),
    text: '',
    words: new Set(),
  };
  const all: string[] = [];
  for (const [key, value] of flatten(RESOURCE_MAP[language].translation)) {
    if (value === english.get(key)) continue;
    for (const word of pieces(value, 1)) {
      if (!englishWords.has(word)) catalog.words.add(word);
    }
    for (const piece of pieces(value)) {
      if (piece.length < MIN_EXACT || englishPieces.has(piece)) continue;
      all.push(piece);
      if (!catalog.exact.has(piece)) catalog.exact.set(piece, key);
      if (piece.length >= MIN_CONTAINED && !catalog.contained.has(piece)) {
        catalog.contained.set(piece, key);
      }
    }
  }
  catalog.text = all.join('\u0000');
  catalogs.set(language, catalog);
  return catalog;
}

function testFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return testFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && full !== SELF ? [full] : [];
  });
}

function languagesNamedIn(source: string): SupportedLanguage[] {
  return OTHER_LANGUAGES.filter((language) => {
    const code = language.replace('-', '\\-');
    return new RegExp(`['"\`]${code}['"\`]|locales/${code}/`).test(source);
  });
}

const STRING_LITERAL =
  /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
const TEST_TITLE_BEFORE =
  /(?:\b(?:it|test|describe)(?:\.(?:only|skip|todo|concurrent))?|\))\(\s*$/;

function findPinnedTranslations(file: string): string[] {
  const source = fs.readFileSync(file, 'utf8');
  const languages = languagesNamedIn(source);
  if (languages.length === 0) return [];
  const lines = source.split('\n');
  const found: string[] = [];
  for (const match of source.matchAll(STRING_LITERAL)) {
    const text = match[1] ?? match[2] ?? match[3] ?? '';
    const start = match.index ?? 0;
    if (TEST_TITLE_BEFORE.test(source.slice(Math.max(0, start - 40), start))) {
      continue;
    }
    const lineNumber = source.slice(0, start).split('\n').length;
    if (lines[lineNumber - 1]?.includes(ALLOW_MARKER)) continue;
    const parts = text
      .split(/\$\{[^}]*\}/)
      .map((part) => part.replace(EDGE_PUNCTUATION, ''));
    for (const language of languages) {
      const catalog = catalogFor(language);
      let key = parts.map((part) => catalog.exact.get(part)).find(Boolean);
      if (!key) {
        for (const [piece, pieceKey] of catalog.contained) {
          if (text.includes(piece)) {
            key = pieceKey;
            break;
          }
        }
      }
      // A filled-in template such as "Pozostały 2 dni": a test's own values
      // with nothing but translated words around them.
      const words = parts
        .flatMap((part) => part.split(VALUE_BREAK))
        .map((part) => part.replace(EDGE_PUNCTUATION, ''))
        .filter(Boolean);
      if (
        !key &&
        words.length > 0 &&
        VALUE_BREAK.test(text) &&
        words.join('').replace(/\P{L}/gu, '').length >= 4 &&
        words.every((word) => catalog.words.has(word))
      ) {
        key = '(a filled-in translation)';
      }
      if (
        !key &&
        parts
          .flatMap((part) => part.split(VALUE_BREAK))
          .map((part) => part.replace(EDGE_PUNCTUATION, ''))
          .some((part) => isQuotable(part) && catalog.text.includes(part))
      ) {
        key = '(part of a translation)';
      }
      if (key) {
        found.push(
          `${path.relative(TESTS_ROOT, file)}:${lineNumber} ${JSON.stringify(
            text.length > 60 ? `${text.slice(0, 57)}...` : text
          )} is ${language} "${key}"`
        );
        break;
      }
    }
  }
  return found;
}

describe('tests do not pin Weblate-owned translations', () => {
  it('compares non-English text through catalogText instead of copying it', () => {
    const pinned = testFiles(TESTS_ROOT).flatMap(findPinnedTranslations);
    if (pinned.length > 0) {
      throw new Error(
        `${pinned.length} test string(s) copy a translation that Weblate may reword. ` +
          `Use catalogText(language, key) from __tests__/helpers/catalogText.ts, ` +
          `or mark text that is not a translation with an ${ALLOW_MARKER} comment:\n` +
          pinned.join('\n')
      );
    }
  });
});
