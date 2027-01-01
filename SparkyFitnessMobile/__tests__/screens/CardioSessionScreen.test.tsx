import React from 'react';
import {
  fireEvent,
  act,
  render,
  waitFor,
  within,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import type {
  ExerciseActivityQueryItem,
  HeartRateZonesResponse,
} from '@workspace/shared';

import CardioSessionScreen from '../../src/screens/CardioSessionScreen';
import { useCardioSessionDetail } from '../../src/hooks/useCardioSessionDetail';
import { shareRouteAsGpx } from '../../src/services/gpxExport';
import { saveActivityAsRoute } from '../../src/services/routeService';
import { initializeI18n } from '../../src/localization/i18n';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import type { RootStackScreenProps } from '../../src/types/navigation';

const mockGetQueryData = jest.fn();
// Has its own query; these tests are about the screen around it.
jest.mock('../../src/components/TrimActivityRow', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ getQueryData: mockGetQueryData }),
}));
jest.mock('../../src/services/fitnessTestService', () => ({
  useFitnessTests: jest.fn(() => ({
    tests: [],
    latest: null,
    loaded: true,
    isLoading: false,
    refetch: jest.fn(),
  })),
}));
jest.mock('../../src/services/gpxExport', () => ({
  shareRouteAsGpx: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../../src/services/routeService', () => ({
  saveActivityAsRoute: jest.fn(),
}));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

// The program badge reads the run program query; it has its own tests.
jest.mock('../../src/components/recording/ActivityFitnessTestCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../../src/components/recording/ProgramWorkoutBadge', () => ({
  __esModule: true,
  default: () => null,
}));
// The power and dynamics cards read preferences and have their own tests; here
// they only prove the screen hands them the stored trackpoints.
jest.mock('../../src/components/exerciseStats/RunningPowerCard', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ points }: { points: unknown[] }) => (
      <Text>{`power card: ${points.length} points`}</Text>
    ),
  };
});
jest.mock('../../src/components/exerciseStats/CyclingPowerCard', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ points }: { points: unknown[] }) => (
      <Text>{`ride power card: ${points.length} points`}</Text>
    ),
  };
});
jest.mock('../../src/components/exerciseStats/RunningDynamicsCard', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ points }: { points: unknown[] }) => (
      <Text>{`dynamics card: ${points.length} points`}</Text>
    ),
  };
});
jest.mock('../../src/hooks/useBestEfforts', () => ({
  useBestEfforts: () => ({
    efforts: [
      {
        id: '1k',
        distanceMeters: 1000,
        seconds: 250,
        activityId: 'run-1',
        activityName: 'Morning Run',
        achievedAt: '2026-09-26',
        startMeters: 0,
        endMeters: 1000,
      },
    ],
    runsAnalyzed: 1,
    truncated: false,
    isLoading: false,
    isError: false,
  }),
}));
const mockTemperatureUnit = jest.fn(() => 'celsius');
jest.mock('../../src/hooks/useTemperatureUnit', () => ({
  useTemperatureUnit: () => mockTemperatureUnit(),
}));
const mockPowerCurve = jest.fn((_enabled: boolean) => ({
  data: undefined as unknown,
  isLoading: false,
  isError: false,
}));
jest.mock('../../src/hooks/usePowerCurve', () => ({
  usePowerCurve: (enabled: boolean) => mockPowerCurve(enabled),
}));
jest.mock('../../src/hooks/useCardioSessionDetail', () => ({
  useCardioSessionDetail: jest.fn(),
}));
const mockUseScreenHeader = jest.fn((_config: object) => null);
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: (config: object) => mockUseScreenHeader(config),
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
// Each variable resolves to its own name, so a test can tell the charts apart.
jest.mock('uniwind', () => ({
  useCSSVariable: (keys: string | string[]) => keys,
  useUniwind: () => ({ theme: 'light' }),
}));
// The shoe picker reads the shoe list and the entry; it has its own tests.
jest.mock('../../src/components/ShoePickerCard', () => ({
  __esModule: true,
  default: () => null,
}));
// The VO2 estimate switch reads the entry and saves through its own mutation;
// it has its own tests, including which entries count as runs. This stub shows
// which entry the screen hands it.
jest.mock('../../src/components/Vo2EstimateForEntry', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ exerciseEntryId }: { exerciseEntryId: string }) => (
      <Text testID="vo2-estimate-for-entry">{exerciseEntryId}</Text>
    ),
  };
});
// The notes card reads the entry and saves through its own mutation; it has
// its own tests. This stub shows which entry the screen hands it.
jest.mock('../../src/components/WorkoutNotesCard', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    WorkoutNotesForEntry: ({
      exerciseEntryId,
    }: {
      exerciseEntryId: string;
    }) => <Text testID="workout-notes-for-entry">{exerciseEntryId}</Text>,
  };
});
// The link row reads the entry and opens its own sheet; it has its own tests.
let mockLinkSavingChange: ((saving: boolean) => void) | undefined;
jest.mock('../../src/components/LinkSyncedWorkoutCard', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    LinkSyncedWorkoutForEntry: ({
      exerciseEntryId,
      onSavingChange,
    }: {
      exerciseEntryId: string;
      onSavingChange?: (saving: boolean) => void;
    }) => {
      mockLinkSavingChange = onSavingChange;
      return <Text testID="link-workout-for-entry">{exerciseEntryId}</Text>;
    },
  };
});
// The chart draws with Skia; its data handling is covered by the hook tests.
jest.mock('../../src/components/exerciseStats/HeartRateChart', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ data }: { data: unknown[] }) => (
      <View testID="heart-rate-chart" accessibilityHint={String(data.length)} />
    ),
  };
});

jest.mock('../../src/components/exerciseStats/PaceChart', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ data }: { data: unknown[] }) => (
      <View testID="pace-chart" accessibilityHint={String(data.length)} />
    ),
  };
});

const mockZoneBands = [{ minBpm: 0, maxBpm: 120, color: '#3b82f6' }];
jest.mock('../../src/hooks/useHeartRateZoneBands', () => ({
  useHeartRateZoneBands: () => mockZoneBands,
}));

const DEFAULT_USER_HR_ZONES: HeartRateZonesResponse = {
  settings: {
    max_heart_rate: 190,
    resting_heart_rate: null,
    method: 'percent_max',
    custom_floors: null,
    display_zones: 5,
  },
  resolved: {
    max_hr: 190,
    max_hr_source: 'user',
    resting_hr: null,
    method: 'percent_max',
    effective_method: 'percent_max',
    zones: [
      { zone: 1, lower_bpm: 95, upper_bpm: 113 },
      { zone: 2, lower_bpm: 114, upper_bpm: 132 },
      { zone: 3, lower_bpm: 133, upper_bpm: 151 },
      { zone: 4, lower_bpm: 152, upper_bpm: 170 },
      { zone: 5, lower_bpm: 171, upper_bpm: null },
    ],
  },
};
const mockUseHeartRateZones = jest.fn(
  (
    _enabled?: boolean
  ): {
    zones: HeartRateZonesResponse | undefined;
    isLoading: boolean;
    isError: boolean;
    refetch: jest.Mock;
  } => ({
    zones: DEFAULT_USER_HR_ZONES,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })
);
jest.mock('../../src/hooks/useHeartRateZones', () => ({
  useHeartRateZones: (enabled?: boolean) => mockUseHeartRateZones(enabled),
}));

