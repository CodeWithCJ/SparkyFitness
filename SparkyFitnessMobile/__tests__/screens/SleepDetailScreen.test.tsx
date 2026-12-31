import { RoundedRect } from '@shopify/react-native-skia';
import React from 'react';
import { Dimensions } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import SleepDetailScreen from '../../src/screens/SleepDetailScreen';
import { usePreferences } from '../../src/hooks/usePreferences';
import { useSkinTemperature } from '../../src/hooks/useSkinTemperature';
import { useSleepBiometricTrend } from '../../src/hooks/useSleepBiometricTrend';
import { useSleepDetail } from '../../src/hooks/useSleepDetail';
import { initializeI18n } from '../../src/localization/i18n';
import { addDays, getTodayDate } from '../../src/utils/dateUtils';
import { buildSleepEntry, buildStageEvent } from '../helpers/sleepFixtures';
import { expectScalableSleepText } from '../helpers/sleepLayout';

jest.mock('../../src/hooks/useSleepDetail', () => ({
  useSleepDetail: jest.fn(),
}));

jest.mock('../../src/hooks/useSkinTemperature', () => ({
  useSkinTemperature: jest.fn(() => null),
}));

jest.mock('../../src/hooks/useSleepBiometricTrend', () => ({
  useSleepBiometricTrend: jest.fn(() => ({
    points: [],
    isLoading: false,
    isError: false,
  })),
}));

// Covered by its own test; it fetches the night separately.
jest.mock('../../src/components/SleepNightSection', () => ({
  __esModule: true,
  default: () => null,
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

// Sleep times follow the account's 12h/24h `time_format`, same as diary food entries.
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(() => ({ preferences: { time_format: 'h:mm A' } })),
}));

