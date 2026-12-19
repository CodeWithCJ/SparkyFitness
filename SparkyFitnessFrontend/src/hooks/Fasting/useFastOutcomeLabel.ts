import { useTranslation } from 'react-i18next';
import { FASTING_OUTCOMES } from '@workspace/shared';
import { ENGLISH_FAST_OUTCOMES } from '@/utils/fastingOutcomeLabels';

/** Short label for a stored outcome, for history rows. */
export function useFastOutcomeLabel(): (
  outcome: string | null | undefined
) => string | null {
  const { t } = useTranslation();
  return (outcome) => {
    const key = FASTING_OUTCOMES.find((o) => o === outcome);
    return key
      ? t(`fasting.outcomes.${key}`, ENGLISH_FAST_OUTCOMES[key])
      : null;
  };
}
