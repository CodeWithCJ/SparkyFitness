import {
  getDueDosesForDate,
  type MedicationDetail,
  type MedicationEntry,
} from '@workspace/shared';
import { addDays } from '../utils/dateUtils';
import type { FeatureOnState } from '../utils/featureOnState';
import { formatLocalizedDoseWithTotal } from '../utils/medicationLocalization';
import { doseEntryLookup, doseSlotStatus } from '../utils/medications';

export interface MedicationWidgetDose {
  medicationId: string;
  scheduleId: string;
  /** Empty while the person hides medicine names. */
  name: string;
  detail: string;
  /** "HH:mm", or empty for a dose with no time. */
  time: string;
  status: 'pending' | 'taken' | 'skipped';
}

/**
 * What the medication widgets draw (#2192). It holds a few days, so a widget is
 * still right after midnight with the app closed. The widgets never work out a
 * schedule themselves.
 */
export interface MedicationWidgetSnapshot {
  state: 'off' | 'on';
  hideNames: boolean;
  /** The saved server and account the doses belong to; Taken checks both. */
  serverId: string;
  userId: string;
  days: { date: string; doses: MedicationWidgetDose[] }[];
}

export const MEDICATION_WIDGET_DAYS = 3;

export function medicationWidgetDates(today: string): string[] {
  return Array.from({ length: MEDICATION_WIDGET_DAYS }, (_, i) =>
    addDays(today, i)
  );
}

/** No doses and no names, for when the doses on the widget must go. */
export function emptyMedicationWidgetSnapshot(
  serverId: string | null | undefined
): MedicationWidgetSnapshot {
  return {
    state: 'on',
    hideNames: true,
    serverId: serverId ?? '',
    userId: '',
    days: [],
  };
}

/** Null when there is nothing to write, so the widget keeps what it has. */
export function buildMedicationWidgetSnapshot(input: {
  featureState: FeatureOnState;
  medications: readonly MedicationDetail[] | undefined;
  entries: readonly MedicationEntry[] | undefined;
  today: string;
  timezone: string;
  hideNames: boolean;
  serverId: string | null | undefined;
}): MedicationWidgetSnapshot | null {
  const { featureState, medications, entries, today, timezone, hideNames } =
    input;
  const base: MedicationWidgetSnapshot = {
    state: 'on',
    hideNames,
    serverId: input.serverId ?? '',
    userId: '',
    days: [],
  };
  if (featureState === 'off') return { ...base, state: 'off' };
  if (featureState === 'unknown' || !medications || !entries) return null;

  const days = medicationWidgetDates(today).map((date) => {
    const lookup = doseEntryLookup(medications, entries, date, timezone);
    const dues = getDueDosesForDate([...medications], date, timezone);
    return {
      date,
      doses: dues.map(({ medication, schedule }) => ({
        medicationId: medication.id,
        scheduleId: schedule.id,
        name: hideNames ? '' : medication.display_name || medication.name,
        detail: hideNames
          ? ''
          : (formatLocalizedDoseWithTotal(medication, schedule) ?? ''),
        time: schedule.time_of_day?.slice(0, 5) ?? '',
        status: doseSlotStatus(lookup(medication.id, schedule.id)),
      })),
    };
  });
  return {
    ...base,
    userId: medications.find((m) => m.user_id)?.user_id ?? '',
    days,
  };
}
