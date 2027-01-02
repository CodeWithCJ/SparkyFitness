import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { GpsTrackPoint, HealthMetricSamples } from '@workspace/shared';
import {
  defaultHeartRateZones,
  heartRateDisplayBands,
  resolveHeartRateZones,
} from '@workspace/shared';
import ActivityReportVisualizer from '@/pages/Reports/ActivityReportVisualizer';
import {
  useHealthMetricSamples,
  useWorkoutGpsPoints,
  useWorkoutHrZones,
  useWorkoutLaps,
} from '@/hooks/useGenericHealth';
import {
  useActivityDetailsQuery,
  useExerciseEntryById,
} from '@/hooks/Exercises/useExercises';
import { useResolvedHeartRateZones } from '@/hooks/Settings/useHeartRateZones';

// Has its own query; these tests are about the report.
jest.mock('@/pages/Reports/TrimActivityControls', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      options?: string | ({ defaultValue?: string } & Record<string, unknown>)
    ) => {
      if (typeof options === 'string') return options;
      if (options?.defaultValue) {
        return options.defaultValue.replace(/{{(\w+)}}/g, (_m, name) =>
          String(options[name])
        );
      }
      return key;
    },
  }),
}));
jest.mock('@/i18n', () => ({
  __esModule: true,
  default: { t: (k: string) => k },
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    distanceUnit: 'km',
    convertDistance: (value: number) => value,
    loggingLevel: 'info',
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    water_display_unit: 'ml',
    timezone: 'UTC',
    timeFormat: '24h',
  }),
}));
jest.mock('@/hooks/Exercises/useExercises', () => ({
  useExerciseEntryById: jest.fn(),
  useActivityDetailsQuery: jest.fn(),
  useGroupedWorkoutSession: () => ({ data: undefined }),
}));
jest.mock('@/hooks/Exercises/useLinkedExercisesEntry', () => ({
  useLinkedExercisesEntry: (entry: unknown) => ({ entry, name: null }),
}));
jest.mock('@/hooks/useGenericHealth', () => ({
  useWorkoutGpsPoints: jest.fn(),
  useWorkoutLaps: jest.fn(),
  useWorkoutHrZones: jest.fn(),
  useHealthMetricSamples: jest.fn(),
}));
jest.mock('@/hooks/Settings/useHeartRateZones', () => ({
  useResolvedHeartRateZones: jest.fn(),
}));
jest.mock('@/components/ExerciseCharts/WorkoutSessionBreakdown', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/ExerciseCharts/ActivityPowerDynamicsCards', () => ({
  ActivityPowerCard: () => null,
  ActivityDynamicsCard: () => null,
}));
jest.mock('@/pages/Reports/ActivityReportMap', () => ({
  __esModule: true,
  default: () => <div data-testid="map" />,
}));
// The charts draw with recharts; what matters here is whether they appear and
// which axis/data they are given.
jest.mock('@/components/ExerciseCharts/ActivityPaceChart', () => ({
  ActivityPaceChart: ({
    data,
    xAxisMode,
    getXAxisDataKey,
  }: {
    data: unknown[];
    xAxisMode: string;
    getXAxisDataKey: () => string;
  }) => (
    <div
      data-testid="pace-chart"
      data-points={data.length}
      data-axis={xAxisMode}
      data-key={getXAxisDataKey()}
    />
  ),
}));
jest.mock('@/components/ExerciseCharts/ActivityHeartRateChart', () => ({
  ActivityHeartRateChart: ({
    data,
    xAxisMode,
    getXAxisDataKey,
    hrSummary,
  }: {
    data: unknown[];
    xAxisMode: string;
    getXAxisDataKey: () => string;
    hrSummary?: { min: number; avg: number; max: number } | null;
  }) => (
    <div
      data-testid="heart-rate-chart"
      data-points={data.length}
      data-axis={xAxisMode}
      data-key={getXAxisDataKey()}
      data-hr-summary={hrSummary ? JSON.stringify(hrSummary) : ''}
    />
  ),
}));
jest.mock('@/components/ExerciseCharts/ActivityHeartRateZoneChart', () => ({
  ActivityHeartRateZonesChart: ({
    data,
    zoneMethod,
  }: {
    data: Array<{ name: string; [key: string]: string | number }>;
    zoneMethod?: string | null;
  }) => (
    <div
      data-testid="hr-zones-chart"
      data-count={data.length}
      data-method={zoneMethod ?? ''}
      data-zones={JSON.stringify(data)}
    />
  ),
}));

