import { act, renderHook } from '@testing-library/react-native';
import { useSymptomActions } from '../../src/hooks/useSymptoms';
import { serverConfigsQueryKey } from '../../src/hooks/queryKeys';
import { logSymptomEntry } from '../../src/services/api/symptomsApi';
import { scheduleOngoingEpisodeNudge } from '../../src/services/symptomReminderService';
import {
  createQueryWrapper,
  createTestQueryClient,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/api/symptomsApi', () => ({
  logSymptomEntry: jest.fn(),
}));

jest.mock('../../src/services/symptomReminderService', () => ({
  scheduleOngoingEpisodeNudge: jest.fn(async () => undefined),
  cancelOngoingEpisodeNudge: jest.fn(async () => undefined),
}));

jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));

jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isExplicitlyOff: () => false }),
}));

const ongoingEpisode = {
  id: 'episode-1',
  symptom_name_snapshot: 'Migraine',
  started_at: '2026-12-13T08:00:00.000Z',
  ended_at: null,
};

let queryClient: QueryClient;

beforeEach(() => {
  jest.clearAllMocks();
  queryClient = createTestQueryClient();
  jest.mocked(logSymptomEntry).mockResolvedValue(ongoingEpisode as never);
});

afterEach(() => {
  queryClient.clear();
});

describe('logging an ongoing episode', () => {
  it('schedules its nudge for the server the episode was logged on', async () => {
    queryClient.setQueryData(serverConfigsQueryKey, {
      activeConfig: { id: 'server-a', url: 'https://a.example.com' },
    });
    const { result } = renderHook(() => useSymptomActions(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.logEntry.mutateAsync({} as never);
    });

    expect(scheduleOngoingEpisodeNudge).toHaveBeenCalledWith(
      'episode-1',
      'Migraine',
      '2026-12-13T08:00:00.000Z',
      { serverId: 'server-a' }
    );
  });

  it('leaves the server to the nudge service when none is known', async () => {
    const { result } = renderHook(() => useSymptomActions(), {
      wrapper: createQueryWrapper(queryClient),
    });

    await act(async () => {
      await result.current.logEntry.mutateAsync({} as never);
    });

    expect(scheduleOngoingEpisodeNudge).toHaveBeenCalledWith(
      'episode-1',
      'Migraine',
      '2026-12-13T08:00:00.000Z',
      { serverId: undefined }
    );
  });
});