jest.mock('../../src/components/exerciseStats/ActivityMetricChart', () => {
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    default: ({
      primary,
      overlay,
      x,
      xAxisCaption,
      bands,
      selectedIndex,
      onSelectIndex,
    }: {
      primary: { label: string; values: (number | null)[] };
      overlay?: { label: string } | null;
      x: number[];
      xAxisCaption: string;
      bands?: unknown[];
      selectedIndex?: number | null;
      onSelectIndex?: (index: number | null) => void;
    }) => (
      <View
        testID={`metric-chart-${primary.label}`}
        // Handed through so a test can scrub and read the lap shading.
        {...{ bands, selectedIndex, onSelectIndex }}
        zoneBands={(primary as { zoneBands?: unknown }).zoneBands}
        accessibilityHint={primary.values.join(',')}
        accessibilityLabel={overlay ? `overlay ${overlay.label}` : 'no overlay'}
        accessibilityValue={{ text: x.join(',') }}
      >
        <Text>{xAxisCaption}</Text>
      </View>
    ),
  };
});

// The real map needs native views; this one shows what it was asked to draw.
jest.mock('../../src/components/maps/RoutePreviewMapSurface', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ markers }: { markers: unknown[] }) => (
      <View testID="route-map-surface" {...{ markers }} />
    ),
  };
});

const mockDetail = useCardioSessionDetail as jest.MockedFunction<
  typeof useCardioSessionDetail
>;
type Detail = ReturnType<typeof useCardioSessionDetail>;

const SESSION = {
  id: 'run-1',
  exerciseName: 'Morning Run',
  entryDate: '2026-09-26',
  distanceFormatted: 5.2,
  durationMinutes: 31,
  formattedPace: '5:58 /km',
  avgHeartRate: 148.4,
  caloriesBurned: 402,
} as ExerciseActivityQueryItem;

function detail(overrides: Partial<Detail> = {}): Detail {
  const base = {
    route: [
      { t: '2026-09-26T07:00:00Z', lat: 51.5, lon: -0.1 },
      { t: '2026-09-26T07:10:00Z', lat: 51.51, lon: -0.11 },
    ],
    heartRate: [
      { timestamp: 0, bpm: 130, elapsedMinutes: 0 },
      { timestamp: 60_000, bpm: 170, elapsedMinutes: 1 },
    ],
    zones: [
      { zone: 1, lowerBpm: 100, upperBpm: 120, seconds: 600, share: 0.4 },
      { zone: 2, lowerBpm: 120, upperBpm: 140, seconds: 900, share: 0.6 },
    ],
    laps: [],
    isRouteLoading: false,
    isHeartRateLoading: false,
    isZonesLoading: false,
    isError: false,
    ...overrides,
  };
  // Outdoors the track is the route; an indoor test passes its own.
  return { ...base, track: overrides.track ?? base.route } as Detail;
}

const props = (session = SESSION) =>
  ({
    navigation: {},
    route: {
      key: 'CardioSession',
      name: 'CardioSession',
      params: { session, distanceUnit: 'km' },
    },
  }) as unknown as RootStackScreenProps<'CardioSession'>;

