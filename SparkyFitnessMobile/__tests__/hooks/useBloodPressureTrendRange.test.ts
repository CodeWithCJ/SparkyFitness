import { renderHook, waitFor } from '@testing-library/react-native';
import { useBloodPressureTrendRange } from '../../src/hooks/useBloodPressure';
import { fetchVitals } from '../../src/services/api/bloodPressureApi';
import {
  createTestQueryClient,
  createQueryWrapper,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/bloodPressureApi', () => ({
  fetchVitals: jest.fn(),
}));

// The device clock is read through a hook, so a test moves the day by changing what the
// mock returns instead of faking the system time.
let mockToday = '2026-11-24';
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => mockToday,
  useDeviceTimezone: () => 'UTC',
}));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: jest.fn(),
}));

const mockFetchVitals = fetchVitals as jest.MockedFunction<typeof fetchVitals>;

let queryClient: QueryClient;

beforeEach(() => {
  jest.clearAllMocks();
  mockToday = '2026-11-24';
  queryClient = createTestQueryClient();
  mockFetchVitals.mockResolvedValue([]);
});

afterEach(() => {
  queryClient.clear();
});

const render = (range: '7d' | '30d' | '90d' = '7d') =>
  renderHook(() => useBloodPressureTrendRange({ range }), {
    wrapper: createQueryWrapper(queryClient),
  });

describe('useBloodPressureTrendRange window', () => {
  test('asks for the window that ends today', async () => {
    render('7d');

    await waitFor(() => {
      expect(mockFetchVitals).toHaveBeenCalledWith('2026-11-18', '2026-11-24');
    });
  });

  test('moves the window on when the day changes while mounted', async () => {
    const { rerender } = render('7d');

    await waitFor(() => {
      expect(mockFetchVitals).toHaveBeenCalledWith('2026-11-18', '2026-11-24');
    });

    // Midnight passes with the Dashboard still mounted.
    mockToday = '2026-11-25';
    rerender({});

    await waitFor(() => {
      expect(mockFetchVitals).toHaveBeenCalledWith('2026-11-19', '2026-11-25');
    });
  });
});
