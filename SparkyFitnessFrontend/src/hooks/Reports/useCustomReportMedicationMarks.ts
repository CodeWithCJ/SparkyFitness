import { useMemo } from 'react';
import {
  medicationDoseMarks,
  type CustomReportConfig,
  type MedicationDoseMark,
} from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useMedicationEntries, useMedications } from '@/hooks/useMedications';
import { useToday } from '@/hooks/useToday';

const NO_MARKS: MedicationDoseMark[] = [];

/**
 * The days in the range on which a medication the report names started, changed dose or
 * stopped. Doses are read over the whole history, because an earlier one decides whether
 * the first dose in the range is a start. Nothing is read for a report that names none,
 * or while Medications is turned off; the choice itself stays saved.
 */
export function useCustomReportMedicationMarks(
  config: Pick<CustomReportConfig, 'medicationIds'>,
  startDate: string,
  endDate: string
): MedicationDoseMark[] {
  const { timezone } = usePreferences();
  const today = useToday(timezone);
  const { isShown } = useWebFeatures();
  const ids = config.medicationIds;
  const wanted = isShown('medications') && ids !== undefined && ids.length > 0;
  const { data: medications } = useMedications(undefined, { enabled: wanted });
  const { data: entries } = useMedicationEntries(undefined, {
    enabled: wanted,
  });

  return useMemo(() => {
    if (!wanted || !medications || !entries) return NO_MARKS;
    const chosen = new Set(ids);
    return medicationDoseMarks(
      entries.filter((entry) => chosen.has(entry.medication_id)),
      medications.filter((medication) => chosen.has(medication.id)),
      { today }
    ).filter((mark) => mark.date >= startDate && mark.date <= endDate);
  }, [wanted, ids, medications, entries, today, startDate, endDate]);
}