const point = (
  seconds: number,
  dist: number,
  extra: Partial<GpsTrackPoint> = {}
): GpsTrackPoint => ({
  t: new Date(Date.UTC(2026, 9, 6, 7, 0, seconds)).toISOString(),
  lat: 51.5 + dist / 111_194.9,
  lon: -0.12,
  dist,
  ...extra,
});

const coordOnlyPoint = (
  seconds: number,
  metersNorth: number,
  extra: Partial<GpsTrackPoint> = {}
): GpsTrackPoint => ({
  t: new Date(Date.UTC(2026, 9, 6, 7, 0, seconds)).toISOString(),
  lat: 51.5 + metersNorth / 111_194.9,
  lon: -0.12,
  ...extra,
});

const mockGps = (points: GpsTrackPoint[] | undefined) =>
  (useWorkoutGpsPoints as jest.Mock).mockReturnValue({
    data: points ? { points } : undefined,
    isLoading: false,
  });

const mockResolvedZones = (
  overrides?: Partial<ReturnType<typeof useResolvedHeartRateZones>>
) => {
  const resolved = defaultHeartRateZones();
  (useResolvedHeartRateZones as jest.Mock).mockReturnValue({
    resolved,
    isDefault: false,
    displayZones: 5 as const,
    bands: heartRateDisplayBands(resolved.zones, 5),
    ...overrides,
  });
};

const sampleHrBuckets: HealthMetricSamples[] = [
  {
    id: 'hms-1',
    user_id: 'user-1',
    metric: 'heart_rate',
    entry_date: '2026-10-06',
    source_provider: 'health_connect',
    device_name: null,
    samples: [
      { t: '2026-10-06T07:00:00.000Z', bpm: 120 },
      { t: '2026-10-06T07:00:30.000Z', bpm: 145 },
      { t: '2026-10-06T07:01:00.000Z', bpm: 160 },
      { t: '2026-10-06T07:01:30.000Z', bpm: 165 },
    ],
  } as unknown as HealthMetricSamples,
];

const baseEntry = {
  id: 'entry-1',
  entry_date: '2026-10-06',
  entry_time: '07:00:00',
  record_timezone: 'UTC',
  duration_minutes: 30,
  exercise_name: 'Outdoor Run',
  category: 'cardio',
  distance: 5,
  calories_burned: 300,
};

