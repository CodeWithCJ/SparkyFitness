import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  MedicationDoseMark,
  MedicationDoseMarkChange,
} from '@workspace/shared';

/** "Started 10 mg", "Changed to 20 mg" or "Stopped", without the medication's name. */
export function useMarkChangeText() {
  const { t } = useTranslation();
  return useCallback(
    ({
      kind,
      dose,
    }: Pick<MedicationDoseMarkChange, 'kind' | 'dose'>): string => {
      if (kind === 'stop') return t('reports.custom.medStopped', 'Stopped');
      if (kind === 'change') {
        return dose
          ? t('reports.custom.medChangedTo', {
              defaultValue: 'Changed to {{dose}}',
              dose,
            })
          : t('reports.custom.medChanged', 'Changed');
      }
      return dose
        ? t('reports.custom.medStartedAt', {
            defaultValue: 'Started {{dose}}',
            dose,
          })
        : t('reports.custom.medStarted', 'Started');
    },
    [t]
  );
}

/** The words above a mark's line on a custom report. */
export function useMarkLabel() {
  const changeText = useMarkChangeText();
  return useCallback(
    (mark: MedicationDoseMark, withNames: boolean): string =>
      mark.changes
        .map((change) =>
          withNames && change.name
            ? `${change.name}: ${changeText(change)}`
            : changeText(change)
        )
        .join(', '),
    [changeText]
  );
}
