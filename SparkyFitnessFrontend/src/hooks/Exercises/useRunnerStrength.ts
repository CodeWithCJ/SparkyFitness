import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchRunnerSchedule } from '@/api/Exercises/workoutSplits';
import { runProgramKeys } from '@/api/keys/runPrograms';
import { useActiveUser } from '@/contexts/ActiveUserContext';

/**
 * The days and dates suggested for a runner's strength program. They follow
 * the run program, the race and today's date, so they are read again each time
 * the add dialog opens.
 */
export const useRunnerSchedule = () =>
  useQuery({
    queryKey: runProgramKeys.strengthSchedule(),
    queryFn: fetchRunnerSchedule,
    staleTime: 0,
  });

/** Kept per person, so a browser a family shares never mixes choices. */
const hintKey = (userId: string) => `sparky.runnerStrengthHintSeen.${userId}`;

function wasSeen(userId: string | null): boolean {
  if (!userId) return false;
  try {
    return window.localStorage.getItem(hintKey(userId)) === '1';
  } catch {
    return false;
  }
}

/** The line that suggests strength to a runner; gone once opened or hidden. */
export function useRunnerStrengthHint() {
  const { activeUserId } = useActiveUser();
  const [closedFor, setClosedFor] = useState<string | null | undefined>();
  const close = useCallback(() => {
    if (activeUserId) {
      try {
        window.localStorage.setItem(hintKey(activeUserId), '1');
      } catch {
        // Storage full or blocked: the choice still holds for this visit.
      }
    }
    setClosedFor(activeUserId);
  }, [activeUserId]);
  return {
    shown: closedFor !== activeUserId && !wasSeen(activeUserId),
    close,
  };
}
