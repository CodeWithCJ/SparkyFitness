import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import {
  medicationDoseMarks,
  schedulesEnded,
  type BowelHistoryResponse,
  type CompareMetricKey,
  type CompareSinceMedicationQuery,
  type CompareSinceMedicationResponse,
} from '@workspace/shared';
import { reportKeys } from '@/api/keys/reports';
import { getCompareSinceMedication } from '@/api/Reports/compareApi';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useBloodPressureRange } from '@/hooks/CheckIn/useBloodPressure';
import { useBowelHistory } from '@/hooks/CheckIn/useBowelTracking';
import { useAuth } from '@/hooks/useAuth';
import { useMedicationEntries, useMedications } from '@/hooks/useMedications';
import {
  numberedChanges,
  type DoctorReportChange,
  type DoctorReportSections,
} from '@/pages/Reports/DoctorReport/doctorReportData';
import {
  timedBloodPressureReadings,
  type LoggedBloodPressure,
} from '@/utils/bloodPressureReadings';
import type { Medication } from '@/types/medications';

/** The latest changes compared; a longer list would not help a short visit. */
const MAX_COMPARED = 8;
const OUTCOMES = [
  'systolic',
  'diastolic',
] as const satisfies readonly CompareMetricKey[];

/** Both numbers before and after one change on the timeline. */
export interface DoctorReportComparison {
  change: DoctorReportChange;
  systolic: CompareSinceMedicationResponse | undefined;
  diastolic: CompareSinceMedicationResponse | undefined;
}

export interface DoctorReportContent {
  isLoading: boolean;
  isError: boolean;
  readings: LoggedBloodPressure[];
  /** What the person takes now. */
  medications: Medication[];
  changes: DoctorReportChange[];
  /** Newest change last, as on the timeline. */
  comparisons: DoctorReportComparison[];
  /** Earlier changes left out of `comparisons`. */
  notCompared: number;
  bowel: BowelHistoryResponse | undefined;
}

/** Everything the doctor report shows, reading only what its chosen sections need. */
export function useDoctorReport(
  sections: DoctorReportSections,
  startDate: string,
  endDate: string
): DoctorReportContent {
  const { timezone } = usePreferences();
  const userId = useAuth().user?.activeUserId;
  const wantsMedications = sections.medications || sections.associations;

  // The hook asks for nothing without dates.
  const vitals = useBloodPressureRange(
    sections.bloodPressure ? startDate : '',
    sections.bloodPressure ? endDate : ''
  );
  const bowel = useBowelHistory(
    sections.bowel ? startDate : '',
    sections.bowel ? endDate : ''
  );
  const medications = useMedications(undefined, { enabled: wantsMedications });
  // Every dose: an earlier one decides whether the first in the range is a start.
  const entries = useMedicationEntries(undefined, {
    enabled: wantsMedications,
  });

  const readings = useMemo(
    () =>
      sections.bloodPressure
        ? timedBloodPressureReadings(vitals.data ?? [], timezone)
        : [],
    [sections.bloodPressure, vitals.data, timezone]
  );
  const changes = useMemo(
    () =>
      wantsMedications && medications.data && entries.data
        ? numberedChanges(
            medicationDoseMarks(entries.data, medications.data, {
              today: endDate,
            }),
            startDate,
            endDate
          )
        : [],
    [wantsMedications, medications.data, entries.data, startDate, endDate]
  );

  // A change today has no days after it yet, and the server compares finished days only.
  const comparable = sections.associations
    ? changes.filter((change) => change.date < endDate)
    : [];
  const compared = comparable.slice(-MAX_COMPARED);
  const queries = compared.flatMap((change) =>
    OUTCOMES.map((b): CompareSinceMedicationQuery => ({
      mode: 'sinceMedication',
      medicationId: change.medicationId,
      b,
      habitStart: change.date,
    }))
  );
  const answers = useQueries({
    queries: queries.map((query) => ({
      queryKey: reportKeys.compareSinceMedication(query, userId),
      queryFn: () => getCompareSinceMedication(query),
      staleTime: 60_000,
    })),
  });

  const asked = [
    ...(sections.bloodPressure ? [vitals] : []),
    ...(sections.bowel ? [bowel] : []),
    ...(wantsMedications ? [medications, entries] : []),
    ...answers,
  ];
  return {
    isLoading: asked.some((query) => query.isLoading),
    isError: asked.some((query) => query.isError && !query.data),
    readings,
    bowel: sections.bowel ? bowel.data : undefined,
    // A course whose schedules have all ended is on the timeline as stopped.
    medications: (medications.data ?? []).filter(
      (m) => m.is_active && !schedulesEnded(m, endDate)
    ),
    changes,
    comparisons: compared.map((change, i) => ({
      change,
      systolic: answers[i * OUTCOMES.length]?.data,
      diastolic: answers[i * OUTCOMES.length + 1]?.data,
    })),
    notCompared: comparable.length - compared.length,
  };
}
