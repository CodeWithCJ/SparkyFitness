import type { TFunction } from 'i18next';
import {
  coachTemplateKey,
  coachTemplateParams,
  coachTemplateText,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../localization/i18n';

const MOBILE_TEMPLATE_KEY_MAP: Record<string, string> = {
  // Renamed from `weekly` so existing non-English translations using the old
  // adherence wording (`{{followed_target_percent}}`) do not describe average
  // intake as target adherence and pass mobile's strict placeholder audit.
  'coaches.templates.weekly_review.weekly':
    'coaches.templates.weekly_review.weekly_average_intake',
};

/**
 * Translates a coach's fixed template key into the app's language with
 * locale-formatted numbers. Returns null when the key is unknown or a
 * required placeholder is missing so callers fall back to the saved text.
 */
export function resolveCoachTemplateText(
  t: TFunction,
  templateKey: string,
  templateParams: Record<string, unknown> | null | undefined
): string | null {
  const sharedKey = coachTemplateKey(templateKey, templateParams);
  const key = MOBILE_TEMPLATE_KEY_MAP[sharedKey] ?? sharedKey;
  const normalized = coachTemplateParams(templateParams);
  const formatted: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(normalized)) {
    formatted[name] =
      typeof value === 'number' ? formatLocalizedNumber(value) : value;
  }
  // i18n-audit-ignore-next-line dynamic-i18n-key -- keys come from the server's coach templates.
  const translated = t(key, {
    ...formatted,
    defaultValue: '',
  });
  return coachTemplateText(translated);
}
