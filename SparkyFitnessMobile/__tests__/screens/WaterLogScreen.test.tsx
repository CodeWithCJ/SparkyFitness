import React from 'react';
import { Alert, AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import type { WaterIntakeLogEntry } from '@workspace/shared';
import WaterLogScreen from '../../src/screens/WaterLogScreen';
import {
  deleteWaterIntakeLogEntry,
  fetchWaterIntakeLog,
  updateWaterIntakeLogTime,
} from '../../src/services/api/measurementsApi';

let mockTimeSheetProps: {
  value: string;
  commitOn?: string;
  onSelectTime: (time: string) => void;
} = {
  value: '',
  onSelectTime: () => {},
};
const mockTimeSheetPresent = jest.fn();

jest.mock('../../src/components/TimeSheet', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ReactModule.forwardRef(
      (
        props: {
          value: string;
          commitOn?: string;
          onSelectTime: (time: string) => void;
        },
        ref: React.Ref<unknown>
      ) => {
        ReactModule.useImperativeHandle(ref, () => ({
          present: mockTimeSheetPresent,
          dismiss: jest.fn(),
        }));
        mockTimeSheetProps = props;
        return <View testID="time-sheet" />;
      }
    ),
  };
});

jest.mock('../../src/services/api/measurementsApi', () => ({
  fetchWaterIntakeLog: jest.fn(),
  deleteWaterIntakeLogEntry: jest.fn(),
  updateWaterIntakeLogTime: jest.fn(),
}));

let mockPreferences:
  | {
      timezone?: string | null;
      time_format?: string;
      water_display_unit?: string;
    }
  | undefined = {
  timezone: 'UTC',
  time_format: 'HH:mm',
  water_display_unit: 'ml',
};

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: mockPreferences,
  }),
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

const mockFetch = fetchWaterIntakeLog as jest.MockedFunction<
  typeof fetchWaterIntakeLog
>;
const mockDelete = deleteWaterIntakeLogEntry as jest.MockedFunction<
  typeof deleteWaterIntakeLogEntry
>;
const mockUpdateTime = updateWaterIntakeLogTime as jest.MockedFunction<
  typeof updateWaterIntakeLogTime
>;

function entry(overrides: Partial<WaterIntakeLogEntry>): WaterIntakeLogEntry {
  return {
    id: 'log-1',
    user_id: 'user-1',
    entry_date: '2026-11-02',
    water_ml: 250,
    container_id: 1,
    container_name: 'Glass',
    source: 'manual',
    created_at: '2026-11-02T09:15:00.000Z',
    logged_at: '2026-11-02T09:15:00.000Z',
    food_entry_id: null,
    ...overrides,
  };
}

function renderScreen(
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
) {
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <WaterLogScreen
        navigation={{} as never}
        route={
          {
            key: 'WaterLog',
            name: 'WaterLog',
            params: { date: '2026-11-02' },
          } as never
        }
      />
    </QueryClientProvider>
  );
  return { ...utils, invalidate, queryClient };
}

