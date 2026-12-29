import { renderHook } from '@testing-library/react';
import type { HealthMetricSamples } from '@workspace/shared';
import { useHeartRateData } from '@/pages/Reports/HeartRate/useHeartRateData';
import { useHeartRateWindow } from '@/pages/Reports/HeartRate/useHeartRateWindow';
import { useHealthMetricSamples } from '@/hooks/useGenericHealth';
import type { DailyExerciseEntry } from '@/types/reports';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue?: unknown) =>
      typeof defaultValue === 'string' ? defaultValue : _key,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timezone: 'UTC', timeFormat: '24h' }),
}));
jest.mock('@/hooks/CheckIn/useSleep', () => ({
  useSleepEntriesQuery: () => ({ data: [] }),
}));
jest.mock('@/hooks/Settings/useHeartRateZones', () => {
  const shared = jest.requireActual('@workspace/shared');
  const resolved = shared.defaultHeartRateZones();
  return {
    useResolvedHeartRateZones: () => ({
      resolved,
      isDefault: true,
      displayZones: 5,
      bands: shared.heartRateDisplayBands(resolved.zones, 5),
    }),
  };
});
jest.mock('@/hooks/useGenericHealth', () => ({
  useHealthMetricSamples: jest.fn(),
  useDailyHealthMetrics: () => ({ data: [] }),
}));

const DAY = '2026-10-28';

/** One stored row per source, as GET /generic-health/samples returns them. */
const row = (
  source: string,
  samples: Array<{ t: string; bpm: number; ex?: string }>
): HealthMetricSamples =>
  ({
    id: `hms-${source}`,
    user_id: 'user-1',
    metric: 'heart_rate',
    entry_date: DAY,
    source_provider: source,
    device_name: null,
    samples,
  }) as unknown as HealthMetricSamples;

const render = (
  rows: HealthMetricSamples[],
  exerciseEntries: DailyExerciseEntry[] = []
) => {
  jest.mocked(useHealthMetricSamples).mockReturnValue({
    data: rows,
  } as unknown as ReturnType<typeof useHealthMetricSamples>);
  return renderHook(() =>
    useHeartRateData(
      {
        startDate: DAY,
        endDate: DAY,
        exerciseEntries,
        restingHeartRateData: [],
      },
      useHeartRateWindow(DAY, DAY)
    )
  ).result.current;
};

describe('useHeartRateData with several sources on one day', () => {
  it('charts the readings of every row for the day, not only the first', () => {
    const data = render([
      row('garmin', [{ t: `${DAY}T08:00:00Z`, bpm: 60 }]),
      row('xiaomi', [
        { t: `${DAY}T07:00:00Z`, bpm: 55 },
        { t: `${DAY}T09:00:00Z`, bpm: 65 },
      ]),
    ]);

    expect(data.daySamples.map((s) => [s.t, s.bpm])).toEqual([
      [`${DAY}T07:00:00Z`, 55],
      [`${DAY}T08:00:00Z`, 60],
      [`${DAY}T09:00:00Z`, 65],
    ]);
  });

  it('finds a workout whose heart rate is stored in a later row of the day', () => {
    const workout = {
      id: 'entry-1',
      entry_date: DAY,
      entry_time: '18:00',
      duration_minutes: 30,
      exercise_name: 'Run',
      exercises: { name: 'Run' },
    } as unknown as DailyExerciseEntry;

    const data = render(
      [
        row('xiaomi', [{ t: `${DAY}T08:00:00Z`, bpm: 60 }]),
        row('manual', [{ t: `${DAY}T18:10:00Z`, bpm: 150, ex: 'entry-1' }]),
      ],
      [workout]
    );

    expect(data.relevantWorkouts.map((w) => w.id)).toEqual(['entry-1']);
  });
});

describe('useHeartRateData with a grouped workout', () => {
  const sessionEntry = (exercise: string, over: Record<string, unknown>) =>
    ({
      exercise_name: exercise,
      exercises: { name: exercise },
      entry_date: DAY,
      entry_time: '18:00',
      duration_minutes: 0,
      exercise_preset_entry_id: 'session-1',
      exercise_preset_entry_name: 'Upper Body A',
      exercise_source: 'Liftosaur',
      ...over,
    }) as unknown as DailyExerciseEntry;
  const latPulldown = sessionEntry('Lat Pulldown', {
    id: 'entry-1',
    duration_minutes: 60,
    avg_heart_rate: 115,
  });
  const curl = sessionEntry('Curl', { id: 'entry-2' });
  // Untagged, so only the clock window links them; the window is browser time.
  const at = (time: string) => new Date(`${DAY}T${time}:00`).toISOString();
  const readings = [
    row('healthconnect', [
      { t: at('18:00'), bpm: 100 },
      { t: at('18:30'), bpm: 120 },
    ]),
  ];
  const listed = (data: ReturnType<typeof render>) =>
    data.relevantWorkouts.map((w) => [w.id, data.workoutNameById.get(w.id)]);

  it('lists an imported session once, under the workout name', () => {
    const data = render(readings, [curl, latPulldown]);

    expect(listed(data)).toEqual([['entry-1', 'Upper Body A']]);
    expect(data.dayWorkoutBands.map((b) => b.name)).toEqual(['Upper Body A']);
  });

  it('keeps one entry when the session has no duration or heart rate', () => {
    const data = render(readings, [
      curl,
      sessionEntry('Row', { id: 'entry-3' }),
    ]);

    expect(listed(data)).toEqual([['entry-2', 'Upper Body A']]);
  });

  it('keeps exercise names when several exercises have their own heart rate', () => {
    const data = render(readings, [
      latPulldown,
      sessionEntry('Bench Press', {
        id: 'entry-4',
        duration_minutes: 10,
        avg_heart_rate: 130,
      }),
    ]);

    expect(listed(data)).toEqual([
      ['entry-1', 'Lat Pulldown'],
      ['entry-4', 'Bench Press'],
    ]);
  });

  it('keeps the exercise name of the only timed exercise logged in the app', () => {
    const logged = {
      exercise_source: 'manual',
      exercise_preset_entry_name: 'Monday Workout',
    };
    const data = render(readings, [
      sessionEntry('Treadmill', {
        id: 'entry-6',
        duration_minutes: 10,
        ...logged,
      }),
      sessionEntry('Bench Press', { id: 'entry-7', ...logged }),
      sessionEntry('Squat', { id: 'entry-8', ...logged }),
    ]);

    expect(listed(data)).toEqual([['entry-6', 'Treadmill']]);
  });

  it('counts readings tagged to an exercise logged in the app as its own', () => {
    const logged = { exercise_source: 'manual' };
    const data = render(
      [row('manual', [{ t: at('18:10'), bpm: 130, ex: 'entry-9' }])],
      [
        sessionEntry('Bench Press', { id: 'entry-10', ...logged }),
        sessionEntry('Treadmill', { id: 'entry-9', ...logged }),
      ]
    );

    expect(listed(data)).toEqual([['entry-9', 'Treadmill']]);
  });

  it('names a workout outside a session after its exercise', () => {
    const data = render(readings, [
      sessionEntry('Run', {
        id: 'entry-5',
        avg_heart_rate: 140,
        exercise_preset_entry_id: null,
        exercise_preset_entry_name: null,
      }),
    ]);

    expect(listed(data)).toEqual([['entry-5', 'Run']]);
  });
});
