import { useEffect, useState } from 'react';
import { todayInZone } from '@workspace/shared';

const CHECK_MS = 60_000;

/** Today in the zone, updated when the calendar day changes while the page stays open. */
export function useToday(timezone: string): string {
  const [today, setToday] = useState(() => todayInZone(timezone));

  useEffect(() => {
    const refresh = () => setToday(todayInZone(timezone));
    refresh();
    const timer = setInterval(refresh, CHECK_MS);
    return () => clearInterval(timer);
  }, [timezone]);

  return today;
}
