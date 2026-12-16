/** Fixed texts that quote a number the message may not carry, with the
 * sibling text to show without it. Keys only: the words live in each app. */
const TEXT_WITHOUT_FACT: Record<string, { fact: string; key: string }> = {
  // No daily calorie target: nothing to have followed.
  'coaches.templates.weekly_review.weekly': {
    fact: 'followed_target_percent',
    key: 'coaches.templates.weekly_review.weekly_no_target',
  },
};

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
  const value = params?.[sibling.fact];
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