describe('CardioSessionScreen', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  describe('power curve', () => {
    // Two minutes of riding: 600 W for 10 s, then 200 W.
    const powerRoute = Array.from({ length: 121 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 8, 26, 7, 0, i)).toISOString(),
      lat: 51.5 + i / 20_000,
      lon: -0.1,
      power: i < 10 ? 600 : 200,
    }));
    const RIDE = { ...SESSION, id: 'ride-1', exerciseName: 'Evening Ride' };
    const best = (watts: number, activityId: string) => ({
      watts,
      activityId,
      activityName: 'A ride',
      entryDate: '2026-09-01',
    });

    it("sets a ride's power against the recent bests", () => {
      mockPowerCurve.mockReturnValue({
        data: {
          durations: [5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600],
          days: 90,
          recent: [
            best(600, 'ride-1'),
            null,
            null,
            best(320, 'ride-0'),
            null,
            null,
            null,
            null,
            null,
            null,
          ],
          allTime: [],
          recentRides: 3,
          totalRides: 3,
        },
        isLoading: false,
        isError: false,
      });
      mockDetail.mockReturnValue(detail({ route: powerRoute }));
      const screen = render(<CardioSessionScreen {...props(RIDE)} />);
      expect(mockPowerCurve).toHaveBeenLastCalledWith(true);
      const sprint = within(screen.getByTestId('ride-power-row-5'));
      expect(sprint.getByText('600 W')).toBeTruthy();
      expect(sprint.getByText('Best in 90 days')).toBeTruthy();
      const minute = within(screen.getByTestId('ride-power-row-60'));
      // 50 s at 200 W after the 10 s sprint.
      expect(minute.getByText('267 W')).toBeTruthy();
      expect(minute.getByText('Best 320 W')).toBeTruthy();
      // The ride is two minutes long: no 5 or 20 minute row.
      expect(screen.queryByTestId('ride-power-row-300')).toBeNull();
    });

    it('leaves a run, or a ride without power, without one', () => {
      mockDetail.mockReturnValue(detail({ route: powerRoute }));
      const run = render(<CardioSessionScreen {...props()} />);
      expect(run.queryByTestId('ride-power-curve')).toBeNull();
      expect(mockPowerCurve).toHaveBeenLastCalledWith(false);

      mockDetail.mockReturnValue(
        detail({ route: powerRoute.map(({ power: _power, ...p }) => p) })
      );
      const ride = render(<CardioSessionScreen {...props(RIDE)} />);
      expect(ride.queryByTestId('ride-power-curve')).toBeNull();
    });
  });

  it('draws pace over distance for a route with enough movement', () => {
    // 4 m/s for 5 minutes, a fix every 10 s.
    const route = Array.from({ length: 31 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 8, 26, 7, 0, i * 10)).toISOString(),
      lat: 51.5 + (i * 40) / 111_194.9,
      lon: -0.1,
    }));
    mockDetail.mockReturnValue(detail({ route }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.getAllByText('Pace').length).toBeGreaterThan(1);
    // The track has pace, so it draws on the shared axis, not the old chart.
    expect(screen.getByTestId('metric-chart-Pace')).toBeTruthy();
    expect(screen.queryByTestId('pace-chart')).toBeNull();
    expect(screen.getByText('Best 4:10 /km')).toBeTruthy();
  });

  it('draws pace for an indoor track from the watch distance, with no map', () => {
    // A treadmill run: 4 m/s for 5 minutes, no GPS fixes.
    const track = Array.from({ length: 31 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 8, 26, 7, 0, i * 10)).toISOString(),
      dist: i * 40,
      hr: 140,
    }));
    mockDetail.mockReturnValue(detail({ route: [], track }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.getByTestId('metric-chart-Pace')).toBeTruthy();
    expect(screen.getByText('Best 4:10 /km')).toBeTruthy();
    expect(screen.getByText(/No GPS route stored/)).toBeTruthy();
    expect(screen.queryByTestId('export-gpx')).toBeNull();
  });

  it('shows the fastest kilometre of a run and marks it as the best ever', () => {
    // 4 m/s for 20 minutes, a fix every 10 s: 4800 m.
    const route = Array.from({ length: 121 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 8, 26, 7, 0, i * 10)).toISOString(),
      lat: 51.5 + (i * 40) / 111_194.9,
      lon: -0.1,
    }));
    mockDetail.mockReturnValue(detail({ route }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.getByText('Fastest stretches in this run')).toBeTruthy();
    expect(screen.getByText('Fastest 1 km')).toBeTruthy();
    expect(screen.getByText('Your best ever')).toBeTruthy();
  });

  it('leaves the best efforts out for an indoor run, whose distance is a pedometer estimate', () => {
    // 2.2 m/s for 30 minutes, a row every 10 s, and no route.
    const distanceSeries = Array.from({ length: 181 }, (_, i) => [
      i * 10,
      i * 10 * 2.2,
    ]);
    mockDetail.mockReturnValue(detail({ route: [], distanceSeries }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.queryByTestId('run-best-efforts')).toBeNull();
    expect(screen.queryByText('Your best ever')).toBeNull();
    expect(screen.getByTestId('pace-chart')).toBeTruthy();
  });

  it('leaves the best efforts out for a ride', () => {
    const route = Array.from({ length: 121 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 8, 26, 7, 0, i * 10)).toISOString(),
      lat: 51.5 + (i * 40) / 111_194.9,
      lon: -0.1,
    }));
    mockDetail.mockReturnValue(detail({ route }));
    const ride = {
      ...SESSION,
      id: 'ride-1',
      exerciseName: 'Bike Ride',
      category: 'cycling',
    } as ExerciseActivityQueryItem;
    const screen = render(<CardioSessionScreen {...props(ride)} />);
    expect(screen.queryByTestId('run-best-efforts')).toBeNull();
  });

  it('shows the notes card for the entry, synced workouts included (#3467)', () => {
    mockDetail.mockReturnValue(detail());
    const screen = render(<CardioSessionScreen {...props(SESSION)} />);
    expect(screen.getByTestId('workout-notes-for-entry').props.children).toBe(
      SESSION.id
    );
  });

  it('offers the workout link without an Edit button, as for a synced workout', () => {
    mockDetail.mockReturnValue(detail());
    const screen = render(<CardioSessionScreen {...props(SESSION)} />);
    expect(screen.getByTestId('link-workout-for-entry').props.children).toBe(
      SESSION.id
    );
  });

  it('hands the VO2 max estimate switch the entry, whatever its name says', () => {
    mockDetail.mockReturnValue(detail());
    const screen = render(
      <CardioSessionScreen
        {...props({
          ...SESSION,
          exerciseName: 'Morning activity',
        } as typeof SESSION)}
      />
    );
    expect(screen.getByTestId('vo2-estimate-for-entry').props.children).toBe(
      SESSION.id
    );
  });

  it('leaves out the pace card when the route is too short to read a pace from', () => {
    mockDetail.mockReturnValue(detail());
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.queryByTestId('pace-chart')).toBeNull();
  });

  // A GymKit stair stepper in Apple Health: 17 min, 56 flights, 597 ft.
  const STAIRS = {
    id: 'stairs-1',
    exerciseName: 'Stair Climbing',
    entryDate: '2026-10-08',
    distanceFormatted: null,
    durationMinutes: 16.93,
    formattedPace: null,
    avgHeartRate: 157,
    caloriesBurned: 219,
    floorsClimbed: 56,
    elevationGainMeters: 181.9,
  } as ExerciseActivityQueryItem;

  const RUN_WITH_FORM = {
    ...STAIRS,
    id: 'run-form',
    exerciseName: 'Running',
    floorsClimbed: null,
    elevationGainMeters: null,
    avgCadence: 168,
    strideLengthCm: 104.3,
  } as ExerciseActivityQueryItem;

  it('shows floors climbed and elevation gain for a stair workout', () => {
    mockDetail.mockReturnValue(detail({ route: [] }));
    const screen = render(<CardioSessionScreen {...props(STAIRS)} />);

    expect(screen.getByText('Floors climbed')).toBeTruthy();
    expect(screen.getByText('56 floors')).toBeTruthy();
    expect(screen.getByText('Elevation gain')).toBeTruthy();
    expect(screen.getByText('182 m')).toBeTruthy();
    expect(screen.getByText('157 bpm')).toBeTruthy();
    expect(screen.getByText('219 kcal')).toBeTruthy();
  });

  it('shows elevation in feet when the distance unit is miles', () => {
    mockDetail.mockReturnValue(detail({ route: [] }));
    const imperial = {
      ...props(STAIRS),
      route: {
        key: 'CardioSession',
        name: 'CardioSession',
        params: { session: STAIRS, distanceUnit: 'miles' },
      },
    } as unknown as RootStackScreenProps<'CardioSession'>;
    const screen = render(<CardioSessionScreen {...imperial} />);

    // 181.9 m is the 597 ft Apple Fitness shows.
    expect(screen.getByText('597 ft')).toBeTruthy();
  });

  it('shows cadence and stride length for a run that has them', () => {
    mockDetail.mockReturnValue(detail());
    const run = {
      ...RUN_WITH_FORM,
    } as ExerciseActivityQueryItem;
    const screen = render(<CardioSessionScreen {...props(run)} />);

    expect(screen.getByText('Avg cadence')).toBeTruthy();
    expect(screen.getByText('168 spm')).toBeTruthy();
    expect(screen.getByText('Stride length')).toBeTruthy();
    expect(screen.getByText('1.04 m')).toBeTruthy();
  });

  it('passes the stored trackpoints to the power and dynamics cards', () => {
    mockDetail.mockReturnValue(detail());
    const screen = render(<CardioSessionScreen {...props(RUN_WITH_FORM)} />);

    expect(screen.getByText(/^power card: \d+ points$/)).toBeTruthy();
    expect(screen.getByText(/^dynamics card: \d+ points$/)).toBeTruthy();
  });

  it('shows stride length in feet when the distance unit is miles', () => {
    mockDetail.mockReturnValue(detail());
    const imperial = {
      ...props(RUN_WITH_FORM),
      route: {
        key: 'CardioSession',
        name: 'CardioSession',
        params: { session: RUN_WITH_FORM, distanceUnit: 'miles' },
      },
    } as unknown as RootStackScreenProps<'CardioSession'>;
    const screen = render(<CardioSessionScreen {...imperial} />);

    // 104.3 cm is 3.42 ft.
    expect(screen.getByText('3.42 ft')).toBeTruthy();
  });

  it('says "1 floor" for a single floor', () => {
    mockDetail.mockReturnValue(detail({ route: [] }));
    const screen = render(
      <CardioSessionScreen
        {...props({ ...STAIRS, floorsClimbed: 1 } as ExerciseActivityQueryItem)}
      />
    );

    expect(screen.getByText('1 floor')).toBeTruthy();
  });

  describe('weather', () => {
    const withWeather = (extra: Partial<ExerciseActivityQueryItem>) =>
      ({ ...STAIRS, ...extra }) as ExerciseActivityQueryItem;
    const imperial = (session: ExerciseActivityQueryItem) =>
      ({
        ...props(session),
        route: {
          key: 'CardioSession',
          name: 'CardioSession',
          params: { session, distanceUnit: 'miles' },
        },
      }) as unknown as RootStackScreenProps<'CardioSession'>;

    it('shows Celsius with the Celsius setting even with miles', () => {
      mockDetail.mockReturnValue(detail({ route: [] }));
      const screen = render(
        <CardioSessionScreen
          {...imperial(
            withWeather({ weatherTempCelsius: 10, weatherCondition: 'Clear' })
          )}
        />
      );

      expect(screen.getByText('10°C · Clear')).toBeTruthy();
    });

    it('shows the temperature and conditions at the start', () => {
      mockDetail.mockReturnValue(detail({ route: [] }));
      const screen = render(
        <CardioSessionScreen
          {...props(
            withWeather({
              weatherTempCelsius: 9.4,
              weatherCondition: 'Light rain',
            })
          )}
        />
      );

      expect(screen.getByText('Weather')).toBeTruthy();
      expect(screen.getByText('9°C · Light rain')).toBeTruthy();
    });

    it('shows Fahrenheit with the Fahrenheit setting', () => {
      mockTemperatureUnit.mockReturnValueOnce('fahrenheit');
      mockDetail.mockReturnValue(detail({ route: [] }));
      const screen = render(
        <CardioSessionScreen
          {...imperial(
            withWeather({ weatherTempCelsius: 10, weatherCondition: 'Clear' })
          )}
        />
      );

      expect(screen.getByText('50°F · Clear')).toBeTruthy();
    });

    it('treats 0° as a reading, not as missing', () => {
      mockDetail.mockReturnValue(detail({ route: [] }));
      const screen = render(
        <CardioSessionScreen
          {...props(
            withWeather({ weatherTempCelsius: 0, weatherCondition: null })
          )}
        />
      );

      expect(screen.getByText('0°C')).toBeTruthy();
    });

    it('leaves the tile out when there is no weather', () => {
      mockDetail.mockReturnValue(detail({ route: [] }));
      const screen = render(<CardioSessionScreen {...props(STAIRS)} />);

      expect(screen.queryByText('Weather')).toBeNull();
    });
  });

  describe('telemetry charts', () => {
    beforeEach(() => {
      __resetAppPreferencesStoreForTests();
    });

    // A minute of running with a reading every 10 s: climbing 2 m a step,
    // cadence 170-175 and power 240-290.
    const telemetryRoute = Array.from({ length: 7 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 8, 26, 7, 0, i * 10)).toISOString(),
      lat: 51.5 + (i * 40) / 111_194.9,
      lon: -0.1,
      alt: 100 + i * 2,
      cad: 170 + (i % 2) * 5,
      power: 240 + (i * 50) / 6,
    }));
    const RIDE = { ...SESSION, id: 'ride-1', exerciseName: 'Evening Ride' };

    it('draws elevation, cadence and power from the track', () => {
      mockDetail.mockReturnValue(detail({ route: telemetryRoute }));
      const screen = render(<CardioSessionScreen {...props()} />);

      expect(screen.getByText('Low 100 m')).toBeTruthy();
      expect(screen.getByText('High 112 m')).toBeTruthy();
      expect(
        screen.getByTestId('metric-chart-Elevation').props.accessibilityHint
      ).toBe('100,102,104,106,108,110,112');
      expect(screen.getByText('Avg 172 spm')).toBeTruthy();
      expect(screen.getByText('Max 175 spm')).toBeTruthy();
      expect(screen.getByTestId('metric-chart-Cadence')).toBeTruthy();
      expect(screen.getByText('Avg 265 W')).toBeTruthy();
      expect(screen.getByText('Max 290 W')).toBeTruthy();
      expect(screen.getByTestId('metric-chart-Power')).toBeTruthy();
      // No heart rate on the track: the stored-sample chart stays.
      expect(screen.getByTestId('heart-rate-chart')).toBeTruthy();
    });

    it('shows elevation in feet with the miles setting', () => {
      mockDetail.mockReturnValue(detail({ route: telemetryRoute }));
      const base = props();
      const screen = render(
        <CardioSessionScreen
          {...base}
          route={{
            ...base.route,
            params: { ...base.route.params, distanceUnit: 'miles' },
          }}
        />
      );
      expect(screen.getByText('Low 328 ft')).toBeTruthy();
      expect(screen.getByText('High 367 ft')).toBeTruthy();
    });

    it('leaves the charts out when the track has no such readings', () => {
      mockDetail.mockReturnValue(detail());
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(screen.queryByText('Elevation')).toBeNull();
      expect(screen.queryByText('Cadence')).toBeNull();
      expect(screen.queryByText('Power')).toBeNull();
      expect(screen.queryByTestId(/^metric-chart/)).toBeNull();
      expect(screen.queryByTestId('activity-chart-x-axis')).toBeNull();
    });

    it('lays a chosen metric over a chart and remembers it for the sport', () => {
      mockDetail.mockReturnValue(detail({ route: telemetryRoute }));
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(
        screen.getByTestId('metric-chart-Elevation').props.accessibilityLabel
      ).toBe('no overlay');

      fireEvent.press(screen.getByTestId('overlay-button-elevation'));
      // Only the other metrics this session has are offered.
      expect(screen.getByTestId('overlay-choice-elevation-none')).toBeTruthy();
      expect(screen.getByTestId('overlay-choice-elevation-pace')).toBeTruthy();
      expect(
        screen.queryByTestId('overlay-choice-elevation-elevation')
      ).toBeNull();
      expect(
        screen.queryByTestId('overlay-choice-elevation-heartRate')
      ).toBeNull();
      fireEvent.press(screen.getByTestId('overlay-choice-elevation-cadence'));

      expect(
        screen.getByTestId('metric-chart-Elevation').props.accessibilityLabel
      ).toBe('overlay Cadence');
      expect(screen.getByText('Overlay: Cadence')).toBeTruthy();
      expect(screen.queryByTestId('overlay-choice-elevation-none')).toBeNull();
      expect(useAppPreferencesStore.getState().activityChartOverlays).toEqual({
        running: { elevation: 'cadence' },
      });

      // Another run opens with the same overlay; a ride does not.
      screen.unmount();
      const run = render(<CardioSessionScreen {...props()} />);
      expect(
        run.getByTestId('metric-chart-Elevation').props.accessibilityLabel
      ).toBe('overlay Cadence');
      run.unmount();
      const ride = render(<CardioSessionScreen {...props(RIDE)} />);
      expect(
        ride.getByTestId('metric-chart-Elevation').props.accessibilityLabel
      ).toBe('no overlay');
    });

    it('clears an overlay with None', () => {
      useAppPreferencesStore
        .getState()
        .setActivityChartOverlay('running', 'power', 'elevation');
      mockDetail.mockReturnValue(detail({ route: telemetryRoute }));
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(
        screen.getByTestId('metric-chart-Power').props.accessibilityLabel
      ).toBe('overlay Elevation');

      fireEvent.press(screen.getByTestId('overlay-button-power'));
      fireEvent.press(screen.getByTestId('overlay-choice-power-none'));
      expect(
        screen.getByTestId('metric-chart-Power').props.accessibilityLabel
      ).toBe('no overlay');
      expect(useAppPreferencesStore.getState().activityChartOverlays).toEqual(
        {}
      );
    });

    it('ignores a remembered overlay this session has no data for', () => {
      useAppPreferencesStore
        .getState()
        .setActivityChartOverlay('running', 'power', 'heartRate');
      mockDetail.mockReturnValue(detail({ route: telemetryRoute }));
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(
        screen.getByTestId('metric-chart-Power').props.accessibilityLabel
      ).toBe('no overlay');
      expect(screen.getAllByText('Add overlay').length).toBeGreaterThan(0);
    });

    it('switches every chart between time and distance and remembers it', () => {
      mockDetail.mockReturnValue(detail({ route: telemetryRoute }));
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(screen.getAllByText('Minutes from start').length).toBeGreaterThan(
        2
      );
      expect(
        screen.getByTestId('metric-chart-Power').props.accessibilityValue.text
      ).toBe([0, 10, 20, 30, 40, 50, 60].map((sec) => sec / 60).join(','));

      fireEvent.press(
        within(screen.getByTestId('activity-chart-x-axis')).getByText(
          'Distance'
        )
      );
      expect(screen.queryByText('Minutes from start')).toBeNull();
      expect(
        screen.getAllByText('Kilometers from start').length
      ).toBeGreaterThan(2);
      const x = screen
        .getByTestId('metric-chart-Power')
        .props.accessibilityValue.text.split(',')
        .map(Number);
      expect(x[0]).toBe(0);
      expect(x[6]).toBeCloseTo(0.24, 2);
      expect(useAppPreferencesStore.getState().activityChartXAxis).toBe(
        'distance'
      );
    });

    describe('grade-adjusted pace and heart-rate drift', () => {
      // 40 minutes up a steady 5% hill at 3 m/s, a reading every 10 s; heart
      // rate 140 for the first half and 147 for the second.
      const hillRun = Array.from({ length: 241 }, (_, i) => ({
        t: new Date(Date.UTC(2026, 8, 26, 7, 0, i * 10)).toISOString(),
        lat: 51.5 + (i * 30) / 111_194.9,
        lon: -0.1,
        alt: 100 + i * 1.5,
        hr: i < 120 ? 140 : 147,
      }));

      it('gives a run its grade-adjusted pace and drift', () => {
        mockDetail.mockReturnValue(detail({ route: hillRun }));
        const screen = render(<CardioSessionScreen {...props()} />);
        const pace = screen.getByTestId('activity-chart-summary-pace');
        expect(within(pace).getByText(/^GAP \d+:\d\d \/km$/)).toBeTruthy();
        expect(within(pace).getByText(/grade-adjusted pace/)).toBeTruthy();
        // Grade-adjusted pace is an overlay, not a chart of its own.
        expect(
          screen.queryByTestId('activity-chart-gradeAdjustedPace')
        ).toBeNull();
        fireEvent.press(screen.getByTestId('overlay-button-pace'));
        fireEvent.press(
          screen.getByTestId('overlay-choice-pace-gradeAdjustedPace')
        );
        expect(
          screen.getByTestId('metric-chart-Pace').props.accessibilityLabel
        ).toBe('overlay Grade-adjusted pace');

        const heart = screen.getByTestId('activity-chart-summary-heartRate');
        expect(within(heart).getByText('Min 140 bpm')).toBeTruthy();
        expect(within(heart).getByText('Avg 144 bpm')).toBeTruthy();
        expect(within(heart).getByText('Max 147 bpm')).toBeTruthy();
        expect(within(heart).getByText(/^Drift 4\.\d%$/)).toBeTruthy();
        expect(within(heart).getByText(/crept up against pace/)).toBeTruthy();
      });

      it('gives a ride no grade-adjusted pace', () => {
        mockDetail.mockReturnValue(detail({ route: hillRun }));
        const screen = render(
          <CardioSessionScreen
            {...props({
              ...SESSION,
              id: 'ride-1',
              exerciseName: 'Evening Ride',
            })}
          />
        );
        expect(screen.queryByText(/^GAP /)).toBeNull();
        fireEvent.press(screen.getByTestId('overlay-button-pace'));
        expect(
          screen.queryByTestId('overlay-choice-pace-gradeAdjustedPace')
        ).toBeNull();
        // Drift still shows, against pace as the ride has no power.
        expect(screen.getByText(/^Drift 4\.\d%$/)).toBeTruthy();
      });
    });

    describe('scrubbing and laps', () => {
      const lap = (index: number, from: number, to: number) => ({
        lap_index: index,
        start_time: new Date(Date.UTC(2026, 8, 26, 7, 0, from)).toISOString(),
        end_time: new Date(Date.UTC(2026, 8, 26, 7, 0, to)).toISOString(),
        duration_seconds: to - from,
        distance_meters: 120,
        avg_heart_rate: 150 + index,
      });
      const laps = [lap(0, 0, 30), lap(1, 30, 60)] as unknown as Detail['laps'];

      it('reads every chart at the moment under the finger', () => {
        mockDetail.mockReturnValue(detail({ route: telemetryRoute, laps }));
        const screen = render(<CardioSessionScreen {...props()} />);
        expect(screen.getByText('Avg 265 W')).toBeTruthy();

        act(() => {
          screen.getByTestId('metric-chart-Power').props.onSelectIndex(4);
        });
        const power = screen.getByTestId('activity-chart-readout-power');
        expect(within(power).getByText('0:40')).toBeTruthy();
        expect(within(power).getByText('Lap 2')).toBeTruthy();
        expect(within(power).getByText('273 W')).toBeTruthy();
        const elevation = screen.getByTestId(
          'activity-chart-readout-elevation'
        );
        expect(within(elevation).getByText('108 m')).toBeTruthy();
        // Every chart draws its crosshair at the same reading.
        expect(
          screen.getByTestId('metric-chart-Cadence').props.selectedIndex
        ).toBe(4);
        expect(screen.queryByText('Avg 265 W')).toBeNull();

        act(() => {
          screen.getByTestId('metric-chart-Cadence').props.onSelectIndex(null);
        });
        expect(screen.queryByTestId('activity-chart-readout-power')).toBeNull();
        expect(screen.getByText('Avg 265 W')).toBeTruthy();
      });

      it('marks the scrubbed point on the route map', () => {
        mockDetail.mockReturnValue(detail({ route: telemetryRoute, laps }));
        const screen = render(<CardioSessionScreen {...props()} />);
        const markers = () =>
          screen.getByTestId('route-map-surface').props.markers as {
            point: { lat: number; lon: number };
            shape: string;
          }[];
        // Start and finish only.
        expect(markers()).toHaveLength(2);
        act(() => {
          screen.getByTestId('metric-chart-Power').props.onSelectIndex(3);
        });
        expect(markers()).toHaveLength(3);
        expect(markers()[2]?.point).toEqual({
          lat: telemetryRoute[3]?.lat,
          lon: -0.1,
        });
        act(() => {
          screen.getByTestId('metric-chart-Power').props.onSelectIndex(null);
        });
        expect(markers()).toHaveLength(2);
      });

      it('lists the laps and highlights a tapped lap on the charts', () => {
        mockDetail.mockReturnValue(detail({ route: telemetryRoute, laps }));
        const screen = render(<CardioSessionScreen {...props()} />);
        expect(screen.getByText('Laps')).toBeTruthy();
        // The headers carry the units.
        expect(screen.getByText('Dist (km)')).toBeTruthy();
        expect(screen.getByText('Pace (/km)')).toBeTruthy();
        expect(screen.getByTestId('lap-row-1')).toBeTruthy();
        expect(screen.getByText('151')).toBeTruthy();
        const bandsOf = () =>
          screen.getByTestId('metric-chart-Power').props.bands as {
            index: number;
            start: number;
            end: number;
            selected: boolean;
          }[];
        expect(bandsOf().map((band) => [band.index, band.end])).toEqual([
          [1, 0.5],
          [2, 1],
        ]);
        expect(bandsOf().some((band) => band.selected)).toBe(false);

        fireEvent.press(screen.getByTestId('lap-row-2'));
        expect(bandsOf().find((band) => band.selected)?.index).toBe(2);
        fireEvent.press(screen.getByTestId('lap-row-2'));
        expect(bandsOf().some((band) => band.selected)).toBe(false);
      });

      it('gives the running pace without the warm-up and cool-down laps', () => {
        const typed = (
          index: number,
          from: number,
          to: number,
          type: string
        ) => ({
          ...lap(index, from, to),
          lap_type: type,
        });
        mockDetail.mockReturnValue(
          detail({
            route: telemetryRoute,
            laps: [
              typed(0, 0, 60, 'warmup'),
              // 120 m in 36 s is 5:00 /km.
              typed(1, 60, 96, 'active'),
              typed(2, 96, 156, 'cooldown'),
            ] as unknown as Detail['laps'],
          })
        );
        const screen = render(<CardioSessionScreen {...props()} />);
        expect(screen.getByTestId('running-pace')).toHaveTextContent(
          /Running pace 5:00 \/km/
        );
      });

      it('names the kind of each lap in the laps table', () => {
        const typed = (
          index: number,
          from: number,
          to: number,
          type: string
        ) => ({
          ...lap(index, from, to),
          lap_type: type,
        });
        mockDetail.mockReturnValue(
          detail({
            route: telemetryRoute,
            laps: [
              typed(0, 0, 60, 'warmup'),
              typed(1, 60, 96, 'active'),
              typed(2, 96, 156, 'cooldown'),
            ] as unknown as Detail['laps'],
          })
        );
        const screen = render(<CardioSessionScreen {...props()} />);
        expect(screen.getByTestId('lap-type-1')).toHaveTextContent('Warm-up');
        expect(screen.getByTestId('lap-type-2')).toHaveTextContent('Active');
        expect(screen.getByTestId('lap-type-3')).toHaveTextContent('Cool-down');
      });

      it('names no lap kind when the laps have none', () => {
        mockDetail.mockReturnValue(detail({ route: telemetryRoute, laps }));
        const screen = render(<CardioSessionScreen {...props()} />);
        expect(screen.queryByTestId('lap-type-1')).toBeNull();
      });

      it('says how much of the running was in Zone 2, without the walking', () => {
        const typed = (
          index: number,
          from: number,
          to: number,
          type: string
        ) => ({
          ...lap(index, from, to),
          lap_type: type,
        });
        // The stored zones give Zone 2 as 120 to 140 bpm, Zone 3 being unstored.
        // Walking in it does not count.
        const bpms = [120, 120, 120, 125, 125, 125, 150, 120];
        mockDetail.mockReturnValue(
          detail({
            route: telemetryRoute,
            heartRate: bpms.map((bpm, i) => ({
              timestamp: Date.UTC(2026, 8, 26, 7, 0, i * 10),
              bpm,
              elapsedMinutes: i / 6,
            })),
            laps: [
              typed(0, 0, 30, 'warmup'),
              typed(1, 30, 70, 'active'),
            ] as unknown as Detail['laps'],
          })
        );
        const screen = render(<CardioSessionScreen {...props()} />);
        expect(screen.getByTestId('zone2-share')).toHaveTextContent(
          'While running: 75% in Zone 2 (120 to 140 bpm), 25% above it and 0% below it.'
        );
      });

      it('gives no running pace when the laps have no kind', () => {
        mockDetail.mockReturnValue(detail({ route: telemetryRoute, laps }));
        const screen = render(<CardioSessionScreen {...props()} />);
        expect(screen.queryByTestId('running-pace')).toBeNull();
      });

      it('shows no laps card for a single lap', () => {
        mockDetail.mockReturnValue(
          detail({
            route: telemetryRoute,
            laps: [lap(0, 0, 60)] as unknown as Detail['laps'],
          })
        );
        const screen = render(<CardioSessionScreen {...props()} />);
        expect(screen.queryByTestId('laps-table')).toBeNull();
      });
    });

    it('offers no distance axis when the track has no distance', () => {
      const indoor = telemetryRoute.map(({ lat: _lat, lon: _lon, ...p }) => p);
      useAppPreferencesStore.getState().setActivityChartXAxis('distance');
      mockDetail.mockReturnValue(
        detail({ route: indoor as unknown as Detail['route'] })
      );
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(screen.queryByTestId('activity-chart-x-axis')).toBeNull();
      expect(screen.getAllByText('Minutes from start').length).toBeGreaterThan(
        1
      );
    });
  });

  it('leaves out floors and elevation when the workout has none', () => {
    mockDetail.mockReturnValue(detail());
    const screen = render(<CardioSessionScreen {...props()} />);

    expect(screen.queryByText('Floors climbed')).toBeNull();
    expect(screen.queryByText('Elevation gain')).toBeNull();
  });

  it('shows the session stats, route, heart rate, and zones', () => {
    mockDetail.mockReturnValue(detail());
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(mockDetail).toHaveBeenCalledWith('run-1', '2026-09-26');
    expect(screen.getByText('5.2 km')).toBeTruthy();
    expect(screen.getByText('5:58 /km')).toBeTruthy();
    expect(screen.getByText('148 bpm')).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Route of this workout, from the green dot to the red ring'
      )
    ).toBeTruthy();
    expect(screen.getByTestId('heart-rate-chart')).toBeTruthy();
    expect(screen.getByText('Min 130 bpm')).toBeTruthy();
    expect(screen.getByText('Avg 150 bpm')).toBeTruthy();
    expect(screen.getByText('Max 170 bpm')).toBeTruthy();
    expect(screen.getByText('Heart Rate Zones')).toBeTruthy();
    expect(screen.getByText('15 min')).toBeTruthy();
  });

  it('titles the native header with the workout name', () => {
    mockDetail.mockReturnValue(detail());
    render(<CardioSessionScreen {...props()} />);
    expect(mockUseScreenHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Morning Run',
        nativeTitle: 'Morning Run',
      })
    );
  });

  it('offers Edit only for a diary entry made in the app', () => {
    mockDetail.mockReturnValue(detail());
    render(<CardioSessionScreen {...props()} />);
    expect(mockUseScreenHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({ right: null })
    );

    const replace = jest.fn();
    const diaryEntry = { id: 'run-1', source: 'sparky' };
    const base = props();
    render(
      <CardioSessionScreen
        {...({
          ...base,
          navigation: { replace },
          route: {
            ...base.route,
            params: { ...base.route.params, diaryEntry },
          },
        } as unknown as RootStackScreenProps<'CardioSession'>)}
      />
    );
    const config = mockUseScreenHeader.mock.lastCall?.[0] as {
      right: { label: string; onPress: () => void };
    };
    expect(config.right.label).toBe('Edit');
    config.right.onPress();
    expect(replace).toHaveBeenCalledWith('ActivityDetail', {
      session: diaryEntry,
    });
  });

  it('holds Edit back while a link is being saved or removed', () => {
    mockDetail.mockReturnValue(detail());
    const base = props();
    render(
      <CardioSessionScreen
        {...({
          ...base,
          route: {
            ...base.route,
            params: {
              ...base.route.params,
              diaryEntry: { id: 'run-1', source: 'sparky' },
            },
          },
        } as unknown as RootStackScreenProps<'CardioSession'>)}
      />
    );

    act(() => mockLinkSavingChange?.(true));
    expect(mockUseScreenHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({ right: null })
    );

    act(() => mockLinkSavingChange?.(false));
    expect(mockUseScreenHeader).toHaveBeenLastCalledWith(
      expect.objectContaining({
        right: expect.objectContaining({ label: 'Edit' }),
      })
    );
  });

  it('shows a brief zone as under a minute, not zero', () => {
    mockDetail.mockReturnValue(
      detail({
        zones: [
          { zone: 2, lowerBpm: 116, upperBpm: 134, seconds: 20, share: 0.02 },
          { zone: 4, lowerBpm: 154, upperBpm: 173, seconds: 1020, share: 0.98 },
        ],
      })
    );
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.getByText('<1 min')).toBeTruthy();
    expect(screen.getByText('17 min')).toBeTruthy();
    expect(screen.queryByText('0 min')).toBeNull();
  });

  it('draws the charts for an indoor track with no route', () => {
    // A treadmill run: 3 m/s, heart rate and power, no GPS fixes.
    const track = Array.from({ length: 61 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 8, 26, 7, 0, i * 10)).toISOString(),
      dist: i * 30,
      speed: 3,
      hr: 140 + (i % 5),
      cad: 170,
      power: 250,
    }));
    mockDetail.mockReturnValue(detail({ route: [], track }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.getByText(/No GPS route stored/)).toBeTruthy();
    expect(screen.getByTestId('activity-chart-pace')).toBeTruthy();
    expect(screen.getByTestId('activity-chart-heartRate')).toBeTruthy();
    expect(screen.getByTestId('activity-chart-cadence')).toBeTruthy();
    expect(screen.getByTestId('activity-chart-power')).toBeTruthy();
  });

  it("colors the heart rate chart by the person's zones", () => {
    mockDetail.mockReturnValue(detail({ route: [], zones: [] }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.getByTestId('metric-chart-Heart Rate').props.zoneBands).toBe(
      mockZoneBands
    );
  });

  it('explains a missing route and still shows heart rate and derived fallback zones', () => {
    mockDetail.mockReturnValue(detail({ route: [], zones: [] }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.getByText(/No GPS route stored/)).toBeTruthy();
    // The stored readings become the track, so heart rate gets the charts
    // with scrubbing and laps.
    expect(screen.getByTestId('activity-chart-heartRate')).toBeTruthy();
    expect(screen.queryByTestId('heart-rate-chart')).toBeNull();
    // Derived from the two heart-rate samples (130 bpm at 0s -> Zone 2 for 1 min).
    expect(screen.getByText('Heart Rate Zones')).toBeTruthy();
    expect(screen.getByText('1 min')).toBeTruthy();
    expect(screen.queryByTestId('heart-rate-zones-method')).toBeNull();
  });

  describe('client-side heart-rate zone fallback', () => {
    beforeEach(() => {
      mockUseHeartRateZones.mockReset();
      mockUseHeartRateZones.mockReturnValue({
        zones: DEFAULT_USER_HR_ZONES,
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      });
    });

    it('derives fallback 5-zone breakdown when detail.zones is empty and heartRate has >1 sample', () => {
      const t0 = Date.UTC(2026, 8, 26, 7, 0, 0);
      mockDetail.mockReturnValue(
        detail({
          route: [],
          zones: [],
          heartRate: [
            { timestamp: t0, bpm: 100, elapsedMinutes: 0 }, // Zone 1 (60s)
            { timestamp: t0 + 60_000, bpm: 120, elapsedMinutes: 1 }, // Zone 2 (60s)
            { timestamp: t0 + 120_000, bpm: 140, elapsedMinutes: 2 }, // Zone 3 (60s)
            { timestamp: t0 + 180_000, bpm: 160, elapsedMinutes: 3 }, // Zone 4 (60s)
            { timestamp: t0 + 240_000, bpm: 175, elapsedMinutes: 4 }, // Zone 5 (60s)
            { timestamp: t0 + 300_000, bpm: 175, elapsedMinutes: 5 },
          ],
        })
      );
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(mockUseHeartRateZones).toHaveBeenLastCalledWith(true);
      expect(screen.getByText('Heart Rate Zones')).toBeTruthy();
      expect(screen.getByText(/Zone 1/)).toBeTruthy();
      expect(screen.getByText(/Zone 2/)).toBeTruthy();
      expect(screen.getByText(/Zone 3/)).toBeTruthy();
      expect(screen.getByText(/Zone 4/)).toBeTruthy();
      expect(screen.getByText(/Zone 5/)).toBeTruthy();
      expect(screen.queryByTestId('heart-rate-zones-method')).toBeNull();
    });

    it('prefers stored detail.zones whenever non-empty', () => {
      mockDetail.mockReturnValue(
        detail({
          zones: [
            {
              zone: 4,
              lowerBpm: 155,
              upperBpm: 172,
              seconds: 720,
              share: 1,
              method: 'device',
            },
          ],
        })
      );
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(mockUseHeartRateZones).toHaveBeenLastCalledWith(false);
      expect(screen.getByText('Heart Rate Zones')).toBeTruthy();
      expect(screen.getByText(/Zone 4/)).toBeTruthy();
      expect(screen.getByText('12 min')).toBeTruthy();
      expect(screen.getByTestId('heart-rate-zones-method')).toBeTruthy();
      expect(screen.queryByText(/Zone 2/)).toBeNull();
    });

    it('withholds fallback zones while stored or user HR zones are loading', () => {
      mockDetail.mockReturnValue(
        detail({ route: [], zones: [], isZonesLoading: true })
      );
      const loadingStored = render(<CardioSessionScreen {...props()} />);
      expect(loadingStored.queryByText('Heart Rate Zones')).toBeNull();
      loadingStored.unmount();

      mockDetail.mockReturnValue(detail({ route: [], zones: [] }));
      mockUseHeartRateZones.mockReturnValue({
        zones: undefined,
        isLoading: true,
        isError: false,
        refetch: jest.fn(),
      });
      const loadingUser = render(<CardioSessionScreen {...props()} />);
      expect(loadingUser.queryByText('Heart Rate Zones')).toBeNull();
    });

    it('hides Heart Rate Zones when stored zones are empty and fewer than two HR samples exist', () => {
      mockDetail.mockReturnValue(
        detail({
          route: [],
          zones: [],
          heartRate: [{ timestamp: 0, bpm: 130, elapsedMinutes: 0 }],
        })
      );
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(screen.queryByText('Heart Rate Zones')).toBeNull();
    });

    it('falls back to shared default zones when user HR zones query settles without data', () => {
      mockDetail.mockReturnValue(detail({ route: [], zones: [] }));
      mockUseHeartRateZones.mockReturnValue({
        zones: undefined,
        isLoading: false,
        isError: true,
        refetch: jest.fn(),
      });
      const screen = render(<CardioSessionScreen {...props()} />);
      expect(screen.getByText('Heart Rate Zones')).toBeTruthy();
      expect(screen.getByText(/Zone 2/)).toBeTruthy();
    });
  });

  describe('cycling speed stat tile', () => {
    it('displays Speed in km/h or mph for cycling sessions and prefers avgSpeedMps', () => {
      const ride = {
        ...SESSION,
        id: 'ride-speed-1',
        exerciseName: 'Outdoor Cycling',
        distanceMeters: 27_390,
        distanceFormatted: 27.39,
        durationMinutes: 104,
        formattedPace: '3:48 /km',
      } as ExerciseActivityQueryItem;
      mockDetail.mockReturnValue(detail({ route: [] }));

      const metric = render(<CardioSessionScreen {...props(ride)} />);
      expect(metric.getByText('Speed')).toBeTruthy();
      expect(metric.getByText('15.8 km/h')).toBeTruthy();
      expect(metric.queryByText('3:48 /km')).toBeNull();
      metric.unmount();

      const imperial = render(
        <CardioSessionScreen
          {...({
            ...props(ride),
            route: {
              key: 'CardioSession',
              name: 'CardioSession',
              params: {
                session: { ...ride, avgSpeedMps: 5.5 },
                distanceUnit: 'miles',
              },
            },
          } as unknown as RootStackScreenProps<'CardioSession'>)}
        />
      );
      expect(imperial.getByText('Speed')).toBeTruthy();
      expect(imperial.getByText('12.3 mph')).toBeTruthy();
    });

    it('uses elapsed-time-weighted stream speed including stopped intervals when distance is absent', () => {
      const indoorRide = {
        ...SESSION,
        id: 'ride-indoor-1',
        exerciseName: 'Indoor Cycling',
        distanceMeters: null,
        distanceFormatted: null,
        formattedPace: null,
        durationMinutes: 30,
      } as ExerciseActivityQueryItem;
      // 10 min @ 6 m/s (0..590s) + 20 min stopped @ 0 m/s (600..1800s) => 2.0 m/s = 7.2 km/h.
      const track = Array.from({ length: 181 }, (_, i) => ({
        t: new Date(Date.UTC(2026, 8, 26, 7, 0, i * 10)).toISOString(),
        speed: i < 60 ? 6 : 0,
      }));
      mockDetail.mockReturnValue(detail({ route: [], track }));
      const screen = render(<CardioSessionScreen {...props(indoorRide)} />);
      // The stat tile and the chart are both headed Speed.
      expect(screen.getAllByText('Speed')).toHaveLength(2);
      expect(screen.queryByText('Pace')).toBeNull();
      expect(screen.getByText('7.2 km/h')).toBeTruthy();
    });

    it('uses pre-downsampling rawDistanceSpan for 600-point bucketed tracks', () => {
      const ride = {
        ...SESSION,
        id: 'ride-bucketed-1',
        exerciseName: 'Indoor Cycling',
        distanceMeters: null,
        distanceFormatted: null,
        formattedPace: null,
        durationMinutes: 13,
      } as ExerciseActivityQueryItem;
      const t0 = Date.UTC(2026, 8, 26, 7, 0, 0);
      const track = [
        { t: new Date(t0).toISOString(), dist: 0 },
        { t: new Date(t0 + 60 * 1000).toISOString(), dist: 360 },
        ...Array.from({ length: 601 }, (_, i) => ({
          t: new Date(t0 + (180 + i) * 1000).toISOString(),
          dist: 360 + i * 6,
        })),
      ];
      mockDetail.mockReturnValue(detail({ route: [], track }));
      const screen = render(<CardioSessionScreen {...props(ride)} />);
      // The stat tile and the chart are both headed Speed.
      expect(screen.getAllByText('Speed')).toHaveLength(2);
      expect(screen.queryByText('Pace')).toBeNull();
      // 3960 m / 780 s = 5.077 m/s = 18.3 km/h (not 16.6 km/h from bucket 0's end distance).
      expect(screen.getByText('18.3 km/h')).toBeTruthy();
      expect(screen.queryByText('16.6 km/h')).toBeNull();
    });

    it('reads numeric-string diaryEntry.avg_speed_mps safely', () => {
      const ride = {
        ...SESSION,
        id: 'ride-diary-string',
        exerciseName: 'Outdoor Cycling',
        distanceMeters: null,
        distanceFormatted: null,
        formattedPace: null,
        durationMinutes: 40,
      } as ExerciseActivityQueryItem;
      mockDetail.mockReturnValue(detail({ route: [] }));
      const base = props(ride);
      const screen = render(
        <CardioSessionScreen
          {...({
            ...base,
            route: {
              ...base.route,
              params: {
                ...base.route.params,
                diaryEntry: {
                  id: 'ride-diary-string',
                  avg_speed_mps: '4.52',
                },
              },
            },
          } as unknown as RootStackScreenProps<'CardioSession'>)}
        />
      );
      expect(screen.getByText('Speed')).toBeTruthy();
      // 4.52 m/s * 3.6 = 16.272 => 16.3 km/h.
      expect(screen.getByText('16.3 km/h')).toBeTruthy();
    });
  });

  it('leaves out the route card for a duration-only workout', () => {
    // A jump rope covers no distance, so it can never have a route.
    const jumpRope = {
      ...SESSION,
      id: 'jump-rope-1',
      exerciseName: 'Jump Rope',
      distanceFormatted: null,
      formattedPace: null,
      modality: 'duration',
    } as ExerciseActivityQueryItem;
    mockDetail.mockReturnValue(detail({ route: [] }));
    const screen = render(<CardioSessionScreen {...props(jumpRope)} />);
    expect(screen.queryByText(/No GPS route stored/)).toBeNull();
    expect(screen.getByTestId('activity-chart-heartRate')).toBeTruthy();
  });

  it('falls back to the stored average without samples', () => {
    mockDetail.mockReturnValue(detail({ heartRate: [] }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.queryByTestId('heart-rate-chart')).toBeNull();
    expect(
      screen.getByText(
        'Average heart rate 148 bpm. Beat-by-beat samples were not stored.'
      )
    ).toBeTruthy();
  });

  it('exports the route as a GPX file', async () => {
    mockDetail.mockReturnValue(detail());
    const screen = render(<CardioSessionScreen {...props()} />);
    fireEvent.press(screen.getByTestId('export-gpx'));
    await waitFor(() =>
      expect(shareRouteAsGpx).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Morning Run',
          day: '2026-09-26',
          points: expect.arrayContaining([
            expect.objectContaining({ lat: 51.5 }),
          ]),
        })
      )
    );
  });

  it('says so when the route cannot be exported', async () => {
    jest.mocked(shareRouteAsGpx).mockRejectedValueOnce(new Error('disk'));
    mockDetail.mockReturnValue(detail());
    const screen = render(<CardioSessionScreen {...props()} />);
    fireEvent.press(screen.getByTestId('export-gpx'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
  });

  it('saves the route and opens it', async () => {
    jest
      .mocked(saveActivityAsRoute)
      .mockResolvedValueOnce({ id: 'r1' } as never);
    const navigate = jest.fn();
    mockDetail.mockReturnValue(detail());
    const screen = render(
      <CardioSessionScreen
        {...({
          ...props(),
          navigation: { navigate },
        } as unknown as RootStackScreenProps<'CardioSession'>)}
      />
    );
    fireEvent.press(screen.getByTestId('save-as-route'));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith('RouteDetail', { id: 'r1' })
    );
    // The server names the route after the activity.
    expect(saveActivityAsRoute).toHaveBeenCalledWith('run-1');
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success' })
    );
  });

  it('says so when the route cannot be saved', async () => {
    jest.mocked(saveActivityAsRoute).mockRejectedValueOnce(new Error('404'));
    const navigate = jest.fn();
    mockDetail.mockReturnValue(detail());
    const screen = render(
      <CardioSessionScreen
        {...({
          ...props(),
          navigation: { navigate },
        } as unknown as RootStackScreenProps<'CardioSession'>)}
      />
    );
    fireEvent.press(screen.getByTestId('save-as-route'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it('offers no way to save a route without one', () => {
    mockDetail.mockReturnValue(detail({ route: [] }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.queryByTestId('save-as-route')).toBeNull();
  });

  it('offers no export without a route', () => {
    mockDetail.mockReturnValue(detail({ route: [] }));
    const screen = render(<CardioSessionScreen {...props()} />);
    expect(screen.queryByTestId('export-gpx')).toBeNull();
  });

  it('passes the latest cached note and link when Edit is pressed', () => {
    mockDetail.mockReturnValue(detail());
    mockGetQueryData.mockReturnValue({
      id: 'run-1',
      notes: 'Updated after saving',
      calorie_link_resolution: 'synced',
      calorie_link_role: null,
      calories_applied: 0,
    });
    const replace = jest.fn();
    const diaryEntry = {
      id: 'run-1',
      notes: 'Old note',
    };
    render(
      <CardioSessionScreen
        {...({
          ...props(),
          navigation: { replace },
          route: {
            key: 'CardioSession-1',
            name: 'CardioSession',
            params: {
              session: SESSION,
              distanceUnit: 'km',
              diaryEntry,
            },
          },
        } as unknown as RootStackScreenProps<'CardioSession'>)}
      />
    );
    const headerConfig = mockUseScreenHeader.mock.calls.at(-1)?.[0] as {
      right?: { onPress: () => void };
    };
    headerConfig.right?.onPress();
    expect(replace).toHaveBeenCalledWith('ActivityDetail', {
      session: {
        id: 'run-1',
        notes: 'Updated after saving',
        calorie_link_resolution: 'synced',
        calorie_link_role: null,
        calories_applied: 0,
      },
    });
  });

  it('links and edits the diary copy when another copy is shown', () => {
    mockDetail.mockReturnValue(detail());
    mockGetQueryData.mockImplementation((key: string[]) =>
      key[2] === 'logged-1'
        ? {
            id: 'logged-1',
            notes: 'Cached note',
            calorie_link_resolution: null,
            calorie_link_role: null,
            calories_applied: null,
          }
        : undefined
    );
    const replace = jest.fn();
    const base = props();
    const screen = render(
      <CardioSessionScreen
        {...({
          ...base,
          navigation: { replace },
          route: {
            ...base.route,
            params: {
              ...base.route.params,
              diaryEntry: {
                id: 'logged-1',
                notes: 'Own note',
                calorie_link_resolution: 'synced',
                calorie_link_role: null,
                calories_applied: 0,
              },
            },
          },
        } as unknown as RootStackScreenProps<'CardioSession'>)}
      />
    );
    expect(screen.getByTestId('link-workout-for-entry')).toHaveTextContent(
      'logged-1'
    );
    const headerConfig = mockUseScreenHeader.mock.calls.at(-1)?.[0] as {
      right?: { onPress: () => void };
    };
    headerConfig.right?.onPress();
    expect(replace).toHaveBeenCalledWith('ActivityDetail', {
      session: {
        id: 'logged-1',
        notes: 'Own note',
        calorie_link_resolution: null,
        calorie_link_role: null,
        calories_applied: null,
      },
    });
  });
});