jest.mock('uniwind', () => ({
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

jest.mock('../../src/components/StatusView', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      title,
      loading,
      action,
    }: {
      title?: string;
      loading?: boolean;
      action?: { label: string; onPress: () => void };
    }) => (
      <View testID={loading ? 'status-view-loading' : 'status-view'}>
        <Text>{title}</Text>
        {action ? (
          <Pressable testID="status-action" onPress={action.onPress}>
            <Text>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
    ),
  };
});

const mockUseSleepDetail = useSleepDetail as jest.MockedFunction<
  typeof useSleepDetail
>;

const DAY = '2026-08-23';
const ENTRY_ID = 'entry-main';

type DetailResult = ReturnType<typeof useSleepDetail>;

const setupScreen = (overrides: Partial<DetailResult> = {}) => {
  const entry = buildSleepEntry({ id: ENTRY_ID });
  mockUseSleepDetail.mockReturnValue({
    entry,
    isMainSleep: true,
    stages: [buildStageEvent()],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
    ...overrides,
  } as DetailResult);

  const route = { params: { entryId: ENTRY_ID, day: DAY } };
  return render(
    <SleepDetailScreen
      {...({ route, navigation: { navigate: jest.fn() } } as never)}
    />
  );
};

describe('SleepDetailScreen', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (usePreferences as jest.Mock).mockReturnValue({
      preferences: { time_format: 'h:mm A' },
    });
  });

  test('renders header, hypnogram, breakdown and biometrics for a full entry', () => {
    const { getByTestId, queryByTestId } = setupScreen();

    expect(getByTestId('sleep-detail-header')).toBeTruthy();
    expect(getByTestId('hypnogram')).toBeTruthy();
    expect(getByTestId('sleep-stages-breakdown')).toBeTruthy();
    expect(getByTestId('sleep-biometrics')).toBeTruthy();
    // Sleep debt is desktop-report territory and must not appear here.
    expect(queryByTestId('sleep-debt')).toBeNull();
  });

  test.each([
    [320, 1, false],
    [320, 1.15, false],
    [360, 1.12, false],
    [320, 3.2, true],
    [360, 3.571, true],
    [768, 3.571, true],
    [1024, 2, false],
    [1024, 3.2, true],
    [1024, 3.571, true],
  ] as const)(
    'positions the bar against the measured label at %i dp and %f scale',
    (width, fontScale, stacked) => {
      const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
        width,
        height: 900,
        fontScale,
        scale: 3,
      });
      try {
        const { getByTestId, getByText, UNSAFE_getByType } = setupScreen({
          stages: [buildStageEvent({ stage_type: 'asleep' })],
        });
        const plot = getByTestId('hypnogram-plot');
        const lane = getByTestId('hypnogram-lane-asleep');
        expect(lane).toHaveStyle({
          paddingBottom: stacked ? 26 : 0,
          marginBottom: stacked ? 8 : 4,
        });
        const label = getByText('Asleep (unspecified)');
        expect(label.props.style?.height).toBeUndefined();
        expectScalableSleepText(label);
        fireEvent(plot, 'layout', { nativeEvent: { layout: { width: 200 } } });
        // A label that wrapped or grew after the initial render moves its own bar.
        for (const height of [60, 100]) {
          fireEvent(lane, 'layout', {
            nativeEvent: { layout: { y: 42, height } },
          });
          expect(UNSAFE_getByType(RoundedRect).props).toMatchObject({
            y: 42 + (height - 22) / (stacked ? 1 : 2),
            width: 200,
          });
        }
      } finally {
        dimensions.mockRestore();
      }
    }
  );

  test('reflows a narrow tablet card and draws the restless lane beneath its own label', () => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 1024,
      height: 900,
      fontScale: 2,
      scale: 3,
    });
    try {
      const { getByTestId, UNSAFE_getAllByType } = setupScreen({
        entry: buildSleepEntry({
          restless_segments: [
            { t: '2026-08-22T23:10:00Z', end: '2026-08-22T23:25:00Z' },
          ],
        }),
        stages: [buildStageEvent()],
      });
      const container = getByTestId('hypnogram-container');
      const plot = getByTestId('hypnogram-plot');
      const lane = getByTestId('hypnogram-lane-restless');
      fireEvent(container, 'layout', {
        nativeEvent: { layout: { width: 656 } },
      });
      expect(lane).toHaveStyle({ paddingBottom: 0 });
      fireEvent(container, 'layout', {
        nativeEvent: { layout: { width: 256 } },
      });
      expect(lane).toHaveStyle({ paddingBottom: 26 });
      expect(plot.props.className).toContain('absolute');
      fireEvent(plot, 'layout', { nativeEvent: { layout: { width: 256 } } });
      fireEvent(lane, 'layout', {
        nativeEvent: { layout: { y: 64, height: 82 } },
      });
      fireEvent(getByTestId('hypnogram-lane-light'), 'layout', {
        nativeEvent: { layout: { y: 214, height: 54 } },
      });
      // The restless span covers half the timeline below its two-line label.
      expect(UNSAFE_getAllByType(RoundedRect).map((bar) => bar.props)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            y: 124,
            width: expect.closeTo(128),
            height: 22,
          }),
          expect.objectContaining({
            y: 246,
            width: expect.closeTo(256),
            height: 22,
          }),
        ])
      );
      fireEvent(container, 'layout', {
        nativeEvent: { layout: { width: 656 } },
      });
      expect(lane).toHaveStyle({ paddingBottom: 0 });
      expect(plot.props.className).not.toContain('absolute');
    } finally {
      dimensions.mockRestore();
    }
  });

  test('keeps the duration, score and biometric units in wrapping rows', () => {
    const { getByTestId, getByText } = setupScreen({
      entry: buildSleepEntry({
        time_asleep_in_seconds: 46740,
        sleep_score: 100,
        avg_overnight_hrv: 123,
      }),
    });
    expect(
      getByTestId('sleep-detail-header').findAll((node) =>
        node.props.className?.includes('flex-wrap')
      ).length
    ).toBeGreaterThan(0);
    expect(
      getByTestId('sleep-biometric-overnightHrv').props.className
    ).toContain('flex-wrap');
    expectScalableSleepText(
      getByText('123 ms'),
      getByText('12h 59m'),
      getByText('100')
    );
  });

  test('hides the biometrics block when SpO2 and resting HR are all null', () => {
    const { queryByTestId, getByTestId } = setupScreen({
      entry: buildSleepEntry({
        id: ENTRY_ID,
        average_spo2_value: null,
        lowest_spo2_value: null,
        highest_spo2_value: null,
        resting_heart_rate: null,
      }),
    });

    expect(queryByTestId('sleep-biometrics')).toBeNull();
    // The rest of the screen is unaffected.
    expect(getByTestId('sleep-detail-header')).toBeTruthy();
  });

  test('renders only the resting-HR row when SpO2 is absent but HR is present', () => {
    const { getByTestId, queryByTestId } = setupScreen({
      entry: buildSleepEntry({
        id: ENTRY_ID,
        average_spo2_value: null,
        lowest_spo2_value: null,
        highest_spo2_value: null,
        resting_heart_rate: 52,
      }),
    });

    expect(getByTestId('sleep-biometrics')).toBeTruthy();
    expect(getByTestId('sleep-biometric-restingHeartRate')).toBeTruthy();
    expect(queryByTestId('sleep-biometric-averageSpo2')).toBeNull();
    expect(queryByTestId('sleep-biometric-lowestSpo2')).toBeNull();
    expect(queryByTestId('sleep-biometric-highestSpo2')).toBeNull();
  });

  test('renders the overnight HRV row when the entry has an HRV value', () => {
    const { getByTestId, getByText } = setupScreen({
      entry: buildSleepEntry({
        id: ENTRY_ID,
        average_spo2_value: null,
        lowest_spo2_value: null,
        highest_spo2_value: null,
        resting_heart_rate: null,
        avg_overnight_hrv: 48,
      }),
    });

    expect(getByTestId('sleep-biometrics')).toBeTruthy();
    expect(getByTestId('sleep-biometric-overnightHrv')).toBeTruthy();
    expect(getByText('48 ms')).toBeTruthy();
  });

  test('renders skin temperature and its deviation from usual', () => {
    (useSkinTemperature as jest.Mock).mockReturnValueOnce({
      celsius: 35.1,
      deviation: -0.3,
    });
    const { getByTestId, getByText } = setupScreen({
      entry: buildSleepEntry({
        id: ENTRY_ID,
        average_spo2_value: null,
        lowest_spo2_value: null,
        highest_spo2_value: null,
        resting_heart_rate: null,
      }),
    });

    expect(getByTestId('sleep-biometric-skinTemperature')).toBeTruthy();
    expect(getByText('35.1 °C')).toBeTruthy();
    expect(
      getByTestId('sleep-biometric-skinTemperatureDeviation')
    ).toBeTruthy();
    expect(getByText('-0.3 °C')).toBeTruthy();
  });

  test('shows skin temperature in °F with miles on a server without the temperature setting', () => {
    (usePreferences as jest.Mock).mockReturnValue({
      preferences: { time_format: 'h:mm A', default_distance_unit: 'miles' },
    });
    (useSkinTemperature as jest.Mock).mockReturnValueOnce({
      celsius: 35.1,
      deviation: -0.3,
    });
    const { getByText, queryByText } = setupScreen();

    // 35.1 °C is 95.18 °F; a -0.3 °C difference is -0.54 °F (no 32° offset).
    expect(getByText('95.2 °F')).toBeTruthy();
    expect(getByText('-0.5 °F')).toBeTruthy();
    expect(queryByText('35.1 °C')).toBeNull();
  });

  test('the temperature setting wins over the distance setting', () => {
    (usePreferences as jest.Mock).mockReturnValue({
      preferences: {
        time_format: 'h:mm A',
        default_distance_unit: 'miles',
        default_temperature_unit: 'celsius',
      },
    });
    (useSkinTemperature as jest.Mock).mockReturnValueOnce({
      celsius: 35.1,
      deviation: null,
    });
    const { getByText } = setupScreen();

    expect(getByText('35.1 °C')).toBeTruthy();
  });

  test('tapping a biometric opens its trend, and tapping again closes it', () => {
    (useSleepBiometricTrend as jest.Mock).mockImplementation(
      (_day: string, key: string | null) => ({
        points:
          key === 'restingHeartRate'
            ? [
                { day: '2026-08-21', value: 55 },
                { day: '2026-08-22', value: 53 },
                { day: '2026-08-23', value: 52 },
              ]
            : [],
        isLoading: false,
        isError: false,
      })
    );
    const { getByTestId, queryByTestId } = setupScreen({
      entry: buildSleepEntry({ id: ENTRY_ID, resting_heart_rate: 52 }),
    });

    expect(queryByTestId('sleep-biometric-trend-restingHeartRate')).toBeNull();
    fireEvent.press(getByTestId('sleep-biometric-restingHeartRate'));
    expect(getByTestId('sleep-biometric-trend-restingHeartRate')).toBeTruthy();
    // Placed by night in the 30-night window ending on the entry's day.
    expect(
      getByTestId('cartesian-chart').props.data.map(
        (point: { x: number }) => point.x
      )
    ).toEqual([27, 28, 29]);

    fireEvent.press(getByTestId('sleep-biometric-restingHeartRate'));
    expect(queryByTestId('sleep-biometric-trend-restingHeartRate')).toBeNull();
  });

  test('converts the skin temperature trend to °F with the miles setting', () => {
    (usePreferences as jest.Mock).mockReturnValue({
      preferences: { time_format: 'h:mm A', default_distance_unit: 'miles' },
    });
    (useSkinTemperature as jest.Mock).mockReturnValue({
      celsius: 35,
      deviation: null,
    });
    (useSleepBiometricTrend as jest.Mock).mockReturnValue({
      points: [
        { day: '2026-08-22', value: 34 },
        { day: '2026-08-23', value: 35 },
      ],
      isLoading: false,
      isError: false,
    });
    const { getByTestId } = setupScreen();

    fireEvent.press(getByTestId('sleep-biometric-skinTemperature'));
    expect(
      getByTestId('cartesian-chart').props.data.map(
        (point: { value: number }) => point.value
      )
    ).toEqual([93.2, 95]);
    (useSkinTemperature as jest.Mock).mockReturnValue(null);
  });

  test('a nap shows no skin temperature and opens no trend', () => {
    const { getByTestId, queryByTestId } = setupScreen({
      entry: buildSleepEntry({ id: ENTRY_ID, resting_heart_rate: 52 }),
      isMainSleep: false,
    });

    expect(useSkinTemperature).toHaveBeenLastCalledWith(undefined);
    fireEvent.press(getByTestId('sleep-biometric-restingHeartRate'));
    expect(queryByTestId('sleep-biometric-trend-restingHeartRate')).toBeNull();
  });

  test.each([
    {
      isLoading: false,
      isError: false,
      message: 'Not enough nights to show a trend yet',
    },
    { isLoading: true, isError: false, message: 'Loading...' },
    { isLoading: false, isError: true, message: 'Could not load the trend' },
  ])(
    'lets an expanded trend grow for "$message"',
    ({ isLoading, isError, message }) => {
      (useSleepBiometricTrend as jest.Mock).mockReturnValue({
        points: [{ day: '2026-08-23', value: 52 }],
        isLoading,
        isError,
      });
      const { getByTestId, getByText } = setupScreen({
        entry: buildSleepEntry({ id: ENTRY_ID, resting_heart_rate: 52 }),
      });

      fireEvent.press(getByTestId('sleep-biometric-restingHeartRate'));
      const status = getByTestId(
        'sleep-biometric-trend-restingHeartRate-status'
      );
      expect(status).toHaveStyle({ minHeight: 150 });
      expect(status.props.style.height).toBeUndefined();
      expectScalableSleepText(getByText(message));
    }
  );

  test('leads the content with a Sleep title and the session’s date', () => {
    const { getByText, getByTestId } = setupScreen({
      entry: buildSleepEntry({ id: ENTRY_ID, entry_date: '2026-08-23' }),
    });

    expect(getByText('Sleep')).toBeTruthy();
    expect(getByTestId('sleep-detail-date').props.children).toBe('Sun, Aug 23');
  });

  test('renders the title and date outside the summary card, not within it', () => {
    // They sit on the page background like FoodNutritionSummary's name/brand, so the
    // date must not be a descendant of the card.
    const { getByTestId } = setupScreen();

    const card = getByTestId('sleep-detail-header');
    const collectTestIDs = (node: {
      props?: Record<string, unknown>;
      children?: unknown[];
    }): string[] => {
      const own =
        typeof node?.props?.testID === 'string' ? [node.props.testID] : [];
      const kids = (node?.children ?? []).flatMap((child) =>
        typeof child === 'string' ? [] : collectTestIDs(child as never)
      );
      return [...own, ...kids];
    };

    expect(collectTestIDs(card as never)).not.toContain('sleep-detail-date');
    expect(getByTestId('sleep-detail-date')).toBeTruthy();
  });

  test('resolves the date to Today and Yesterday like the meal-type screens', () => {
    const today = getTodayDate();

    const todayScreen = setupScreen({
      entry: buildSleepEntry({ id: ENTRY_ID, entry_date: today }),
    });
    expect(todayScreen.getByTestId('sleep-detail-date').props.children).toBe(
      'Today'
    );

    const yesterdayScreen = setupScreen({
      entry: buildSleepEntry({ id: ENTRY_ID, entry_date: addDays(today, -1) }),
    });
    expect(
      yesterdayScreen.getByTestId('sleep-detail-date').props.children
    ).toBe('Yesterday');
  });

  test('shows the loading status view without crashing on a null entry', () => {
    const { getByTestId } = setupScreen({
      entry: null,
      stages: [],
      isLoading: true,
    });

    expect(getByTestId('status-view-loading')).toBeTruthy();
  });

  test('shows an empty state rather than a blank screen when the entry is not found', () => {
    const { getByText, queryByTestId } = setupScreen({
      entry: null,
      stages: [],
      isLoading: false,
    });

    expect(getByText('Sleep entry not found')).toBeTruthy();
    expect(queryByTestId('sleep-detail-header')).toBeNull();
  });

  test('separates a failed load from a missing entry, and offers a retry', () => {
    // "May have been removed" is both wrong and a dead end when the request simply
    // failed, so the error case gets its own copy plus the refetch as its action.
    const refetch = jest.fn();
    const { getByText, getByTestId, queryByText } = setupScreen({
      entry: null,
      stages: [],
      isError: true,
      refetch,
    });

    expect(getByText('Could not load this sleep session')).toBeTruthy();
    expect(queryByText('Sleep entry not found')).toBeNull();

    fireEvent.press(getByTestId('status-action'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  test('offers no retry for a not-found entry, which refetching cannot fix', () => {
    const { getByText, queryByTestId } = setupScreen({
      entry: null,
      stages: [],
      isError: false,
    });

    expect(getByText('Sleep entry not found')).toBeTruthy();
    expect(queryByTestId('status-action')).toBeNull();
  });

  test('omits the score from the header when sleep_score is null', () => {
    const { queryByTestId, queryByText, getByText } = setupScreen({
      entry: buildSleepEntry({ id: ENTRY_ID, sleep_score: null }),
    });

    expect(queryByTestId('sleep-score')).toBeNull();
    expect(queryByText('null')).toBeNull();
    expect(queryByText('NaN')).toBeNull();
    // Time asleep is still shown.
    expect(getByText('7h 30m')).toBeTruthy();
  });

  test('falls back to the hypnogram empty state while the breakdown still renders', () => {
    const { getByTestId, queryByTestId } = setupScreen({ stages: [] });

    expect(getByTestId('hypnogram-empty')).toBeTruthy();
    expect(queryByTestId('hypnogram')).toBeNull();
    // The breakdown reads the aggregate columns, so it survives having no stage events.
    expect(getByTestId('sleep-stages-breakdown')).toBeTruthy();
  });
});
