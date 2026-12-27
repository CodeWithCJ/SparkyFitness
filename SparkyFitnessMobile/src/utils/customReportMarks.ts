import type { TFunction } from 'i18next';
import {
  customReportMarkDay,
  daysBetween,
  type CustomReportBucket,
  type MedicationDoseMark,
  type MedicationDoseMarkChange,
} from '@workspace/shared';

/** "Started 10 mg", "Changed to 20 mg" or "Stopped", without the medication's name. */
export function markChangeText(
  { kind, dose }: Pick<MedicationDoseMarkChange, 'kind' | 'dose'>,
  t: TFunction
): string {
  if (kind === 'stop') {
    return t('customReports.marks.stopped', { defaultValue: 'Stopped' });
  }
  if (kind === 'change') {
    return dose
      ? t('customReports.marks.changedTo', {
          defaultValue: 'Changed to {{dose}}',
          dose,
        })
      : t('customReports.marks.changed', { defaultValue: 'Changed' });
  }
  return dose
    ? t('customReports.marks.startedAt', {
        defaultValue: 'Started {{dose}}',
        dose,
      })
    : t('customReports.marks.started', { defaultValue: 'Started' });
}

/** What happened on a mark's day, in words, with each medication's name when asked. */
export function markLabel(
  mark: MedicationDoseMark,
  withNames: boolean,
  t: TFunction
): string {
  return mark.changes
    .map((change) =>
      withNames && change.name
        ? `${change.name}: ${markChangeText(change, t)}`
        : markChangeText(change, t)
    )
    .join(', ');
}

/** Each mark's x on the chart (days after the first bucket); one outside it is left out. */
export function placeReportMarks(
  marks: readonly MedicationDoseMark[],
  rows: readonly { date: string }[],
  bucket: CustomReportBucket,
  firstDayOfWeek: number
): { x: number; mark: MedicationDoseMark }[] {
  const first = rows[0]?.date;
  if (first === undefined) return [];
  return marks.flatMap((mark) => {
    const day = customReportMarkDay(mark.date, rows, bucket, firstDayOfWeek);
    return day === null ? [] : [{ x: daysBetween(first, day), mark }];
  });
}
