import { RESOURCE_MAP } from '../../src/localization/generatedLocaleResources';
import type { SupportedLanguage } from '../../src/localization/localeRegistry';

type CatalogVars = Record<string, string | number>;

const PLACEHOLDER = /\{\{\s*([^}\s,]+)\s*(?:,[^}]*)?\}\}/g;

function lookup(language: SupportedLanguage, key: string): string | undefined {
  let node: unknown = RESOURCE_MAP[language].translation;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' && node !== '' ? node : undefined;
}

/**
 * The text a locale file holds for `key`, with its `{{placeholders}}` filled
 * from `vars`.
 *
 * A test that switches the app to another language compares against this
 * instead of typing the translation in. Weblate owns every non-English file,
 * so a translator may reword any string, and a copy in a test breaks the next
 * translation sync. Name a plural form explicitly (`key_few`, `key_many`) so
 * the test still checks which form the code picks for a count.
 *
 * Like the app, it falls back to English when the language lacks the key or
 * leaves it empty, and it throws when English lacks it too, so a renamed key
 * fails here rather than passing on an empty string.
 */
export function catalogText(
  language: SupportedLanguage,
  key: string,
  vars: CatalogVars = {}
): string {
  const template = lookup(language, key) ?? lookup('en', key);
  if (template === undefined) {
    throw new Error(`catalogText: no "${key}" in the ${language} or en locale`);
  }
  return template.replace(PLACEHOLDER, (match, name: string) => {
    if (!(name in vars)) {
      throw new Error(`catalogText: "${key}" needs a value for {{${name}}}`);
    }
    return String(vars[name]);
  });
}
