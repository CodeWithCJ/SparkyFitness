import React, { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  SOCIAL_REPORT_REASONS,
  type SocialReportBody,
} from '@workspace/shared';
import ActionSheet, { type ActionSheetRef } from '../ActionSheet';
import { useSocialMutation } from '../../hooks/useSocial';
import * as socialApi from '../../services/api/socialApi';

export type ReportTarget =
  { post_id: string } | { comment_id: string } | { user_id: string };

interface ReportSheetProps {
  target: ReportTarget;
  onClose: () => void;
}

/**
 * Asks why before a report is sent, so one stray tap files nothing. Mounted
 * only while something is being reported.
 */
const ReportSheet: React.FC<ReportSheetProps> = ({ target, onClose }) => {
  const { t } = useTranslation();
  const sheet = useRef<ActionSheetRef>(null);
  // The sheet closes before the answer arrives, and the report must still send.
  const chosen = useRef(false);
  const send = useSocialMutation(async (reason: SocialReportBody['reason']) => {
    try {
      await socialApi.reportSocial({ ...target, reason });
      Alert.alert(
        t('social.report.sent', {
          defaultValue: 'Report sent to the admin.',
        })
      );
    } finally {
      onClose();
    }
  });
  useEffect(() => sheet.current?.present(), []);

  const labels: Record<SocialReportBody['reason'], string> = {
    spam: t('social.report.spam', { defaultValue: 'Spam' }),
    harassment: t('social.report.harassment', {
      defaultValue: 'Harassment or bullying',
    }),
    hate: t('social.report.hate', { defaultValue: 'Hate' }),
    violence: t('social.report.violence', {
      defaultValue: 'Violence or threats',
    }),
    sexual: t('social.report.sexual', { defaultValue: 'Sexual content' }),
    self_harm: t('social.report.selfHarm', {
      defaultValue: 'Self-harm or disordered eating',
    }),
    other: t('social.report.other', { defaultValue: 'Something else' }),
  };

  return (
    <ActionSheet
      ref={sheet}
      title={t('social.report.title', { defaultValue: 'Report' })}
      items={SOCIAL_REPORT_REASONS.map((reason) => ({
        key: reason,
        label: labels[reason],
        onPress: () => {
          chosen.current = true;
          send.mutate(reason);
        },
      }))}
      onDismiss={() => {
        if (!chosen.current) onClose();
      }}
    />
  );
};

export default ReportSheet;
