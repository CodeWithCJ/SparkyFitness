import { useMemo, useState } from 'react';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useMedicationEntries } from '@/hooks/useMedications';
import type { Medication } from '@/types/medications';
import {
  medicationDoseMarks,
  type MedicationMark,
} from '@/utils/medicationMarks';

const STORAGE_KEY = 'sparky.measurementMedicationMarks';
const NO_MARKS: MedicationMark[] = [];

function readShown(owner: string | null): boolean {
  try {
    return window.localStorage.getItem(`${STORAGE_KEY}.${owner}`) !== 'off';
  } catch {
    return true;
  }
}

function writeShown(owner: string | null, shown: boolean): void {
  try {
    const key = `${STORAGE_KEY}.${owner}`;
    if (shown) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, 'off');
  } catch {
    // A convenience only; the choice simply is not remembered.
  }
}

/**
 * The medication marks for the Reports > Measurements charts: the days within
 * the range on which a logged medication's dose started or changed.
 *
 * Offered only while Medications is shown (Settings > Features) and the person
 * has a medication; then one switch, on unless turned off, remembered per person
 * in this browser. Doses are read over the whole history (a dose before the range
 * decides whether the first one inside it is a change), and only while the marks
 * are offered, switched on and the Measurements tab is open.
 */
export function useMedicationMarks({
  startDate,
  endDate,
  medications,
  active,
}: {
  startDate: string;
  endDate: string;
  medications: readonly Medication[];
  active: boolean;
}) {
  const { activeUserId } = useActiveUser();
  const { isShown } = useWebFeatures();
  const available = isShown('medications') && medications.length > 0;

  const [shown, setShownState] = useState(() => readShown(activeUserId));
  const [shownOwner, setShownOwner] = useState(activeUserId);
  if (shownOwner !== activeUserId) {
    // Another profile took over: use its own choice, not the previous one's.
    setShownOwner(activeUserId);
    setShownState(readShown(activeUserId));
  }
  const setShown = (next: boolean) => {
    setShownState(next);
    writeShown(activeUserId, next);
  };

  const wanted = available && shown;
  const { data: entries } = useMedicationEntries(undefined, {
    enabled: wanted && active,
  });

  const marks = useMemo(() => {
    if (!wanted || !entries) return NO_MARKS;
    return medicationDoseMarks(entries, medications).filter(
      (mark) => mark.date >= startDate && mark.date <= endDate
    );
  }, [wanted, entries, medications, startDate, endDate]);

  return { available, shown, setShown, marks };
}
