import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import {
  buildPaceByZone,
  buildRunningTrends,
  predictRaceTimes,
  type ExerciseDashboardSummary,
} from '@workspace/shared';

import ExerciseStatisticsScreen from '../../src/screens/ExerciseStatisticsScreen';
import { useExerciseDashboard } from '../../src/hooks/useExerciseDashboard';
import { usePreferences } from '../../src/hooks/usePreferences';
import { useCardioSessions } from '../../src/hooks/useCardioSessions';
import { useMobilitySessions } from '../../src/hooks/useMobilitySessions';
import { useRunningTrends } from '../../src/hooks/useRunningTrends';
import { useBestEfforts } from '../../src/hooks/useBestEfforts';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';

jest.mock('../../src/components/DateRangeSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: React.forwardRef(function MockDateRangeSheet(
      props: { onConfirm: (from: string, to: string) => void },
      ref: unknown
    ) {
      React.useImperativeHandle(ref, () => ({
        present: () => props.onConfirm('2026-09-01', '2026-09-20'),
        dismiss: () => undefined,
      }));
      return <View testID="date-range-sheet" />;
    }),
  };
});
jest.mock('../../src/hooks/useExerciseDashboard', () => ({
  useExerciseDashboard: jest.fn(),
}));

let mockGender: 'male' | 'female' | null = null;
jest.mock('../../src/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { gender: mockGender } }),
}));

jest.mock('../../src/hooks/useTrainingConsistency', () => ({
  useTrainingConsistency: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
  }),
}));

jest.mock('../../src/hooks/useStrengthVolume', () => ({
  useStrengthVolume: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
  }),
}));

const mockRecovery = jest.fn();
const mockSetCorrection = jest.fn();
jest.mock('../../src/hooks/useMuscleRecovery', () => ({
  useMuscleRecovery: () => ({
    data: mockRecovery(),
    corrections: { chest: 'fresh' },
    setCorrection: mockSetCorrection,
  }),
}));

const mockTrainingLoad = jest.fn();
jest.mock('../../src/hooks/useTrainingLoad', () => ({
  useTrainingLoad: () => mockTrainingLoad(),
}));
jest.mock('../../src/hooks/useRunEstimates', () => ({
  useRunEstimates: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
  }),
}));
const mockFitnessFatigue = jest.fn();
const mockWatchSummary = jest.fn();
jest.mock('../../src/hooks/useWatchTraining', () => ({
  useWatchTraining: (enabled: boolean) => ({
    summary: enabled ? mockWatchSummary() : null,
    isLoading: false,
    isError: false,
  }),
}));

jest.mock('../../src/hooks/useFitnessFatigue', () => ({
  useFitnessFatigue: () => ({
    data: mockFitnessFatigue(),
    isLoading: false,
    isError: false,
  }),
}));
const mockVo2Max = jest.fn();
jest.mock('../../src/hooks/useVo2MaxRange', () => ({
  useVo2MaxRange: () => ({
    vo2MaxData: mockVo2Max(),
    isEstimate: false,
    isLoading: false,
    isError: false,
  }),
}));
const mockPowerCurve = jest.fn();
jest.mock('../../src/hooks/usePowerCurve', () => ({
  usePowerCurve: () => ({
    data: mockPowerCurve(),
    isLoading: false,
    isError: false,
  }),
}));
jest.mock('../../src/hooks/useZone2Trend', () => ({
  useZone2Trend: () => ({ data: undefined }),
}));
const mockUsePaceZones = jest.fn();
jest.mock('../../src/hooks/usePaceZones', () => ({
  usePaceZones: (...args: unknown[]) => mockUsePaceZones(...args),
}));
jest.mock('../../src/hooks/useTrainingCalendar', () => ({
  useTrainingCalendar: () => ({
    data: undefined,
    isLoading: false,
    isError: false,
  }),
}));
jest.mock('../../src/hooks/useCardioSessions', () => ({
  useCardioSessions: jest.fn(),
}));
jest.mock('../../src/hooks/useMobilitySessions', () => ({
  useMobilitySessions: jest.fn(),
}));
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => '2026-09-27',
}));

