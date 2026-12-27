import { useTranslation } from 'react-i18next';
import {
  CUSTOM_REPORT_MAX_MEDICATIONS,
  type MedicationDoseMark,
} from '@workspace/shared';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useMarkLabel } from '@/hooks/Reports/useMarkLabel';
import { useMedications } from '@/hooks/useMedications';

/** Every mark in the range in words, since a line may have no room for its label. */
export function CustomReportMarkList({
  marks,
}: {
  marks: readonly MedicationDoseMark[];
}) {
  const { t } = useTranslation();
  const { formatDateInUserTimezone } = usePreferences();
  const markLabel = useMarkLabel();
  if (marks.length === 0) return null;
  return (
    <div className="text-xs text-muted-foreground">
      <ul
        className="max-h-32 space-y-0.5 overflow-auto"
        aria-label={t('reports.custom.medicationChanges', 'Medication changes')}
      >
        {marks.map((mark) => (
          <li key={mark.date}>
            <span className="font-medium text-foreground">
              {formatDateInUserTimezone(mark.date, 'MMM dd, yyyy')}
            </span>{' '}
            {markLabel(mark, true)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The builder's choice of medications to mark. Rendered only while Medications is on. */
export function CustomReportMedicationPicker({
  value,
  onChange,
}: {
  value: readonly string[] | undefined;
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation();
  const { data: medications } = useMedications();
  if (!medications || medications.length === 0) return null;
  // One deleted since it was chosen has no row here to untick, so it is let go.
  const chosen = (value ?? []).filter((id) =>
    medications.some((medication) => medication.id === id)
  );
  const full = chosen.length >= CUSTOM_REPORT_MAX_MEDICATIONS;
  return (
    <fieldset className="space-y-2 border-t pb-2 pt-3">
      <legend className="text-sm font-medium leading-none">
        {t('reports.custom.markMedications', 'Mark medication changes')}
      </legend>
      <p className="text-xs text-muted-foreground">
        {t('reports.custom.markMedicationsHint', {
          defaultValue:
            'Draws a line on the day a medication started, changed dose or stopped. Up to {{max}}.',
          max: CUSTOM_REPORT_MAX_MEDICATIONS,
        })}
      </p>
      <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-auto pt-1">
        {medications.map((medication) => {
          const checked = chosen.includes(medication.id);
          const id = `report-medication-${medication.id}`;
          return (
            <div key={medication.id} className="flex items-center gap-2">
              <Checkbox
                id={id}
                checked={checked}
                disabled={!checked && full}
                onCheckedChange={(next) =>
                  onChange(
                    next === true
                      ? [...chosen, medication.id]
                      : chosen.filter((other) => other !== medication.id)
                  )
                }
              />
              <Label htmlFor={id}>
                {medication.display_name || medication.name}
              </Label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
