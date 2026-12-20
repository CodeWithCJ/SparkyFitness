import { useTranslation } from 'react-i18next';
import { useAuiState } from '@assistant-ui/react';
import {
  coachTemplateKey,
  coachTemplateParams,
  coachTemplateText,
  readChatCoachMessage,
} from '@workspace/shared';

/** The fixed message for a coach that wrote without an AI, in the person's
 * language. Null when the text came from the AI, or when the translation
 * still needs a number the message does not carry; the thread then shows the
 * text that was saved. */
export function useCoachTemplateText(): string | null {
  const { t } = useTranslation();
  const message = useAuiState((s) => s.message);
  const coach =
    message.role === 'assistant'
      ? readChatCoachMessage(message.metadata)
      : null;
  if (!coach?.templateKey) return null;
  return coachTemplateText(
    t(coachTemplateKey(coach.templateKey, coach.templateParams), {
      ...coachTemplateParams(coach.templateParams),
      defaultValue: '',
    })
  );
}