jest.mock('../../src/hooks/useRunningTrends', () => ({
  useRunningTrends: jest.fn(),
}));
jest.mock('../../src/hooks/useBestEfforts', () => ({
  useBestEfforts: jest.fn(),
}));
const mockUsePaceByZone = jest.fn();
jest.mock('../../src/hooks/usePaceByZone', () => ({
  usePaceByZone: (...args: unknown[]) => mockUsePaceByZone(...args),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(() => ({
    preferences: { default_weight_unit: 'kg' },
  })),
}));

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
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

jest.mock('uniwind', () => ({
  useUniwind: () => ({ theme: 'light' }),
  useCSSVariable: (keys: string | string[]) =>
    Array.isArray(keys) ? keys.map(() => '#111827') : '#111827',
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

jest.mock('../../src/utils/dateUtils', () => ({
  ...jest.requireActual('../../src/utils/dateUtils'),
  getTodayDate: () => '2026-09-27',
}));

const mockUseExerciseDashboard = useExerciseDashboard as jest.MockedFunction<
  typeof useExerciseDashboard
>;
const mockUseCardioSessions = useCardioSessions as jest.MockedFunction<
  typeof useCardioSessions
>;
const mockUseMobilitySessions = jest.mocked(useMobilitySessions);
const mockUseRunningTrends = useRunningTrends as jest.MockedFunction<
  typeof useRunningTrends
>;
const mockUseBestEfforts = useBestEfforts as jest.MockedFunction<
  typeof useBestEfforts
>;
const mockUsePreferences = usePreferences as jest.MockedFunction<
  typeof usePreferences
>;

const DASHBOARD: ExerciseDashboardSummary = {
  keyStats: { totalWorkouts: 6, totalVolume: 12000, totalReps: 480 },
  muscleGroupVolume: { Chest: 5000, Quadriceps: 7000 },
  muscleGroupSets: { Chest: 12, Abs: 3, Abdominals: 2, Neck: 4 },
  consistencyData: {
    currentStreak: 2,
    longestStreak: 4,
    weeklyFrequency: 3,
    monthlyFrequency: 6,
  },
  recoveryData: { Chest: '2026-09-26', Quadriceps: '2026-09-20' },
  exerciseVarietyData: { Chest: 3, Quadriceps: 1 },
};

type DashboardResult = ReturnType<typeof useExerciseDashboard>;
type CardioResult = ReturnType<typeof useCardioSessions>;
type MobilityResult = ReturnType<typeof useMobilitySessions>;

const RUN = {
  id: 'run-1',
  exerciseName: 'Morning Run',
  entryDate: '2026-09-26',
  distanceFormatted: 5.2,
  caloriesBurned: 400,
  durationMinutes: 31,
} as CardioResult['sessions'][number];
const BIKE = {
  id: 'bike-1',
  exerciseName: 'Indoor Bike',
  entryDate: '2026-08-14',
  distanceFormatted: null,
  caloriesBurned: 0,
  durationMinutes: 45,
} as CardioResult['sessions'][number];
const STRETCH: MobilityResult['sessions'][number] = {
  ...BIKE,
  id: 'stretch-1',
  exerciseName: 'Rear shoulder stretch',
  entryDate: '2026-09-20',
  category: 'Mobility',
  caloriesBurned: 4,
  durationMinutes: 0.75,
};

function mobilityResult(
  overrides: Partial<MobilityResult> = {}
): MobilityResult {
  return {
    sessions: [STRETCH],
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchNextPageError: false,
    isFetchingNextPage: false,
    fetchNextPage: jest.fn(),
    refetch: jest.fn(),
    ...overrides,
  };
}

function cardioResult(overrides: Partial<CardioResult> = {}): CardioResult {
  return {
    sessions: [RUN, BIKE],
    distanceUnit: 'km',
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: jest.fn(),
    ...overrides,
  } as CardioResult;
}

function dashboardResult(
  overrides: Partial<DashboardResult> = {}
): DashboardResult {
  return {
    data: DASHBOARD,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
    ...overrides,
  } as DashboardResult;
}

const navigation = { navigate: jest.fn() };
const props = {
  navigation,
  route: { key: 'ExerciseStatistics', name: 'ExerciseStatistics' },
} as unknown as RootStackScreenProps<'ExerciseStatistics'>;

describe('ExerciseStatisticsScreen', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    mockUsePaceZones.mockReset();
    mockUsePaceZones.mockReturnValue({ result: null, isLoading: false });
    mockUseExerciseDashboard.mockReset();
    mockUseExerciseDashboard.mockReturnValue(dashboardResult());
    mockTrainingLoad.mockReturnValue({
      load: undefined,
      isLoading: false,
      isError: false,
    });
    navigation.navigate.mockReset();
    mockFitnessFatigue.mockReturnValue(undefined);
    mockVo2Max.mockReturnValue([]);
    mockPowerCurve.mockReturnValue(undefined);
    mockWatchSummary.mockReturnValue(null);
    mockRecovery.mockReturnValue(undefined);
    mockGender = null;
    mockUseCardioSessions.mockReturnValue(cardioResult());
    mockUseMobilitySessions.mockReturnValue(mobilityResult());
    mockUseBestEfforts.mockReturnValue({
      efforts: [],
      runsAnalyzed: 0,
      truncated: false,
      isLoading: false,
      isError: false,
    });
    mockUsePaceByZone.mockReturnValue({
      zones: null,
      isLoading: false,
      isError: false,
    });
    mockUseRunningTrends.mockReturnValue({
      trends: null,
      raceTimes: [],
      isLoading: false,
      isError: false,
    });
    mockUsePreferences.mockReturnValue({
      preferences: { default_weight_unit: 'kg' },
    } as ReturnType<typeof usePreferences>);
  });

  it('lists set counts per muscle, combining aliases the figure shares', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('Sets per Muscle')).toBeTruthy();
    expect(screen.getAllByText('12 sets').length).toBeGreaterThan(0);
    // Abs + Abdominals tint one region, so they are one row.
    expect(screen.getByText('5 sets')).toBeTruthy();
  });

  it('keeps muscles the figure does not draw in their own list', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('Not on the figure')).toBeTruthy();
    expect(screen.getAllByText('Neck')).toHaveLength(2);
  });

  it('shows a tapped muscle and its sets, and clears on a second tap', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('Tap a muscle')).toBeTruthy();

    fireEvent.press(screen.getAllByTestId('muscle-figure-abdominals')[0]);
    expect(screen.queryByText('Tap a muscle')).toBeNull();
    expect(screen.getByText(' · 5 sets')).toBeTruthy();

    fireEvent.press(screen.getAllByTestId('muscle-figure-abdominals')[0]);
    expect(screen.getByText('Tap a muscle')).toBeTruthy();
  });

  it('picks a muscle from its set row, for screen readers', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    const row = screen.getByTestId('muscle-row-abdominals');
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityState).toMatchObject({ selected: false });

    fireEvent.press(row);
    expect(screen.getByText(' · 5 sets')).toBeTruthy();
    expect(
      screen.getByTestId('muscle-row-abdominals').props.accessibilityState
    ).toMatchObject({ selected: true });

    fireEvent.press(screen.getByTestId('muscle-row-abdominals'));
    expect(screen.getByText('Tap a muscle')).toBeTruthy();
  });

  it('leaves rows for muscles off the figure inert', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    const row = screen.getByTestId('muscle-row-neck');
    expect(row.props.accessibilityRole).toBeUndefined();
    fireEvent.press(row);
    expect(screen.getByText('Tap a muscle')).toBeTruthy();
  });

  it('starts on the figure for the stored gender', () => {
    mockGender = 'female';
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByTestId('muscle-figure-female-body')).toBeTruthy();
    expect(screen.queryByTestId('muscle-figure-male-body')).toBeNull();
  });

  it('switches figures without clearing the counts', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByTestId('muscle-figure-male-body')).toBeTruthy();

    fireEvent.press(screen.getAllByTestId('muscle-figure-abdominals')[0]);
    expect(screen.getByText(' · 5 sets')).toBeTruthy();

    fireEvent.press(screen.getByText('Female'));
    expect(screen.getByTestId('muscle-figure-female-body')).toBeTruthy();
    // The pick belongs to the figure it was made on.
    expect(screen.getByText('Tap a muscle')).toBeTruthy();
    fireEvent.press(screen.getAllByTestId('muscle-figure-abdominals')[0]);
    expect(screen.getByText(' · 5 sets')).toBeTruthy();
  });

  it('opens one extra analysis section at a time', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.queryByText('Yesterday')).toBeNull();

    fireEvent.press(screen.getByText('Muscle Recovery'));
    expect(screen.getByText('Yesterday')).toBeTruthy();
    expect(screen.getByText('7 days ago')).toBeTruthy();

    fireEvent.press(screen.getByText('Exercise Variety'));
    expect(screen.queryByText('Yesterday')).toBeNull();
    expect(screen.getByText('3 exercises')).toBeTruthy();
  });

  it('shows recovery labels in words, with the cause and what was not counted', () => {
    mockRecovery.mockReturnValue({
      muscles: [
        {
          muscle: 'quadriceps',
          label: 'tired',
          last_trained_date: '2026-09-27',
          cause: 'running',
        },
        {
          muscle: 'chest',
          label: 'fresh',
          last_trained_date: null,
          cause: null,
        },
      ],
      unknown_exercises: ['Sled thing'],
    });
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Muscle Recovery'));

    const quads = within(screen.getByTestId('recovery-row-quadriceps'));
    // The label itself, then the open picker's options.
    expect(quads.getAllByText('Tired').length).toBeGreaterThan(0);
    expect(quads.getByText('Today')).toBeTruthy();
    expect(quads.getByText(/From running/)).toBeTruthy();
    const chest = within(screen.getByTestId('recovery-row-chest'));
    expect(chest.getAllByText('Fresh').length).toBeGreaterThan(0);
    expect(chest.getByText('Yesterday')).toBeTruthy();
    expect(chest.getByText(/Set by you for today/)).toBeTruthy();
    expect(quads.queryByText(/Set by you/)).toBeNull();
    fireEvent.press(quads.getByText('Recovering'));
    expect(mockSetCorrection).toHaveBeenCalledWith('quadriceps', 'recovering');
    expect(screen.getByText('Sled thing')).toBeTruthy();
    expect(screen.getByText('Unknown')).toBeTruthy();
  });

  it('converts volume to the preferred weight unit', () => {
    mockUsePreferences.mockReturnValue({
      preferences: { default_weight_unit: 'lbs' },
    } as ReturnType<typeof usePreferences>);
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('26,455 lbs')).toBeTruthy();
  });

  it('drives the query from the range control', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(mockUseExerciseDashboard).toHaveBeenLastCalledWith('30d', null);
    fireEvent.press(screen.getByText('7d'));
    expect(mockUseExerciseDashboard).toHaveBeenLastCalledWith('7d', null);
  });

  it('lists cardio sessions by month and opens one', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(mockUseCardioSessions).toHaveBeenLastCalledWith('30d', false, null);

    fireEvent.press(screen.getByText('Cardio'));
    expect(mockUseCardioSessions).toHaveBeenLastCalledWith('30d', true, null);
    expect(screen.queryByText('Sets per Muscle')).toBeNull();
    expect(screen.getByText('September 2026')).toBeTruthy();
    expect(screen.getByText('August 2026')).toBeTruthy();
    expect(screen.getByText('5.20 km')).toBeTruthy();
    expect(screen.getByText('Yesterday')).toBeTruthy();
    // No distance or calories, so the session leads with its minutes.
    expect(screen.getByText('45 min')).toBeTruthy();

    fireEvent.press(screen.getByText('Morning Run'));
    expect(navigation.navigate).toHaveBeenCalledWith('CardioSession', {
      session: RUN,
      distanceUnit: 'km',
    });
  });

  it('shows the running trends above the sessions when there are runs', () => {
    mockUseRunningTrends.mockReturnValue({
      trends: buildRunningTrends(
        [
          {
            exerciseName: 'Morning Run',
            category: 'running',
            entryDate: '2026-09-26',
            durationMinutes: 30,
            distanceMeters: 5000,
            avgHeartRate: 150,
          },
        ],
        { today: '2026-09-27' }
      ),
      raceTimes: predictRaceTimes([
        { distanceStandard: '5k', bestTimeSeconds: 1500 },
      ]),
      isLoading: false,
      isError: false,
    });
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));

    expect(screen.getByText('Running, last 12 weeks')).toBeTruthy();
    // This week and the longest run are the same 5 km run.
    expect(screen.getAllByText('5.0 km')).toHaveLength(2);
    // A 5K in 25:00 scales to the other distances.
    expect(screen.getByText('Race time estimates')).toBeTruthy();
    expect(screen.getByText('10K')).toBeTruthy();
    // Too far to extrapolate a marathon from a 5K.
    expect(screen.queryByText('Marathon')).toBeNull();
    expect(screen.getByText('Half marathon')).toBeTruthy();
  });

  it('shows the best efforts board above the cardio list once a run has set one', () => {
    mockUseBestEfforts.mockReturnValue({
      efforts: [
        {
          id: '5k',
          distanceMeters: 5000,
          seconds: 1500,
          activityId: 'run-1',
          activityName: 'Morning Run',
          achievedAt: '2026-09-26',
          startMeters: 0,
          endMeters: 5000,
        },
      ],
      runsAnalyzed: 3,
      truncated: false,
      isLoading: false,
      isError: false,
    });
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));

    expect(screen.getByText('Best efforts')).toBeTruthy();
    expect(screen.getByText('25:00')).toBeTruthy();
  });

  it('leaves the best efforts out when no run has set one', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));

    expect(screen.queryByText('Best efforts')).toBeNull();
  });

  it('shows pace by heart rate zone when a zone has runs, and leaves it out otherwise', () => {
    mockUsePaceByZone.mockReturnValue({
      zones: buildPaceByZone(
        [
          {
            exerciseName: 'Morning Run',
            category: 'running',
            entryDate: '2026-09-10',
            durationMinutes: 27,
            distanceMeters: 5000,
            avgHeartRate: 120,
          },
        ],
        [95, 114, 133, 152, 171],
        { today: '2026-09-27', months: 4 }
      ),
      isLoading: false,
      isError: false,
    });
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));
    expect(screen.getByText('Pace by Heart Rate Zone')).toBeTruthy();
    expect(screen.getByText('Zone 2 Easy Aerobic')).toBeTruthy();
  });

  it('leaves pace by zone out with no zone runs', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));
    expect(screen.queryByText('Pace by Heart Rate Zone')).toBeNull();
  });

  it('leaves the trends out when there are no runs', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));

    expect(screen.queryByText('Running, last 12 weeks')).toBeNull();
  });

  it('shows pace zones above the cardio list once there are runs to build them from', () => {
    mockUsePaceZones.mockReturnValue({
      isLoading: false,
      result: {
        thresholdSecondsPerKm: 300,
        source: 'effort',
        sessions: 2,
        zones: [
          { id: 'easy', minSecondsPerKm: 345, maxSecondsPerKm: 405 },
          { id: 'steady', minSecondsPerKm: 315, maxSecondsPerKm: 345 },
          { id: 'threshold', minSecondsPerKm: 290, maxSecondsPerKm: 315 },
          { id: 'interval', minSecondsPerKm: 265, maxSecondsPerKm: 290 },
          { id: 'repetition', minSecondsPerKm: 240, maxSecondsPerKm: 265 },
        ],
      },
    });
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.queryByText('Pace zones')).toBeNull();
    fireEvent.press(screen.getByText('Cardio'));
    expect(mockUsePaceZones).toHaveBeenLastCalledWith(true);
    expect(screen.getByText('Pace zones')).toBeTruthy();
    expect(screen.getByText('5:45 – 6:45 /km')).toBeTruthy();
  });

  it('shows running form across the runs that have it', () => {
    mockUseCardioSessions.mockReturnValue(
      cardioResult({
        sessions: [
          { ...RUN, avgCadence: 170, strideLengthCm: 110 },
          {
            ...RUN,
            id: 'run-0',
            entryDate: '2026-09-20',
            exerciseName: 'Indoor Running',
            avgCadence: 160,
          },
          BIKE,
        ],
      })
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.queryByText('Running form')).toBeNull();

    fireEvent.press(screen.getByText('Cardio'));
    expect(screen.getByText('Running form')).toBeTruthy();
    expect(screen.getByText('170 spm')).toBeTruthy();
    expect(screen.getByText('1.1 m')).toBeTruthy();
  });

  it('has no running form card when no run was measured', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));
    expect(screen.queryByText('Running form')).toBeNull();
  });

  it('loads older cardio sessions on request', () => {
    const fetchNextPage = jest.fn();
    mockUseCardioSessions.mockReturnValue(
      cardioResult({ hasNextPage: true, fetchNextPage })
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));
    fireEvent.press(screen.getByText('Older sessions'));
    expect(fetchNextPage).toHaveBeenCalled();
  });

  it('says when the range has no cardio', () => {
    mockUseCardioSessions.mockReturnValue(cardioResult({ sessions: [] }));
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));
    expect(screen.getByText('No cardio workouts in this range')).toBeTruthy();
  });

  it('shows logged duration in Mobility and uses the selected date range', () => {
    const fetchNextPage = jest.fn();
    mockUseMobilitySessions.mockReturnValue(
      mobilityResult({ hasNextPage: true, fetchNextPage })
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(mockUseMobilitySessions).toHaveBeenLastCalledWith(
      '30d',
      false,
      null
    );

    fireEvent.press(screen.getByRole('tab', { name: 'Mobility' }));
    expect(screen.getByText('Rear shoulder stretch')).toBeTruthy();
    expect(screen.getByText('0.75 min')).toBeTruthy();
    expect(screen.queryByText('Indoor Bike')).toBeNull();
    expect(screen.queryByText('Sets per Muscle')).toBeNull();
    expect(navigation.navigate).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText('Custom'));
    expect(mockUseMobilitySessions).toHaveBeenLastCalledWith('custom', true, {
      startDate: '2026-09-01',
      endDate: '2026-09-20',
    });
    fireEvent.press(screen.getByText('Older sessions'));
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('shows an empty state and lets an initial Mobility request be retried', () => {
    mockUseMobilitySessions.mockReturnValue(mobilityResult({ sessions: [] }));
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByRole('tab', { name: 'Mobility' }));
    expect(screen.getByText('No mobility sessions in this range')).toBeTruthy();

    const refetch = jest.fn();
    mockUseMobilitySessions.mockReturnValue(
      mobilityResult({ sessions: [], isError: true, refetch })
    );
    screen.rerender(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('Failed to load mobility sessions')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps Mobility entries visible when no duration was logged', () => {
    mockUseMobilitySessions.mockReturnValue(
      mobilityResult({ sessions: [{ ...STRETCH, durationMinutes: 0 }] })
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByRole('tab', { name: 'Mobility' }));
    expect(screen.getByText('Rear shoulder stretch')).toBeTruthy();
    expect(screen.queryByText('0 min')).toBeNull();
    expect(screen.queryByText('4 kcal')).toBeNull();
  });

  it('shows an empty state when the range has no workouts', () => {
    mockUseExerciseDashboard.mockReturnValue(
      dashboardResult({
        data: {
          ...DASHBOARD,
          keyStats: { totalWorkouts: 0, totalVolume: 0, totalReps: 0 },
          muscleGroupSets: {},
        },
      })
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('No workouts in this range')).toBeTruthy();
    expect(screen.queryByText('Sets per Muscle')).toBeNull();
  });

  it('still shows the fixed-window training load when the range is empty', () => {
    mockTrainingLoad.mockReturnValue({
      load: {
        weeks: [
          { start: '2026-09-16', load: 100 },
          { start: '2026-09-23', load: 120 },
          { start: '2026-09-30', load: 110 },
          { start: '2026-10-07', load: 130 },
        ],
        acute: 130,
        chronic: 115,
        ratio: 1.1,
        status: 'steady',
        restDays: 1,
        recovery: null,
      },
      isLoading: false,
      isError: false,
    });
    mockUseExerciseDashboard.mockReturnValue(
      dashboardResult({
        data: {
          ...DASHBOARD,
          keyStats: { totalWorkouts: 0, totalVolume: 0, totalReps: 0 },
          muscleGroupSets: {},
        },
      })
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('No workouts in this range')).toBeTruthy();
    expect(screen.getAllByTestId('training-load-bar')).toHaveLength(4);
    // The load by sport card has its own window too, so an empty range keeps it.
    expect(screen.getByText('Load by Sport')).toBeTruthy();
  });

  it('shows the power curve on the cardio view once a ride has power', () => {
    const best = (watts: number, entryDate: string) => ({
      watts,
      activityId: 'ride-1',
      activityName: 'Morning Ride',
      entryDate,
    });
    mockPowerCurve.mockReturnValue({
      durations: [5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600],
      days: 90,
      recent: [
        best(820, '2026-11-02'),
        null,
        null,
        best(410, '2026-11-02'),
        null,
        best(300, '2026-11-20'),
        null,
        best(255, '2026-11-20'),
        null,
        null,
      ],
      allTime: [
        best(900, '2026-05-01'),
        null,
        null,
        best(430, '2026-05-01'),
        null,
        best(310, '2026-05-01'),
        null,
        best(262, '2026-05-01'),
        null,
        null,
      ],
      recentRides: 4,
      totalRides: 12,
    });
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.queryByTestId('power-curve-card')).toBeNull();
    fireEvent.press(screen.getByText('Cardio'));
    expect(screen.getByText('Power Curve')).toBeTruthy();
    expect(
      screen.getByText(
        'Your best average power for each length of effort, from rides with a power meter. 4 rides with power in the last 90 days.'
      )
    ).toBeTruthy();
    const twenty = within(screen.getByTestId('power-curve-row-1200'));
    expect(twenty.getByText('20 min')).toBeTruthy();
    expect(twenty.getByText('255 W')).toBeTruthy();
    expect(twenty.getByText('262 W')).toBeTruthy();
  });

  it('has no power curve without rides with power', () => {
    mockPowerCurve.mockReturnValue({
      durations: [5],
      days: 90,
      recent: [null],
      allTime: [null],
      recentRides: 0,
      totalRides: 0,
    });
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    fireEvent.press(screen.getByText('Cardio'));
    expect(screen.queryByTestId('power-curve-card')).toBeNull();
  });

  it('reads a training status from fitness and VO2 max', () => {
    const day = (daysAgo: number) => {
      const d = new Date(Date.UTC(2026, 11, 9));
      d.setUTCDate(d.getUTCDate() - daysAgo);
      return d.toISOString().slice(0, 10);
    };
    // Fitness 40 a month ago, 46 today; VO2 max up a point.
    const points = Array.from({ length: 60 }, (_, i) => {
      const daysAgo = 59 - i;
      const fitness = daysAgo >= 28 ? 40 : 46 - (6 * daysAgo) / 28;
      return {
        day: day(daysAgo),
        load: 50,
        fitness,
        fatigue: fitness,
        form: 0,
      };
    });
    mockFitnessFatigue.mockReturnValue({
      fitnessFatigue: { points, today: points[59], status: 'neutral' },
      readiness: {
        score: null,
        level: 'noData',
        factors: {},
        weakest: null,
      },
    });
    mockVo2Max.mockReturnValue(
      Array.from({ length: 28 }, (_, i) => ({
        day: day(27 - i),
        vo2max: i < 14 ? 50 : 51,
      }))
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByTestId('training-status-label').props.children).toBe(
      'Productive'
    );
    expect(screen.getByText('Fitness +15% in 4 weeks')).toBeTruthy();
    expect(screen.getByText('VO2 max +1.0 in 4 weeks')).toBeTruthy();
  });

  it('has no training status without training history', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.queryByTestId('training-status-card')).toBeNull();
  });

  it("shows the watch's own training figures with the load cards", () => {
    mockWatchSummary.mockReturnValue({
      recoveryHours: 18,
      enduranceScore: { value: 6120, day: '2026-10-07', change: 85 },
      hillScore: null,
      intensityMinutes: 96,
      intensityDays: 5,
    });
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('From your watch')).toBeTruthy();
    expect(screen.getByText('18 h')).toBeTruthy();
    expect(screen.getByText('Up 85 in 4 weeks')).toBeTruthy();
  });

  it('has no watch card for an account without those figures', () => {
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.queryByTestId('watch-training-card')).toBeNull();
  });

  it('keeps showing cached stats when a refetch fails', () => {
    mockUseExerciseDashboard.mockReturnValue(
      dashboardResult({ isError: true })
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('Sets per Muscle')).toBeTruthy();
    expect(screen.queryByText('Failed to load exercise statistics')).toBeNull();
  });

  it('shows an error state when the dashboard fails to load', () => {
    mockUseExerciseDashboard.mockReturnValue(
      dashboardResult({ data: undefined, isError: true })
    );
    const screen = render(<ExerciseStatisticsScreen {...props} />);
    expect(screen.getByText('Failed to load exercise statistics')).toBeTruthy();
  });

  describe('customization', () => {
    beforeEach(() => {
      __resetAppPreferencesStoreForTests();
    });

    it('opens on the default range from Customize Reports', () => {
      useAppPreferencesStore.setState({ reportDefaultRange: '90d' });
      render(<ExerciseStatisticsScreen {...props} />);
      expect(mockUseExerciseDashboard).toHaveBeenLastCalledWith('90d', null);
    });

    it('leaves out the sections turned off there', () => {
      useAppPreferencesStore.setState({
        hiddenReportSections: [
          'exercise.setsPerMuscle',
          'exercise.heatMap',
          'exercise.analysis',
        ],
      });
      const screen = render(<ExerciseStatisticsScreen {...props} />);
      expect(screen.queryByText('Sets per Muscle')).toBeNull();
      expect(screen.queryByText('Muscle Heat Map')).toBeNull();
      expect(screen.queryByText('More Analysis')).toBeNull();
      expect(screen.getByText('Workouts')).toBeTruthy();
    });

    it('loads the days picked with the Custom option', () => {
      const screen = render(<ExerciseStatisticsScreen {...props} />);
      fireEvent.press(screen.getByText('Custom'));
      expect(mockUseExerciseDashboard).toHaveBeenLastCalledWith('custom', {
        startDate: '2026-09-01',
        endDate: '2026-09-20',
      });
    });
  });
});
