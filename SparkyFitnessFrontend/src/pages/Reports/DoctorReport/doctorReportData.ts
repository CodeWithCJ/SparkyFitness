import {
  addDays,
  averageBloodPressure,
  type MedicationDoseMark,
  type MedicationDoseMarkChange,
} from '@workspace/shared';
import type { LoggedBloodPressure } from '@/utils/bloodPressureReadings';

export const DOCTOR_REPORT_DAYS = [30, 90, 180] as const;
export type DoctorReportDays = (typeof DOCTOR_REPORT_DAYS)[number];

export interface DoctorReportSections {
  bloodPressure: boolean;
  medications: boolean;
  associations: boolean;
  bowel: boolean;
}

/** One change on the medication timeline, numbered as on the chart. */
export interface DoctorReportChange extends MedicationDoseMarkChange {
  number: number;
  date: string;
}

/** The changes within the days covered, oldest first, numbered from 1. */
export function numberedChanges(
  marks: readonly MedicationDoseMark[],
  startDate: string,
  endDate: string
): DoctorReportChange[] {
  return marks
    .filter((mark) => mark.date >= startDate && mark.date <= endDate)
    .flatMap((mark) =>
      mark.changes.map((change) => ({ ...change, date: mark.date }))
    )
    .map((change, i) => ({ ...change, number: i + 1 }));
}

/** The chart's points: each day's average, placed by its day so gaps stay in scale. */
export function dailyBloodPressure(readings: readonly LoggedBloodPressure[]) {
  const byDay = new Map<string, LoggedBloodPressure[]>();
  for (const reading of readings) {
    byDay.set(reading.date, [...(byDay.get(reading.date) ?? []), reading]);
  }
  return [...byDay].flatMap(([date, day]) => {
    const average = averageBloodPressure(day);
    return average
      ? [{ date, systolic: average.systolic, diastolic: average.diastolic }]
      : [];
  });
}

/** The readings of the seven days ending on the last day with one. */
export function latestWeek(
  readings: readonly LoggedBloodPressure[]
): LoggedBloodPressure[] {
  const last = readings.at(-1)?.date;
  if (last === undefined) return [];
  const from = addDays(last, -6);
  return readings.filter((reading) => reading.date >= from);
}
