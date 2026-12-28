import { useCallback, useMemo, useState } from 'react';
import {
  TRAINING_CONFLICT_KINDS,
  type TrainingConflict,
  type TrainingConflictKind,
} from '@workspace/shared';
import { useActiveUser } from '@/contexts/ActiveUserContext';

/** Kept per person, so a browser a family shares never mixes choices. */
const hiddenKey = (userId: string) => `sparky.hiddenTrainingTips.${userId}`;

function readHidden(userId: string | null): TrainingConflictKind[] {
  if (!userId) return [];
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(hiddenKey(userId)) ?? '[]'
    );
    return Array.isArray(stored)
      ? TRAINING_CONFLICT_KINDS.filter((kind) => stored.includes(kind))
      : [];
  } catch {
    return [];
  }
}

/** The calendar's clashes, without the kinds hidden in this browser. */
export function useTrainingTips(conflicts: TrainingConflict[] | undefined) {
  const { activeUserId } = useActiveUser();
  const [state, setState] = useState(() => ({
    userId: activeUserId,
    hidden: readHidden(activeUserId),
  }));
  const hidden = useMemo(
    () =>
      state.userId === activeUserId ? state.hidden : readHidden(activeUserId),
    [state, activeUserId]
  );
  const save = useCallback(
    (next: TrainingConflictKind[]) => {
      if (activeUserId) {
        try {
          window.localStorage.setItem(
            hiddenKey(activeUserId),
            JSON.stringify(next)
          );
        } catch {
          // Storage full or blocked: the choice still holds for this visit.
        }
      }
      setState({ userId: activeUserId, hidden: next });
    },
    [activeUserId]
  );
  const tips = useMemo(
    () => (conflicts ?? []).filter((c) => !hidden.includes(c.kind)),
    [conflicts, hidden]
  );
  return {
    tips,
    dismissTip: (kind: TrainingConflictKind) =>
      save([...hidden.filter((k) => k !== kind), kind]),
    restoreTips: () => save([]),
    /** Whether this range has a clash that is hidden. */
    hasHidden: (conflicts ?? []).length > tips.length,
  };
}
