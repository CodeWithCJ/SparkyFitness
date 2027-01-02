import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { encodeMapLine, type ActivityMapItem } from '@workspace/shared';
import ActivityMapScreen from '../../src/screens/ActivityMapScreen';
import { fetchActivityMap } from '../../src/services/api/activityMapApi';
import { ApiError } from '../../src/services/api/errors';
import { openExerciseEntry } from '../../src/services/openExerciseEntry';
import { initializeI18n } from '../../src/localization/i18n';
import type { RootStackScreenProps } from '../../src/types/navigation';
import {
  createQueryWrapper,
  createTestQueryClient,
} from '../hooks/queryTestUtils';

jest.mock('../../src/services/api/activityMapApi', () => ({
  fetchActivityMap: jest.fn(),
}));
jest.mock('../../src/services/openExerciseEntry', () => ({
  openExerciseEntry: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: () => undefined,
}));
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => '2026-10-20',
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { default_distance_unit: 'miles' } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

const mockFetch = fetchActivityMap as jest.Mock;
const mockOpen = openExerciseEntry as jest.Mock;
const RECENT = '#2f7df6';

/** A 2 km line east along one street, `street` blocks of 500 m north. */
const activity = (
  id: string,
  entry_date: string,
  street = 0,
  sport: ActivityMapItem['sport'] = 'running'
): ActivityMapItem => ({
  exercise_entry_id: id,
  entry_date,
  name: `Activity ${id}`,
  sport,
  source: 'garmin',
  distance_km: 16.09344,
  lines: [
    encodeMapLine([
      { lat: 40 + street * 0.0045, lon: -100 },
      { lat: 40 + street * 0.0045, lon: -99.9765 },
    ]),
  ],
});

const navigation = { navigate: jest.fn() };
const renderScreen = () =>
  render(
    <ActivityMapScreen
      {...({ navigation } as unknown as RootStackScreenProps<'ActivityMap'>)}
    />,
    { wrapper: createQueryWrapper(createTestQueryClient()) }
  );
const drawn = () => screen.queryAllByTestId('map-polyline');
const tapMap = (latitude: number, longitude: number) =>
  act(() => {
    screen
      .getByTestId('map-view')
      .props.onPress({ nativeEvent: { coordinate: { latitude, longitude } } });
  });

beforeAll(async () => {
  await initializeI18n('en');
});
beforeEach(() => {
  jest.clearAllMocks();
  mockOpen.mockResolvedValue(undefined);
  mockFetch.mockResolvedValue({
    activities: [
      activity('new', '2026-10-01'),
      activity('ride', '2026-03-01', 1, 'cycling'),
      activity('old', '2025-05-01'),
    ],
    pendingCount: 0,
  });
});

describe('ActivityMapScreen', () => {
  it('draws a shared street once and counts in the chosen unit', async () => {
    renderScreen();
    expect(await screen.findByText('3 activities, 30 mi')).toBeTruthy();
    await waitFor(() => expect(drawn()).toHaveLength(2));
  });

  it('draws 1,000 activities on the same streets as a handful of shapes', async () => {
    mockFetch.mockResolvedValue({
      activities: Array.from({ length: 1000 }, (_, i) =>
        activity(`${i}`, '2026-10-01', i % 5)
      ),
      pendingCount: 0,
    });
    renderScreen();
    expect(await screen.findByText('1,000 activities, 10,000 mi')).toBeTruthy();
    await waitFor(() => expect(drawn()).toHaveLength(5), { timeout: 10000 });
  }, 20000);

  it('filters by sport and by year', async () => {
    renderScreen();
    await screen.findByText('3 activities, 30 mi');
    fireEvent.press(screen.getByLabelText('Cycling'));
    expect(screen.getByText('1 activity, 10 mi')).toBeTruthy();
    fireEvent.press(screen.getAllByLabelText('All sports').at(-1)!);
    fireEvent.press(screen.getByLabelText('2026'));
    expect(screen.getByText('2 activities, 20 mi')).toBeTruthy();
  });

  it('lists the activities at a tapped line, newest first, and opens one', async () => {
    renderScreen();
    await screen.findByText('3 activities, 30 mi');
    tapMap(40.0001, -99.99);
    expect(screen.getByText('2 activities here')).toBeTruthy();
    expect(
      screen.getAllByText(/^Activity /).map((node) => node.props.children)
    ).toEqual(['Activity new', 'Activity old']);

    fireEvent.press(screen.getByText('Activity old'));
    await waitFor(() =>
      expect(mockOpen).toHaveBeenCalledWith(navigation, 'old', 'miles')
    );
  });

  it('says so when an activity cannot be opened, or nothing is near', async () => {
    mockOpen.mockRejectedValue(new Error('gone'));
    renderScreen();
    await screen.findByText('3 activities, 30 mi');
    tapMap(40, -99.99);
    fireEvent.press(screen.getByText('Activity new'));
    await waitFor(() => expect(Toast.show).toHaveBeenCalled());
    tapMap(40.03, -99.99);
    expect(
      screen.getByText('No activities there. Tap closer to a line.')
    ).toBeTruthy();
  });

  it('draws the last 90 days in a second colour only when asked', async () => {
    renderScreen();
    await waitFor(() => expect(drawn()).toHaveLength(2));
    const recent = () =>
      drawn().filter((line) => line.props.strokeColor === RECENT);
    expect(recent()).toHaveLength(0);
    fireEvent(
      screen.getByLabelText('Highlight the last 90 days'),
      'valueChange',
      true
    );
    await waitFor(() => expect(recent()).toHaveLength(1));
  });

  it('hides both ends with Hide my home, and never shows the old lines meanwhile', async () => {
    renderScreen();
    await waitFor(() => expect(drawn()).toHaveLength(2));
    const west = () =>
      Math.min(
        ...drawn().flatMap((line) =>
          line.props.coordinates.map((c: { longitude: number }) => c.longitude)
        )
      );
    expect(west()).toBeCloseTo(-100, 4);
    fireEvent(screen.getByLabelText('Hide my home'), 'valueChange', true);
    expect(drawn()).toHaveLength(0);
    await waitFor(() => expect(drawn()).toHaveLength(2));
    // 200 m is 0.0023 degrees of longitude here.
    expect(west()).toBeGreaterThan(-99.998);
    // Zoomed in, so a tap on the hidden start is not near what is left.
    act(() => {
      screen
        .getByTestId('map-view')
        .props.onRegionChangeComplete({ latitudeDelta: 0.005 });
    });
    tapMap(40, -100);
    expect(
      screen.getByText('No activities there. Tap closer to a line.')
    ).toBeTruthy();
  });

  it.each([
    [
      0,
      'No GPS activities yet. Record a run, walk or ride and it shows up here.',
    ],
    [12, 'Still adding 12 older activities.'],
  ])('explains an empty map with %i to add', async (pendingCount, text) => {
    mockFetch.mockResolvedValue({ activities: [], pendingCount });
    renderScreen();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByTestId('map-view')).toBeNull();
  });

  it('offers a retry after an error, and names an old server', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    const { unmount } = renderScreen();
    expect(await screen.findByText('Could not load your map.')).toBeTruthy();
    expect(screen.getByText('Retry')).toBeTruthy();
    unmount();

    mockFetch.mockRejectedValue(new ApiError('Not found', 404));
    renderScreen();
    expect(
      await screen.findByText('Update your SparkyFitness server to use My map.')
    ).toBeTruthy();
  });
});