describe('ActivityReportVisualizer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useExerciseEntryById as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
    });
    (useActivityDetailsQuery as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
    });
    (useWorkoutHrZones as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
    });
    (useHealthMetricSamples as jest.Mock).mockReturnValue({
      data: undefined,
    });
    (useWorkoutLaps as jest.Mock).mockReturnValue({ data: undefined });
    mockResolvedZones();
  });

  describe('time in Zone 2 while running', () => {
    const at = (seconds: number) => point(seconds, 0).t;
    const lap = (lap_type: string | null, from: number, to: number) => ({
      lap_index: from,
      lap_type,
      start_time: at(from),
      end_time: at(to),
      duration_seconds: to - from,
      distance_meters: 100,
    });
    const renderRun = (laps: unknown[]) => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: { ...baseEntry, activity_sport: 'running' },
        isLoading: false,
      });
      (useWorkoutLaps as jest.Mock).mockReturnValue({ data: laps });
      // A max heart rate of 200 puts zone 2 at 120 to 139 bpm.
      mockResolvedZones({
        resolved: resolveHeartRateZones({
          settings: { maxHeartRate: 200 },
          today: '2026-08-01',
        }),
      });
      mockGps(
        [125, 125, 125, 130, 130, 130, 150, 125].map((hr, i) =>
          point(i * 10, i * 30, { hr })
        )
      );
      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="garmin"
        />
      );
    };

    it('leaves out the walking laps', () => {
      renderRun([lap('warmup', 0, 30), lap('active', 30, 70)]);
      expect(screen.getByTestId('zone2-share')).toHaveTextContent(
        'While running: 75% in Zone 2 (120 to 139 bpm), 25% above it and 0% below it.'
      );
    });

    it('is not shown when a lap has no kind', () => {
      renderRun([lap(null, 0, 30), lap('active', 30, 70)]);
      expect(screen.queryByTestId('zone2-share')).toBeNull();
    });
  });

  describe('outdoor variant', () => {
    it('shows a pace chart against distance for a route with speed', () => {
      mockGps([
        point(0, 0, { speed: 3 }),
        point(10, 30, { speed: 3 }),
        point(20, 60, { speed: 3.1 }),
      ]);
      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="manual"
          variant="outdoor"
        />
      );
      const chart = screen.getByTestId('pace-chart');
      expect(chart).toHaveAttribute('data-points', '3');
      expect(chart).toHaveAttribute('data-axis', 'distance');
      expect(chart).toHaveAttribute('data-key', 'distance');
    });

    it('derives speed and distance for coordinate-only GPS routes without device speed', () => {
      mockGps([
        coordOnlyPoint(0, 0),
        coordOnlyPoint(15, 75),
        coordOnlyPoint(30, 150),
        coordOnlyPoint(45, 225),
        coordOnlyPoint(60, 300),
      ]);
      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="outdoor"
        />
      );
      const chart = screen.getByTestId('pace-chart');
      expect(Number(chart.getAttribute('data-points'))).toBeGreaterThanOrEqual(
        3
      );
      expect(chart).toHaveAttribute('data-axis', 'distance');
      expect(chart).toHaveAttribute('data-key', 'distance');
    });

    it('has no pace chart when the track carries no speed', () => {
      mockGps([point(0, 0), point(10, 30), point(20, 60)]);
      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="manual"
          variant="outdoor"
        />
      );
      expect(screen.queryByTestId('pace-chart')).toBeNull();
    });

    it('has no pace chart without a route', () => {
      mockGps(undefined);
      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="manual"
          variant="outdoor"
        />
      );
      expect(screen.queryByTestId('pace-chart')).toBeNull();
    });

    it('renders source-neutral no-route text without mentioning Apple Health', () => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: baseEntry,
        isLoading: false,
      });
      mockGps(undefined);
      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="outdoor"
        />
      );
      expect(
        screen.getByText(
          'No GPS route stored. Indoor workouts do not have one, and a workout synced from another app only has a route if that app shared it.'
        )
      ).toBeInTheDocument();
      expect(screen.queryByText(/Apple Health/i)).not.toBeInTheDocument();
    });
  });

  describe('full variant HR fallback, HR-zone fallback, and cycling speed', () => {
    it('falls back to clipped all-day workoutHrSeries in variant="full" when GPS lacks HR', () => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: baseEntry,
        isLoading: false,
      });
      mockGps([
        coordOnlyPoint(0, 0),
        coordOnlyPoint(30, 150),
        coordOnlyPoint(60, 300),
      ]);
      (useHealthMetricSamples as jest.Mock).mockReturnValue({
        data: sampleHrBuckets,
      });

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="full"
        />
      );

      const hrChart = screen.getByTestId('heart-rate-chart');
      expect(hrChart).toHaveAttribute('data-points', '4');
      expect(hrChart).toHaveAttribute('data-axis', 'timeOfDay');

      // Switching the X-axis to distance keeps the distance-less workoutHrSeries on timeOfDay.
      fireEvent.click(
        screen.getByRole('button', { name: 'reports.activityReport.distance' })
      );
      expect(screen.getByTestId('pace-chart')).toHaveAttribute(
        'data-axis',
        'distance'
      );
      expect(screen.getByTestId('heart-rate-chart')).toHaveAttribute(
        'data-axis',
        'timeOfDay'
      );
    });

    it('computes client-side 5-zone breakdown when stored zones are empty and HR series has > 1 sample', () => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: baseEntry,
        isLoading: false,
      });
      mockGps(undefined);
      (useWorkoutHrZones as jest.Mock).mockReturnValue({
        data: [],
        isLoading: false,
      });
      (useHealthMetricSamples as jest.Mock).mockReturnValue({
        data: sampleHrBuckets,
      });

      // Target user (e.g. delegate view) with custom resolved zones from profile DOB (maxHr 170 -> floors [85, 102, 119, 136, 153])
      const targetResolved = resolveHeartRateZones({
        settings: { maxHeartRate: 170 },
        today: '2026-10-06',
      });
      mockResolvedZones({
        resolved: targetResolved,
        isDefault: false,
        bands: heartRateDisplayBands(targetResolved.zones, 5),
      });

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="full"
        />
      );

      const zonesChart = screen.getByTestId('hr-zones-chart');
      expect(zonesChart).toHaveAttribute('data-method', '');
      const parsed = JSON.parse(
        zonesChart.getAttribute('data-zones') || '[]'
      ) as Array<{ name: string; [key: string]: string | number }>;
      // 120 bpm (30s -> Z3 >=119), 145 bpm (30s -> Z4 >=136), 160 bpm (30s -> Z5 >=153)
      expect(parsed).toEqual([
        {
          name: 'Zone 3 (119 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
        {
          name: 'Zone 4 (136 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
        {
          name: 'Zone 5 (153 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
      ]);
    });

    it('prefers stored exercise_entry_hr_zones whenever non-empty', () => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: baseEntry,
        isLoading: false,
      });
      mockGps(undefined);
      (useWorkoutHrZones as jest.Mock).mockReturnValue({
        data: [
          {
            zone_index: 2,
            zone_lower_bpm: 110,
            seconds_in_zone: 900,
            zone_method: 'device',
          },
        ],
        isLoading: false,
      });
      (useHealthMetricSamples as jest.Mock).mockReturnValue({
        data: sampleHrBuckets,
      });

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="garmin"
          variant="full"
        />
      );

      const zonesChart = screen.getByTestId('hr-zones-chart');
      expect(zonesChart).toHaveAttribute('data-method', 'device');
      expect(zonesChart).toHaveAttribute('data-count', '1');
      expect(zonesChart.getAttribute('data-zones')).toContain(
        'Zone 2 (110 bpm)'
      );
    });

    it('waits until resolved zones load before showing client-side fallback zones', () => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: baseEntry,
        isLoading: false,
      });
      mockGps(undefined);
      (useWorkoutHrZones as jest.Mock).mockReturnValue({
        data: [],
        isLoading: false,
      });
      (useHealthMetricSamples as jest.Mock).mockReturnValue({
        data: sampleHrBuckets,
      });
      mockResolvedZones({ isDefault: true });

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="full"
        />
      );

      expect(screen.queryByTestId('hr-zones-chart')).toBeNull();
    });

    it('computes client-side fallback zones from GPS track HR samples when stored zones are empty', () => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: baseEntry,
        isLoading: false,
      });
      mockGps([
        coordOnlyPoint(0, 0, { hr: 140 }),
        coordOnlyPoint(30, 150, { hr: 155 }),
        coordOnlyPoint(60, 300, { hr: 165 }),
      ]);
      (useWorkoutHrZones as jest.Mock).mockReturnValue({
        data: [],
        isLoading: false,
      });

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="outdoor"
        />
      );

      const zonesChart = screen.getByTestId('hr-zones-chart');
      const parsed = JSON.parse(
        zonesChart.getAttribute('data-zones') || '[]'
      ) as Array<{ name: string; [key: string]: string | number }>;
      // Default 190 bpm floors [95, 114, 133, 152, 171]: 140 bpm (30s -> Z3), 155 bpm (30s -> Z4)
      expect(parsed).toEqual([
        {
          name: 'Zone 3 (133 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
        {
          name: 'Zone 4 (152 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
      ]);
    });

    it('shows Avg Speed card in km/h for cycling workouts and hides it for runs', () => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: {
          ...baseEntry,
          exercise_name: 'Outdoor Cycling',
          activity_sport: 'cycling',
          distance: 15,
          duration_minutes: 45,
          avg_speed_mps: null,
        },
        isLoading: false,
      });
      mockGps(undefined);

      const { rerender } = render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="full"
        />
      );

      expect(screen.getByText('Avg Speed')).toBeInTheDocument();
      expect(screen.getByText('20.0 km/h')).toBeInTheDocument();

      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: {
          ...baseEntry,
          exercise_name: 'Morning Run',
          activity_sport: 'running',
        },
        isLoading: false,
      });
      rerender(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="full"
        />
      );
      expect(screen.queryByText('Avg Speed')).not.toBeInTheDocument();
    });

    it('includes stopped intervals in cycling Avg Speed fallback when distance and duration are absent', () => {
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: {
          ...baseEntry,
          exercise_name: 'Indoor Cycling',
          activity_sport: 'cycling',
          distance: null,
          duration_minutes: null,
          elapsed_time_seconds: null,
          avg_speed_mps: null,
        },
        isLoading: false,
      });
      // 30 s moving at 5 m/s + 30 s stopped at 0 m/s with no distance -> 2.5 m/s = 9.0 km/h (not 18.0 km/h)
      mockGps([
        {
          t: new Date(Date.UTC(2026, 9, 6, 7, 0, 0)).toISOString(),
          speed: 5,
          dist: 0,
        },
        {
          t: new Date(Date.UTC(2026, 9, 6, 7, 0, 30)).toISOString(),
          speed: 0,
          dist: 0,
        },
        {
          t: new Date(Date.UTC(2026, 9, 6, 7, 1, 0)).toISOString(),
          speed: 0,
          dist: 0,
        },
      ]);

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="health_connect"
          variant="full"
        />
      );

      expect(screen.getByText('Avg Speed')).toBeInTheDocument();
      expect(screen.getByText('9.0 km/h')).toBeInTheDocument();
    });

    it('passes pre-downsampling HR summary to ActivityHeartRateChart for >100 provider samples with an index-1 peak', () => {
      const startMs = Date.UTC(2026, 9, 6, 7, 0, 0);
      const metrics = Array.from({ length: 120 }, (_, i) => ({
        metrics: [String(startMs + i * 1000), String(i === 1 ? 180 : 120)],
      }));
      (useActivityDetailsQuery as jest.Mock).mockReturnValue({
        data: {
          activity: {
            activity: { activityName: 'Garmin Run' },
            details: {
              metricDescriptors: [
                { metricsIndex: 0, key: 'directTimestamp' },
                { metricsIndex: 1, key: 'directHeartRate' },
              ],
              activityDetailMetrics: metrics,
            },
          },
        },
        isLoading: false,
      });
      mockGps(undefined);

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="garmin"
          variant="full"
        />
      );

      const hrChart = screen.getByTestId('heart-rate-chart');
      expect(hrChart).toHaveAttribute(
        'data-hr-summary',
        JSON.stringify({ min: 120, avg: 121, max: 180 })
      );
    });

    it('computes full 7,200 s zone time from unsampled 2-hour provider activityDetailMetrics while keeping the HR chart downsampled to ~50 points', () => {
      const startMs = Date.UTC(2026, 9, 6, 7, 0, 0);
      const metrics = Array.from({ length: 7201 }, (_, i) => ({
        metrics: [String(startMs + i * 1000), '140'],
      }));
      (useActivityDetailsQuery as jest.Mock).mockReturnValue({
        data: {
          activity: {
            activity: { activityName: 'Garmin Long Run' },
            details: {
              metricDescriptors: [
                { metricsIndex: 0, key: 'directTimestamp' },
                { metricsIndex: 1, key: 'directHeartRate' },
              ],
              activityDetailMetrics: metrics,
            },
          },
        },
        isLoading: false,
      });
      (useWorkoutHrZones as jest.Mock).mockReturnValue({
        data: [],
        isLoading: false,
      });
      mockGps(undefined);

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="garmin"
          variant="full"
        />
      );

      // Chart stays downsampled (~50 points) so rendering remains lightweight.
      const hrChart = screen.getByTestId('heart-rate-chart');
      expect(hrChart).toHaveAttribute('data-points', '51');
      expect(hrChart).toHaveAttribute(
        'data-hr-summary',
        JSON.stringify({ min: 140, avg: 140, max: 140 })
      );

      // Zone breakdown uses the full unsampled 7,201-sample series -> 7,200 s (not 3,000 s).
      const zonesChart = screen.getByTestId('hr-zones-chart');
      const parsed = JSON.parse(
        zonesChart.getAttribute('data-zones') || '[]'
      ) as Array<{ name: string; [key: string]: string | number }>;
      expect(parsed).toEqual([
        {
          name: 'Zone 3 (133 bpm)',
          'reports.activityReport.timeInZoneS': 7200,
        },
      ]);
    });

    it('falls back to workoutHrSeries for zones when provider activityDetailMetrics has no HR descriptor', () => {
      const startMs = Date.UTC(2026, 9, 6, 7, 0, 0);
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: baseEntry,
        isLoading: false,
      });
      (useActivityDetailsQuery as jest.Mock).mockReturnValue({
        data: {
          activity: {
            activity: { activityName: 'Garmin Run No HR' },
            details: {
              metricDescriptors: [
                { metricsIndex: 0, key: 'directTimestamp' },
                { metricsIndex: 1, key: 'sumDistance' },
              ],
              activityDetailMetrics: [
                { metrics: [String(startMs), '0'] },
                { metrics: [String(startMs + 30_000), '150'] },
                { metrics: [String(startMs + 60_000), '300'] },
              ],
            },
          },
        },
        isLoading: false,
      });
      (useWorkoutHrZones as jest.Mock).mockReturnValue({
        data: [],
        isLoading: false,
      });
      (useHealthMetricSamples as jest.Mock).mockReturnValue({
        data: sampleHrBuckets,
      });
      mockGps(undefined);

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="garmin"
          variant="full"
        />
      );

      const zonesChart = screen.getByTestId('hr-zones-chart');
      const parsed = JSON.parse(
        zonesChart.getAttribute('data-zones') || '[]'
      ) as Array<{ name: string; [key: string]: string | number }>;
      // Default 190 bpm floors [95, 114, 133, 152, 171]: 120 bpm (30s -> Z2), 145 bpm (30s -> Z3), 160 bpm (30s -> Z4)
      expect(parsed).toEqual([
        {
          name: 'Zone 2 (114 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
        {
          name: 'Zone 3 (133 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
        {
          name: 'Zone 4 (152 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
      ]);
    });

    it('falls back to multi-sample workoutHrSeries for zones when provider activityDetailMetrics has only 1 HR sample', () => {
      const startMs = Date.UTC(2026, 9, 6, 7, 0, 0);
      (useExerciseEntryById as jest.Mock).mockReturnValue({
        data: baseEntry,
        isLoading: false,
      });
      (useWorkoutHrZones as jest.Mock).mockReturnValue({
        data: [],
        isLoading: false,
      });
      (useHealthMetricSamples as jest.Mock).mockReturnValue({
        data: sampleHrBuckets,
      });
      mockGps(undefined);

      const expectedZones = [
        {
          name: 'Zone 2 (114 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
        {
          name: 'Zone 3 (133 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
        {
          name: 'Zone 4 (152 bpm)',
          'reports.activityReport.timeInZoneS': 30,
        },
      ];

      // Case A: 120 provider samples with only index 1 carrying valid HR (dropped by chart downsampling)
      const downsampledSingleHrMetrics = Array.from(
        { length: 120 },
        (_, i) => ({
          metrics: [String(startMs + i * 1000), i === 1 ? '140' : '0'],
        })
      );
      (useActivityDetailsQuery as jest.Mock).mockReturnValue({
        data: {
          activity: {
            activity: { activityName: 'Garmin Single HR Sample' },
            details: {
              metricDescriptors: [
                { metricsIndex: 0, key: 'directTimestamp' },
                { metricsIndex: 1, key: 'directHeartRate' },
              ],
              activityDetailMetrics: downsampledSingleHrMetrics,
            },
          },
        },
        isLoading: false,
      });

      const { rerender } = render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="garmin"
          variant="full"
        />
      );

      expect(
        JSON.parse(
          screen.getByTestId('hr-zones-chart').getAttribute('data-zones') ||
            '[]'
        )
      ).toEqual(expectedZones);

      // Case B: single provider row with valid HR (kept in heartRateData, length === 1)
      (useActivityDetailsQuery as jest.Mock).mockReturnValue({
        data: {
          activity: {
            activity: { activityName: 'Garmin Single Row HR' },
            details: {
              metricDescriptors: [
                { metricsIndex: 0, key: 'directTimestamp' },
                { metricsIndex: 1, key: 'directHeartRate' },
              ],
              activityDetailMetrics: [{ metrics: [String(startMs), '140'] }],
            },
          },
        },
        isLoading: false,
      });

      rerender(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="garmin"
          variant="full"
        />
      );

      expect(
        JSON.parse(
          screen.getByTestId('hr-zones-chart').getAttribute('data-zones') ||
            '[]'
        )
      ).toEqual(expectedZones);
    });

    it('uses Strava elapsed_time rather than moving_time for legacy cycling Avg Speed fallback', () => {
      (useActivityDetailsQuery as jest.Mock).mockReturnValue({
        data: {
          activity: {
            activity: {
              name: 'Morning Ride',
              sport_type: 'Ride',
              distance: 10000,
              moving_time: 1800,
              elapsed_time: 3600,
            },
          },
        },
        isLoading: false,
      });
      mockGps(undefined);

      render(
        <ActivityReportVisualizer
          exerciseEntryId="entry-1"
          providerName="strava"
          variant="full"
        />
      );

      expect(screen.getByText('Avg Speed')).toBeInTheDocument();
      expect(screen.getByText('10.0 km/h')).toBeInTheDocument();
    });
  });
});
