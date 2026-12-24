import {
  metadataForLanguage,
  normalizeRegisteredLocale,
} from '../localization/localeRegistry';
import type { ExerciseSearchLanguage } from '../stores/appPreferencesStore';

/**
 * The language exercise providers are searched and imported in: the
 * Exercise search language setting, else the app's language (#2002). A
 * stored locale this build no longer ships falls back to the app's language.
 */
export function resolveExerciseSearchLanguageCode(
  choice: ExerciseSearchLanguage,
  appLanguageCode: string
): string {
  const language = choice === 'app' ? null : normalizeRegisteredLocale(choice);
  return language
    ? metadataForLanguage(language).languageCode
    : appLanguageCode;
}
