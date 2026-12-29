import { useMemo } from 'react';
import type { TrainingConflict } from '@workspace/shared';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';

/** The calendar's clashes, without the kinds the person hid on this phone. */
export function useTrainingTips(conflicts: TrainingConflict[] | undefined) {
  const hidden = useAppPreferencesStore((s) => s.hiddenTrainingTips);
  const dismissTip = useAppPreferencesStore((s) => s.hideTrainingTip);
  const restoreTips = useAppPreferencesStore((s) => s.showAllTrainingTips);
  const tips = useMemo(
    () => (conflicts ?? []).filter((c) => !hidden.includes(c.kind)),
    [conflicts, hidden]
  );
  return {
    tips,
    dismissTip,
    restoreTips,
    /** Whether this range has a clash that is hidden. */
    hasHidden: (conflicts ?? []).length > tips.length,
  };
}
