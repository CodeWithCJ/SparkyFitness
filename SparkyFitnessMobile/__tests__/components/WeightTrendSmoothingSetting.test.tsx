import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import WeightTrendSmoothingSetting from '../../src/components/WeightTrendSmoothingSetting';
import { usePreferences } from '../../src/hooks/usePreferences';
import { updatePreferences } from '../../src/services/api/preferencesApi';
import { preferencesQueryKey } from '../../src/hooks/queryKeys';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isConnected: true }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(),
}));
jest.mock('../../src/services/api/preferencesApi', () => ({
  updatePreferences: jest.fn(),
}));
jest.mock('../../src/components/BottomSheetPicker', () => {
  const { Pressable, Text } = require('react-native');
  return ({
    options,
    value,
    onSelect,
  }: {
    value: string | number;
    options: { value: string | number; label: string }[];
    onSelect: (value: string | number) => void;
  }) => [
    <Text key="selected" testID={`selected-${options.length}`}>
      {String(value)}
    </Text>,
    ...options.map((option) => (
      <Pressable
        key={String(option.value)}
        onPress={() => onSelect(option.value)}
      >
        <Text>{option.label}</Text>
      </Pressable>
    )),
  ];
});

beforeAll(() => initializeI18n());

const mockPreferences = (preferences: Record<string, unknown>) =>
  jest.mocked(usePreferences).mockReturnValue({
    preferences,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof usePreferences>);

function setup() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <WeightTrendSmoothingSetting />
    </QueryClientProvider>
  );
  return { client, invalidate };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('WeightTrendSmoothingSetting', () => {
  test('defaults to the 7-day average and offers no strength row', () => {
    mockPreferences({});
    const { client } = setup();
    expect(screen.getByText('7-day average')).toBeTruthy();
    expect(screen.queryByText('Smoothing strength')).toBeNull();
    client.clear();
  });

  test('saves the method and refreshes the preference cache', async () => {
    mockPreferences({ weight_trend_smoothing: 'sma' });
    jest
      .mocked(updatePreferences)
      .mockResolvedValue({ weight_trend_smoothing: 'ema' });
    const { client, invalidate } = setup();
    fireEvent.press(screen.getByText('Exponential'));
    await waitFor(() =>
      expect(updatePreferences).toHaveBeenCalledWith({
        weight_trend_smoothing: 'ema',
      })
    );
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: preferencesQueryKey })
    );
    client.clear();
  });

  test('shows the strength row for the exponential method and saves a choice', async () => {
    mockPreferences({
      weight_trend_smoothing: 'ema',
      weight_trend_ema_alpha: 0.25,
    });
    jest.mocked(updatePreferences).mockResolvedValue({});
    const { client } = setup();
    expect(screen.getByText('Smoothing strength')).toBeTruthy();
    fireEvent.press(screen.getByText('50% of each new day'));
    await waitFor(() =>
      expect(updatePreferences).toHaveBeenCalledWith({
        weight_trend_smoothing: 'ema',
        weight_trend_ema_alpha: 0.5,
      })
    );
    client.clear();
  });
});
