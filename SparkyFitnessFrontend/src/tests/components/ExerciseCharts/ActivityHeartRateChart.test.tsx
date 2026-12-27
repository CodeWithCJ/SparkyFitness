import { screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { renderWithClient } from '@/tests/test-utils';
import { ActivityHeartRateChart } from '@/components/ExerciseCharts/ActivityHeartRateChart';
import { useResolvedHeartRateZones } from '@/hooks/Settings/useHeartRateZones';
import type { ChartDataPoint } from '@/types/reports';
import {
  defaultHeartRateZones,
  heartRateDisplayBands,
} from '@workspace/shared';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      _key: string,
      options?: string | ({ defaultValue?: string } & Record<string, unknown>)
    ) =>
      typeof options === 'string'
        ? options
        : options?.defaultValue?.replace(/{{(\w+)}}/g, (_m, name) =>
            String(options[name])
          ),
  }),
  initReactI18next: {
    type: '3rdParty',
    init: jest.fn(),
  },
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timeFormat: '24h',
    timezone: 'America/New_York',
  }),
}));
jest.mock('@/hooks/Settings/useHeartRateZones', () => ({
  useResolvedHeartRateZones: jest.fn(),
}));

const makePoint = (heartRate: number | null, idx: number): ChartDataPoint => ({
  timestamp: Date.UTC(2026, 9, 6, 7, idx, 0),
  activityDuration: idx,
  distance: idx * 0.2,
  speed: 3,
  pace: 5.5,
  heartRate,
  runCadence: 0,
  elevation: null,
});

describe('ActivityHeartRateChart', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const resolved = defaultHeartRateZones();
    jest.mocked(useResolvedHeartRateZones).mockReturnValue({
      resolved,
      isDefault: false,
      displayZones: 5,
      bands: heartRateDisplayBands(resolved.zones, 5),
    });
  });

  it('displays Min, Avg, and Max BPM summary and passes timezone to useResolvedHeartRateZones', () => {
    renderWithClient(
      <ActivityHeartRateChart
        data={[makePoint(112, 0), makePoint(140, 1), makePoint(168, 2)]}
        xAxisMode="timeOfDay"
        getXAxisDataKey={() => 'timestamp'}
        getXAxisLabel={() => 'Time'}
        distanceUnit="km"
      />
    );

    expect(useResolvedHeartRateZones).toHaveBeenCalledWith('America/New_York');
    const summary = screen.getByTestId('activity-hr-summary');
    expect(summary).toHaveTextContent('Min 112 bpm');
    expect(summary).toHaveTextContent('Avg 140 bpm');
    expect(summary).toHaveTextContent('Max 168 bpm');
  });

  it('omits the HR summary when no valid positive heart rate samples exist', () => {
    renderWithClient(
      <ActivityHeartRateChart
        data={[makePoint(null, 0), makePoint(0, 1)]}
        xAxisMode="timeOfDay"
        getXAxisDataKey={() => 'timestamp'}
        getXAxisLabel={() => 'Time'}
        distanceUnit="km"
      />
    );

    expect(screen.queryByTestId('activity-hr-summary')).not.toBeInTheDocument();
  });

  it('handles very large HR arrays without exceeding the call stack', () => {
    const count = 150_000;
    const largeData: ChartDataPoint[] = new Array<ChartDataPoint>(count);
    for (let i = 0; i < count; i++) {
      const hr = i === 0 ? 92 : i === count - 1 ? 188 : 140;
      largeData[i] = makePoint(hr, i);
    }

    renderWithClient(
      <ActivityHeartRateChart
        data={largeData}
        xAxisMode="timeOfDay"
        getXAxisDataKey={() => 'timestamp'}
        getXAxisLabel={() => 'Time'}
        distanceUnit="km"
      />
    );

    const summary = screen.getByTestId('activity-hr-summary');
    expect(summary).toHaveTextContent('Min 92 bpm');
    expect(summary).toHaveTextContent('Avg 140 bpm');
    expect(summary).toHaveTextContent('Max 188 bpm');
  });

  it('prefers the pre-downsampling hrSummary prop when provided', () => {
    renderWithClient(
      <ActivityHeartRateChart
        data={[makePoint(120, 0), makePoint(120, 1), makePoint(120, 2)]}
        hrSummary={{ min: 98, avg: 121, max: 180 }}
        xAxisMode="timeOfDay"
        getXAxisDataKey={() => 'timestamp'}
        getXAxisLabel={() => 'Time'}
        distanceUnit="km"
      />
    );

    const summary = screen.getByTestId('activity-hr-summary');
    expect(summary).toHaveTextContent('Min 98 bpm');
    expect(summary).toHaveTextContent('Avg 121 bpm');
    expect(summary).toHaveTextContent('Max 180 bpm');
  });
});
