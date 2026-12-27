import { useTranslation } from 'react-i18next';
import { useAuiState } from '@assistant-ui/react-native';
import { readChatCoachMessage } from '@workspace/shared';
import { useAppLocale } from '../localization/i18n';
import { resolveCoachTemplateText } from '../utils/coachTemplate';

/** The fixed message for a coach that wrote without an AI, in the person's
 * language. Null when the text came from the AI, or when the translation
 * still needs a number the message does not carry; the thread then shows the
 * text that was saved. */
export function useCoachTemplateText(): string | null {
  const { t } = useTranslation();
  // Subscribe to locale changes so numeric template parameters re-format.
  useAppLocale();
  const message = useAuiState((s) => s.message);
  const coach =
    message.role === 'assistant'
      ? readChatCoachMessage(message.metadata)
      : null;
  if (!coach?.templateKey) return null;
  return resolveCoachTemplateText(t, coach.templateKey, coach.templateParams);
}
