import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useSymptomActions } from '../../src/hooks/useSymptoms';
import { serverConfigsQueryKey } from '../../src/hooks/queryKeys';
import { logSymptomEntry } from '../../src/services/api/symptomsApi';
import { scheduleOngoingEpisodeNudge } from '../../src/services/symptomReminderService';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import {
  createQueryWrapper,
  createTestQueryClient,
  type QueryClient,
} from './queryTestUtils';

jest.mock('../../src/services/storage', () => ({
  ...jest.requireActual('../../src/services/storage'),
  getActiveServerConfig: jest.fn(async () => ({ id: 's1' })),
}));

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

  it('schedules no nudge when the account changed while the save was on its way', async () => {
    queryClient.setQueryData(serverConfigsQueryKey, {
      activeConfig: { id: 'server-a', url: 'https://a.example.com' },
    });
    let answer: (value: unknown) => void = () => {};
    jest.mocked(logSymptomEntry).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }) as never
    );
    const { result } = renderHook(() => useSymptomActions(), {
      wrapper: createQueryWrapper(queryClient),
    });

    let saved: Promise<unknown> = Promise.resolve();
    act(() => {
      saved = result.current.logEntry.mutateAsync({} as never);
    });
    // The save is on its way when another account signs in: the nudges are
    // cancelled and the cache goes.
    await waitFor(() => expect(logSymptomEntry).toHaveBeenCalled());
    bumpAccountGeneration();
    queryClient.clear();
    await act(async () => {
      answer(ongoingEpisode);
      await saved;
    });

    expect(scheduleOngoingEpisodeNudge).not.toHaveBeenCalled();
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
