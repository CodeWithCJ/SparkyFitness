import { useEffect, useState } from 'react';
import { todayInZone } from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';

/** Today in the person's time zone, moved on while the page stays open. */
export function useUserToday(): string {
  const { timezone } = usePreferences();
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return todayInZone(timezone);
}
