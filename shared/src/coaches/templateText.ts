/** Fixed texts that quote a number the message may not carry, with the
 * sibling text to show without it. Keys only: the words live in each app. */
const TEXT_WITHOUT_FACT: Record<string, { fact: string; key: string }> = {
  'coaches.templates.weekly_review.weekly': {
    fact: 'average_intake_percent_of_target',
    key: 'coaches.templates.weekly_review.weekly_no_target',
  },
};

/** Older messages and translations use the original weekly percentage name.
 * Supply both names for interpolation without changing the saved facts. */
export function coachTemplateParams<T>(
  params: Record<string, T> | null | undefined
): Record<string, T> {
  const percent =
    params?.['average_intake_percent_of_target'] ??
    params?.['followed_target_percent'];
  if (percent == null) return params ?? {};
  return {
    ...params,
    average_intake_percent_of_target: percent,
    followed_target_percent: percent,
  };
}

/**
 * The key of the fixed text a coach message is shown with: its own, or the
 * sibling text when the usual one quotes a number the message lacks. The
 * server stores the result; the apps ask too, because older messages saved
 * the usual key without the number.
 */
export function coachTemplateKey(
  key: string,
  params: Record<string, unknown> | null | undefined
): string {
  const sibling = TEXT_WITHOUT_FACT[key];
  if (!sibling) return key;
  const value = coachTemplateParams(params)[sibling.fact];
  return value === undefined || value === null ? sibling.key : key;
}

/**
 * A coach's fixed message after the app has translated it. Null when there is
 * nothing to show or the text still holds a `{{placeholder}}` because the
 * message did not carry that number, so the app shows the text the server
 * saved instead of a broken sentence.
 */
export function coachTemplateText(translated: unknown): string | null {
  if (typeof translated !== 'string' || translated.trim() === '') return null;
  return /\{\{[^{}]*\}\}/.test(translated) ? null : translated;
}
