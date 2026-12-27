import { useEffect, useState } from 'react';
import { todayInZone } from '@workspace/shared';

const CHECK_MS = 60_000;

/** Today in the zone, updated when the calendar day changes while the page stays open. */
export function useToday(timezone: string): string {
  const [stored, setStored] = useState(() => ({
    timezone,
    day: todayInZone(timezone),
  }));

  useEffect(() => {
    const refresh = () => {
      const day = todayInZone(timezone);
      setStored((prev) =>
        prev.timezone === timezone && prev.day === day
          ? prev
          : { timezone, day }
      );
    };
    refresh();
    const timer = setInterval(refresh, CHECK_MS);
    return () => clearInterval(timer);
  }, [timezone]);

  // A new zone has its own day before the effect has stored it.
  return stored.timezone === timezone ? stored.day : todayInZone(timezone);
}
