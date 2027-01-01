import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  addDays,
  chooseRunWindow,
  planMinutes,
  programRunForDate,
  type RunWindow,
} from '@workspace/shared';
import {
  loadRunWindowForecast,
  RUN_WINDOW_FORECAST_MAX_AGE_MS,
} from '../services/runWindowForecast';
import { useRunProgram } from '../services/runProgramService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { toLocalDateString } from '../utils/dateUtils';
import { runWindowForecastQueryKey } from './queryKeys';
import { useNowMs } from './useDeviceClock';

/** From this hour, a run tomorrow is what there is to plan. */
const TOMORROW_FROM_HOUR = 18;
/** Tomorrow's answer is for the morning. */
const MORNING_ENDS_HOUR = 12;

export interface RunWindowAnswer {
  day: 'today' | 'tomorrow';
  window: RunWindow;
}

const localClock = (at: Date) => ({
  day: toLocalDateString(at),
  hour: at.getHours() + at.getMinutes() / 60,
});

/**
 * The best time for the program's run due today, or (after 6 PM) for
 * tomorrow morning's. Null on rest days, and with no weather provider, place
 * or answer.
 */
export function useRunWindow({
  todayOnly = false,
}: { todayOnly?: boolean } = {}): RunWindowAnswer | null {
  const { status, enabled, schedule, doneDay, loaded } = useRunProgram();
  const earliestHour = useAppPreferencesStore((s) => s.runWindowEarliestHour);
  const latestHour = useAppPreferencesStore((s) => s.runWindowLatestHour);
  const avoidDark = useAppPreferencesStore((s) => s.runWindowAvoidDark);
  const area = useAppPreferencesStore((s) => s.runWindowArea);
  const nowMs = useNowMs();

  const today = toLocalDateString(new Date(nowMs));
  const runFor = (date: string) =>
    loaded && status && status.program.activity === 'run'
      ? programRunForDate({
          enabled,
          total: status.total,
          next: status.done,
          schedule: {
            runDays: schedule.days,
            startDay: schedule.startDay,
            endDay: schedule.endDay,
          },
          doneDay,
          today,
          date,
        })
      : null;
  const tomorrow =
    !todayOnly && new Date(nowMs).getHours() >= TOMORROW_FROM_HOUR
      ? runFor(addDays(today, 1))
      : null;
  const run = tomorrow ?? runFor(today);
  const workout = run && status ? status.program.workouts[run.index] : null;
  const minutes = workout ? planMinutes(workout.plan) : null;
  const day = tomorrow ? 'tomorrow' : 'today';

  const { data, isError } = useQuery({
    queryKey: runWindowForecastQueryKey(area ? `${area.lat},${area.lon}` : ''),
    queryFn: () => loadRunWindowForecast(area),
    enabled: minutes !== null,
    // Only a forecast is worth keeping: with no place or provider yet, ask
    // again the next time a screen shows this.
    staleTime: ({ state }) =>
      state.data?.response.configured && state.data.response.hours.length > 0
        ? RUN_WINDOW_FORECAST_MAX_AGE_MS
        : 0,
    refetchInterval: RUN_WINDOW_FORECAST_MAX_AGE_MS,
    retry: false,
  });

  return useMemo((): RunWindowAnswer | null => {
    if (minutes === null || isError || !data) return null;
    const { response, place } = data;
    // A server from before this feature ignores `hours` and sends no weather
    // code, so it cannot rule out a thunderstorm: say nothing.
    if (!response.configured) return null;
    const firstCode = response.hours[0]?.weatherCode;
    if (typeof firstCode !== 'number') {
      return null;
    }
    const window = chooseRunWindow({
      hours: response.hours,
      place,
      day: day === 'tomorrow' ? addDays(today, 1) : today,
      now: new Date(nowMs),
      localClock,
      earliestHour,
      latestHour:
        day === 'tomorrow'
          ? Math.min(latestHour, MORNING_ENDS_HOUR)
          : latestHour,
      avoidDark,
      workoutMinutes: minutes,
    });
    return window ? { day, window } : null;
  }, [
    data,
    isError,
    minutes,
    day,
    today,
    nowMs,
    earliestHour,
    latestHour,
    avoidDark,
  ]);
}
