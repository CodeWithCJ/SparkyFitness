import { render } from '@testing-library/react';
import type { CombinedSleepData, SleepEntry } from '@/types';
import SleepReport from '@/pages/Reports/SleepReport';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: string | ({ defaultValue?: string } & Record<string, unknown>)
    ) => {
      if (typeof options === 'string') return options;
      return (options?.defaultValue ?? key).replace(
        /\{\{(\w+)\}\}/g,
        (_, name: string) => String(options?.[name])
      );
    },
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDateInUserTimezone: (date: string) => date,
    dateFormat: 'yyyy-MM-dd',
    timeFormat: '24h',
    timezone: 'UTC',
  }),
}));

const mockEntries: { current: SleepEntry[] } = { current: [] };
jest.mock('@/hooks/CheckIn/useSleep', () => ({
  useSleepEntriesQuery: () => ({ data: mockEntries.current, isLoading: false }),
}));
jest.mock('@/hooks/SleepScience/useSleepScience', () => ({
  useSleepDebtQuery: () => ({ data: { sleepNeed: 8 }, isLoading: false }),
}));

const mockTable: { combinedSleepData: CombinedSleepData[] } = {
  combinedSleepData: [],
};
jest.mock('@/pages/Reports/SleepAnalyticsTable', () => ({
  __esModule: true,
  default: (props: { combinedSleepData: CombinedSleepData[] }) => {
    mockTable.combinedSleepData = props.combinedSleepData;
    return null;
  },
}));
jest.mock('@/pages/Reports/SleepAnalyticsCharts', () => ({
  __esModule: true,
  default: () => null,
}));

function entry(id: string, bedtime: string, wakeTime: string): SleepEntry {
  const duration =
    (new Date(wakeTime).getTime() - new Date(bedtime).getTime()) / 1000;
  return {
    id,
    user_id: 'user-1',
    entry_date: '2026-10-24',
    bedtime,
    wake_time: wakeTime,
    duration_in_seconds: duration,
    time_asleep_in_seconds: duration,
    sleep_score: 80,
    source: 'HealthKit',
    created_at: bedtime,
    updated_at: bedtime,
    deep_sleep_seconds: null,
    light_sleep_seconds: null,
    rem_sleep_seconds: null,
    awake_sleep_seconds: null,
    average_spo2_value: null,
    lowest_spo2_value: null,
    highest_spo2_value: null,
    average_respiration_value: null,
    lowest_respiration_value: null,
    highest_respiration_value: null,
    awake_count: null,
    avg_sleep_stress: null,
    restless_moments_count: null,
    avg_overnight_hrv: null,
    body_battery_change: null,
    resting_heart_rate: null,
    stage_events: [],
  };
}

const stage = (
  stage_type: SleepEntry['stage_events'] extends (infer E)[] | undefined
    ? E extends { stage_type: infer T }
      ? T
      : never
    : never,
  start: string,
  end: string
) => ({
  id: `${stage_type}-${start}`,
  entry_id: 'night',
  stage_type,
  start_time: start,
  end_time: end,
  duration_in_seconds:
    (new Date(end).getTime() - new Date(start).getTime()) / 1000,
});

describe('SleepReport with sleep a source did not stage (#4126)', () => {
  it('counts asleep stages as unspecified, not light', () => {
    mockEntries.current = [
      {
        ...entry('night', '2026-10-23T23:00:00Z', '2026-10-24T06:00:00Z'),
        stage_events: [
          stage('asleep', '2026-10-23T23:00:00Z', '2026-10-24T05:00:00Z'),
          stage('deep', '2026-10-24T05:00:00Z', '2026-10-24T06:00:00Z'),
        ],
      },
    ];

    render(<SleepReport startDate="2026-10-24" endDate="2026-10-24" />);

    const [day] = mockTable.combinedSleepData;
    expect(day?.sleepAnalyticsData.stagePercentages).toEqual({
      deep: 60,
      rem: 0,
      light: 0,
      awake: 0,
      unspecified: 360,
    });
  });

  it('shows a night with no stages as unspecified sleep, not light', () => {
    mockEntries.current = [
      entry('night', '2026-10-23T23:00:00Z', '2026-10-24T06:00:00Z'),
    ];

    render(<SleepReport startDate="2026-10-24" endDate="2026-10-24" />);

    const [day] = mockTable.combinedSleepData;
    expect(day?.sleepAnalyticsData.stagePercentages.light).toBe(0);
    expect(day?.sleepAnalyticsData.stagePercentages.unspecified).toBe(420);
  });
});
