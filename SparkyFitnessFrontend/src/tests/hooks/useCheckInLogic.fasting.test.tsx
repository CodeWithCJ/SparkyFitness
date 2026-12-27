import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useCheckInLogic } from '@/hooks/CheckIn/useCheckInLogic';
import { getFastingHistory } from '@/api/Fasting/fastingService';
import { fastingKeys } from '@/api/keys/fasting';
import type { FastingLog } from '@/types/fasting';
import { setWebFeatureChoices } from '@/tests/mocks/webFeatures';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock(
  '@/hooks/Settings/useFeatureChoices',
  () => jest.requireActual('@/tests/mocks/webFeatures').featureChoicesModule
);
jest.mock(
  '@/hooks/useCycle',
  () => jest.requireActual('@/tests/mocks/webFeatures').cycleModule
);
let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'user-1',
    isActingOnBehalf: mockActingOnBehalf,
  }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', activeUserId: 'user-1' } }),
}));
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: undefined }),
}));
jest.mock('@/hooks/usePregnancy', () => ({
  usePregnancyOverview: () => ({ data: undefined }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: 'kg',
    measurementUnit: 'cm',
    formatDateInUserTimezone: () => '2026-11-01',
    bodyFatAlgorithm: 'U.S. Navy',
    timezone: 'UTC',
  }),
}));

// The check-in's other data: nothing recorded.
jest.mock('@/hooks/CheckIn/useCheckIn', () => {
  const query = () => ({ data: undefined });
  const mutation = () => ({ mutateAsync: jest.fn(), isPending: false });
  return {
    useCustomCategories: query,
    useRecentCustomMeasurements: query,
    useRecentStandardMeasurements: query,
    useLatestCheckInMeasurements: query,
    useCheckInMeasurementsForDate: query,
    useExistingCustomMeasurements: query,
    useLatestManualCustomEntriesOnOrBefore: query,
    useDeleteCustomMeasurementMutation: mutation,
    useUpdateCheckInMeasurementFieldMutation: mutation,
    useSaveCheckInMeasurementsMutation: mutation,
    useSaveCustomMeasurementMutation: mutation,
  };
});
jest.mock('@/hooks/CheckIn/useMood', () => {
  const mutation = () => ({ mutateAsync: jest.fn(), isPending: false });
  return {
    useMoodCheckinsByDate: () => ({ data: undefined, isLoading: false }),
    useCreateMoodCheckinMutation: mutation,
    useUpdateMoodCheckinMutation: mutation,
    useDeleteMoodCheckinMutation: mutation,
  };
});
jest.mock('@/api/Fasting/fastingService', () => ({
  getFastingHistory: jest.fn(),
  deleteFast: jest.fn(),
}));

const fast: FastingLog = {
  id: 'fast-1',
  user_id: 'user-1',
  start_time: '2026-10-31T20:00:00.000Z',
  end_time: '2026-11-01T12:00:00.000Z',
  target_end_time: '2026-11-01T12:00:00.000Z',
  duration_minutes: 960,
  fasting_type: '16:8',
  status: 'COMPLETED',
};

const mockGetFastingHistory = getFastingHistory as jest.MockedFunction<
  typeof getFastingHistory
>;

function renderLogic(queryClient = new QueryClient()) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/checkin?tab=fasting']}>
        {children}
      </MemoryRouter>
    </QueryClientProvider>
  );
  return renderHook(() => useCheckInLogic('user-1'), { wrapper });
}

const fastRows = (rows: { type: string }[]) =>
  rows.filter((row) => row.type === 'fasting');

describe('useCheckInLogic: recent fasts', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
    mockGetFastingHistory.mockResolvedValue([fast]);
  });

  it('reads the fasting history and lists the fasts while fasting is on', async () => {
    const { result } = renderLogic();
    await waitFor(() =>
      expect(fastRows(result.current.recentMeasurements)).toHaveLength(1)
    );
    expect(mockGetFastingHistory).toHaveBeenCalledWith(10, 0);
  });

  it('does not read the fasting history while fasting is off', async () => {
    setWebFeatureChoices({ fasting: false });
    const { result } = renderLogic();
    // Give a request that should not happen the chance to start.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockGetFastingHistory).not.toHaveBeenCalled();
    expect(fastRows(result.current.recentMeasurements)).toHaveLength(0);
  });

  it('lists no fasts already cached while fasting is off', () => {
    setWebFeatureChoices({ fasting: false });
    const queryClient = new QueryClient();
    queryClient.setQueryData(fastingKeys.list(10, 0), [fast]);
    const { result } = renderLogic(queryClient);
    expect(fastRows(result.current.recentMeasurements)).toHaveLength(0);
  });

  it("reads and lists the fasts for someone acting for the owner, whatever the owner's choice", async () => {
    setWebFeatureChoices({ fasting: false });
    mockActingOnBehalf = true;
    const { result } = renderLogic();
    await waitFor(() =>
      expect(fastRows(result.current.recentMeasurements)).toHaveLength(1)
    );
    expect(mockGetFastingHistory).toHaveBeenCalledTimes(1);
  });
});