describe('WaterLogScreen', () => {
  let onAppStateChange: (state: AppStateStatus) => void = () => {};
  let appState: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPreferences = {
      timezone: 'UTC',
      time_format: 'HH:mm',
      water_display_unit: 'ml',
    };
    appState = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_, cb) => {
        onAppStateChange = cb;
        return { remove: jest.fn() };
      });
  });

  afterEach(() => {
    appState.mockRestore();
  });

  it("lists the day's drinks with time, name, amount and source", async () => {
    mockFetch.mockResolvedValue([
      entry({}),
      entry({
        id: 'log-2',
        container_name: 'Espresso',
        water_ml: 0,
        logged_at: '2026-11-02T10:05:00.000Z',
        food_entry_id: 'food-1',
      }),
      entry({
        id: 'log-3',
        container_name: null,
        water_ml: 500,
        source: 'healthkit',
        logged_at: '2026-11-02T12:30:00.000Z',
      }),
    ]);
    const { findAllByTestId, getByText, getByLabelText, queryAllByLabelText } =
      renderScreen();

    expect(await findAllByTestId('water-log-row')).toHaveLength(3);
    expect(mockFetch).toHaveBeenCalledWith('2026-11-02');
    expect(getByText('09:15')).toBeTruthy();
    expect(getByText('Glass')).toBeTruthy();
    expect(getByText('250 ml')).toBeTruthy();
    // A zero-credit drink says so instead of "0 ml", and shows its food link.
    expect(getByText('No water')).toBeTruthy();
    expect(getByLabelText('Linked to a food entry')).toBeTruthy();
    // A synced drink is labelled and has no delete.
    expect(getByText('Drink')).toBeTruthy();
    expect(getByText('Apple Health')).toBeTruthy();
    expect(queryAllByLabelText(/^Delete /)).toHaveLength(2);
    expect(queryAllByLabelText(/^Edit time for /)).toHaveLength(2);
  }, 15_000);

  it('edits a manual drink time and refreshes hydration and linked food caches', async () => {
    const linked = entry({
      id: 'log-1',
      container_name: 'White Tea',
      food_entry_id: 'food-1',
      logged_at: '2026-11-02T09:15:00.000Z',
    });
    mockFetch.mockResolvedValue([linked]);
    mockUpdateTime.mockResolvedValue({
      ...linked,
      logged_at: '2026-11-02T08:30:00.000Z',
    });
    const { findByLabelText, invalidate } = renderScreen();

    fireEvent.press(
      await findByLabelText('Edit time for White Tea, currently 09:15')
    );
    expect(mockTimeSheetPresent).toHaveBeenCalledWith('09:15');
    expect(mockTimeSheetProps.commitOn).toBe('done');

    await act(async () => {
      mockTimeSheetProps.onSelectTime('08:30');
    });

    await waitFor(() =>
      expect(mockUpdateTime).toHaveBeenCalledWith(
        'log-1',
        '2026-11-02T08:30:00.000Z'
      )
    );
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith(
        expect.objectContaining({
          queryKey: ['waterIntakeLog', '2026-11-02'],
        })
      )
    );
    expect(invalidate).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ['dailySummary', '2026-11-02'],
      })
    );
    expect(invalidate).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ['foodEntriesRange'],
      })
    );
  });

  it('does not call updateWaterIntakeLogTime when the selected time is unchanged', async () => {
    mockFetch.mockResolvedValue([entry({ id: 'log-1' })]);
    const { findByLabelText } = renderScreen();

    fireEvent.press(
      await findByLabelText('Edit time for Glass, currently 09:15')
    );
    await act(async () => {
      mockTimeSheetProps.onSelectTime('09:15');
    });

    expect(mockUpdateTime).not.toHaveBeenCalled();
  });

  it('shows an error toast if updating a drink time fails', async () => {
    mockFetch.mockResolvedValue([entry({ id: 'log-1' })]);
    mockUpdateTime.mockRejectedValue(new Error('network error'));
    const { findByLabelText } = renderScreen();

    fireEvent.press(
      await findByLabelText('Edit time for Glass, currently 09:15')
    );
    await act(async () => {
      mockTimeSheetProps.onSelectTime('08:30');
    });

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith({
        type: 'error',
        text1: 'Could not update drink time',
      })
    );
  });

  it('does not allow editing drink times when account timezone is unavailable', async () => {
    mockPreferences = undefined;
    mockFetch.mockResolvedValue([entry({ id: 'log-1' })]);
    const { findAllByTestId, queryAllByLabelText } = renderScreen();

    expect(await findAllByTestId('water-log-row')).toHaveLength(1);
    expect(queryAllByLabelText(/^Edit time for /)).toHaveLength(0);
    expect(mockTimeSheetPresent).not.toHaveBeenCalled();
    expect(mockUpdateTime).not.toHaveBeenCalled();
  });

  it('uses the resolved account timezone when seeding and saving edited drink times', async () => {
    mockPreferences = {
      timezone: 'America/New_York',
      time_format: 'HH:mm',
      water_display_unit: 'ml',
    };
    const item = entry({
      id: 'log-1',
      container_name: 'Matcha',
      logged_at: '2026-11-02T14:15:00.000Z',
    });
    mockFetch.mockResolvedValue([item]);
    mockUpdateTime.mockResolvedValue({
      ...item,
      logged_at: '2026-11-02T13:30:00.000Z',
    });
    const { findByLabelText } = renderScreen();

    fireEvent.press(
      await findByLabelText('Edit time for Matcha, currently 09:15')
    );
    expect(mockTimeSheetPresent).toHaveBeenCalledWith('09:15');

    await act(async () => {
      mockTimeSheetProps.onSelectTime('08:30');
    });

    await waitFor(() =>
      expect(mockUpdateTime).toHaveBeenCalledWith(
        'log-1',
        '2026-11-02T13:30:00.000Z'
      )
    );
  });

  it('shows an empty state when nothing was logged', async () => {
    mockFetch.mockResolvedValue([]);
    const { findByText } = renderScreen();
    expect(await findByText('No drinks logged')).toBeTruthy();
  });

  it('deletes a drink after confirming and refreshes the day', async () => {
    mockFetch.mockResolvedValue([entry({ food_entry_id: 'food-1' })]);
    mockDelete.mockResolvedValue();
    const alert = jest.spyOn(Alert, 'alert');
    const { findByLabelText, invalidate } = renderScreen();

    fireEvent.press(await findByLabelText('Delete Glass at 09:15'));
    expect(alert).toHaveBeenCalledWith(
      'Delete drink',
      'Delete this drink? Its food diary entry is deleted too.',
      expect.any(Array)
    );
    const buttons = alert.mock.calls[0][2]!;
    buttons.find((b) => b.style === 'destructive')!.onPress!();

    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('log-1'));
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith(
        expect.objectContaining({
          queryKey: ['waterIntakeLog', '2026-11-02'],
        })
      )
    );
  });

  it('keeps the cached drinks when a refetch fails', async () => {
    mockFetch.mockResolvedValueOnce([entry({})]);
    const { findAllByTestId, queryByText, queryClient } = renderScreen();
    expect(await findAllByTestId('water-log-row')).toHaveLength(1);

    mockFetch.mockRejectedValue(new Error('offline'));
    await queryClient.invalidateQueries({
      queryKey: ['waterIntakeLog', '2026-11-02'],
    });

    await waitFor(() =>
      expect(
        queryClient.getQueryState(['waterIntakeLog', '2026-11-02'])?.status
      ).toBe('error')
    );
    // React Query notifies observers on a zero-delay timer; let it commit.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(queryByText('Could not load drinks')).toBeNull();
    expect(await findAllByTestId('water-log-row')).toHaveLength(1);
  });

  it('shows the error view when the first load fails', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    const { findByText } = renderScreen();
    expect(await findByText('Could not load drinks')).toBeTruthy();
  });

  it('keeps a row disabled while its delete runs after another delete finishes', async () => {
    mockFetch.mockResolvedValue([
      entry({ id: 'log-1' }),
      entry({ id: 'log-2', logged_at: '2026-11-02T10:05:00.000Z' }),
    ]);
    let resolveFirst!: () => void;
    mockDelete
      .mockImplementationOnce(
        () => new Promise<void>((resolve) => (resolveFirst = resolve))
      )
      .mockImplementationOnce(() => new Promise<void>(() => {}));
    const alert = jest.spyOn(Alert, 'alert');
    const { findByLabelText, getByLabelText } = renderScreen();

    const confirmLast = () => {
      const buttons = alert.mock.calls[alert.mock.calls.length - 1][2]!;
      buttons.find((b) => b.style === 'destructive')!.onPress!();
    };
    fireEvent.press(await findByLabelText('Delete Glass at 09:15'));
    confirmLast();
    fireEvent.press(getByLabelText('Delete Glass at 10:05'));
    confirmLast();
    await waitFor(() => expect(mockDelete).toHaveBeenCalledTimes(2));

    resolveFirst();
    // The first delete's cleanup refetches the day.
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    // The second delete is still in flight: tapping it again must do nothing.
    const before = alert.mock.calls.length;
    fireEvent.press(getByLabelText('Delete Glass at 10:05'));
    expect(alert.mock.calls.length).toBe(before);
  });

  it('refetches the drinks when the app returns to the foreground', async () => {
    mockFetch.mockResolvedValueOnce([entry({})]);
    const { findAllByTestId, queryAllByTestId } = renderScreen();
    expect(await findAllByTestId('water-log-row')).toHaveLength(1);

    mockFetch.mockResolvedValue([
      entry({}),
      entry({ id: 'log-2', logged_at: '2026-11-02T10:05:00.000Z' }),
    ]);
    act(() => onAppStateChange('background'));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    act(() => onAppStateChange('active'));

    await waitFor(() =>
      expect(queryAllByTestId('water-log-row')).toHaveLength(2)
    );
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('refetches cached drinks when the screen is opened again', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    mockFetch.mockResolvedValueOnce([entry({})]);
    const first = renderScreen(queryClient);
    expect(await first.findAllByTestId('water-log-row')).toHaveLength(1);
    first.unmount();

    mockFetch.mockResolvedValue([
      entry({}),
      entry({ id: 'log-2', logged_at: '2026-11-02T10:05:00.000Z' }),
    ]);
    const second = renderScreen(queryClient);
    await waitFor(() =>
      expect(second.queryAllByTestId('water-log-row')).toHaveLength(2)
    );
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
