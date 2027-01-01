import { writebackAccount } from '../../src/services/shared/writebackAccount';
import {
  initHealthConnect,
  loadHealthPreference,
} from '../../src/services/healthConnectService';
jest.mock('../../src/services/shared/writebackAccount', () => ({
  writebackAccount: jest.fn(),
}));
import { Alert } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import { CommonActions } from '@react-navigation/native';
import { navigationRef } from '../../src/components/ActiveWorkoutBar';
import { queryClient } from '../../src/hooks/queryClient';
import {
  cycleSettingsQueryKey,
  serverConnectionQueryKey,
} from '../../src/hooks/queryKeys';
import { useAddSheetActions } from '../../src/hooks/useAddSheetActions';
import { initializeI18n } from '../../src/localization/i18n';
import { useDiaryDateStore } from '../../src/stores/diaryDateStore';
import { useGuidedCheckInStore } from '../../src/stores/guidedCheckInStore';

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  navigationRef: {
    isReady: jest.fn(() => true),
    getRootState: jest.fn(),
    dispatch: jest.fn(),
  },
}));
jest.mock('../../src/components/TabsLayout', () => ({
  NON_ADD_TABS: ['Dashboard', 'Diary', 'Library', 'Settings'],
}));
jest.mock('../../src/hooks/useSyncHealthData', () => ({
  useSyncHealthData: jest.fn(),
}));
jest.mock('../../src/hooks/useStartLiveWorkout', () => ({
  promptForActiveWorkoutConflict: jest.fn(() => false),
}));
jest.mock('../../src/services/healthConnectService', () => ({
  initHealthConnect: jest.fn(),
  loadHealthPreference: jest.fn(),
}));
jest.mock('../../src/services/autoSyncCoordinator', () => ({
  isSyncClaimed: jest.fn(() => false),
}));
jest.mock('../../src/services/workoutDraftService', () => ({
  loadActiveDraft: jest.fn(),
  clearDraft: jest.fn(),
}));
jest.mock('../../src/services/storage', () => ({
  loadTimeRange: jest.fn(),
}));
jest.mock('../../src/HealthMetrics', () => ({
  HEALTH_METRICS: [
    { preferenceKey: 'syncStepsEnabled', stateKey: 'steps' },
    { preferenceKey: 'syncWeightEnabled', stateKey: 'weight' },
  ],
}));

type SyncMutation = Parameters<typeof useAddSheetActions>[0]['syncMutation'];

/** Only the fields the hook reads; handleStartCheckIn touches neither. */
const syncMutationStub = {
  isPending: false,
  mutate: jest.fn(),
} as unknown as SyncMutation;

type RouteSnapshot = {
  name: string;
  params?: object;
  state?: StateSnapshot;
};
type StateSnapshot = { index?: number; routes: RouteSnapshot[] };

/** Root stack > Tabs > Diary stack > DiaryRoot, with the Diary tab focused. */
function rootStateWithDiaryParams(params?: object): StateSnapshot {
  return {
    index: 0,
    routes: [
      {
        name: 'Tabs',
        state: {
          index: 1,
          routes: [
            { name: 'Dashboard' },
            {
              name: 'Diary',
              state: { index: 0, routes: [{ name: 'DiaryRoot', params }] },
            },
            { name: 'Add' },
            { name: 'Library' },
            { name: 'Settings' },
          ],
        },
      },
    ],
  };
}

const isReady = jest.mocked(navigationRef.isReady);
const getRootState = jest.mocked(navigationRef.getRootState);
const dispatch = jest.mocked(navigationRef.dispatch);

function renderActions() {
  return renderHook(() =>
    useAddSheetActions({ syncMutation: syncMutationStub })
  ).result.current;
}

describe('useAddSheetActions handleStartCheckIn', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    isReady.mockReturnValue(true);
    useDiaryDateStore.setState({ selectedDate: '2026-10-22' });
    useGuidedCheckInStore.setState({ progress: null });
  });

  it('offers to continue a check-in left on the same day, and opens where it stopped', () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    useGuidedCheckInStore.setState({
      progress: {
        date: '2026-10-20',
        step: 'MeasurementsAdd',
        flags: { saved: true },
      },
    });
    getRootState.mockReturnValue(
      rootStateWithDiaryParams({ selectedDate: '2026-10-20' }) as ReturnType<
        typeof navigationRef.getRootState
      >
    );

    renderActions().handleStartCheckIn();

    expect(dispatch).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'Continue your check-in?',
      'You stopped at step 2 of 3.',
      expect.any(Array),
      expect.objectContaining({ cancelable: true })
    );
    const buttons = alertSpy.mock.calls[0]?.[2] ?? [];
    buttons.find((button) => button.text === 'Continue')?.onPress?.();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({
        name: 'MeasurementsAdd',
        params: { date: '2026-10-20', guidedCheckIn: { saved: true } },
      })
    );
    alertSpy.mockRestore();
  });

  it("opens MoodLog in the guided check-in on the Diary's active date", () => {
    getRootState.mockReturnValue(
      rootStateWithDiaryParams({ selectedDate: '2026-10-20' }) as ReturnType<
        typeof navigationRef.getRootState
      >
    );

    renderActions().handleStartCheckIn();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({
        name: 'MoodLog',
        params: { date: '2026-10-20', guidedCheckIn: {} },
      })
    );
  });

  it("falls back to the diary store's date when the Diary route has none", () => {
    getRootState.mockReturnValue(
      rootStateWithDiaryParams() as ReturnType<
        typeof navigationRef.getRootState
      >
    );

    renderActions().handleStartCheckIn();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({
        name: 'MoodLog',
        params: { date: '2026-10-22', guidedCheckIn: {} },
      })
    );
  });

  it('dispatches nothing while the navigation ref is not ready', () => {
    isReady.mockReturnValue(false);

    renderActions().handleStartCheckIn();

    expect(getRootState).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('leaves the plain Mood row outside the check-in', () => {
    getRootState.mockReturnValue(
      rootStateWithDiaryParams({ selectedDate: '2026-10-20' }) as ReturnType<
        typeof navigationRef.getRootState
      >
    );

    renderActions().handleAddMood();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({
        name: 'MoodLog',
        params: { date: '2026-10-20' },
      })
    );
  });
});

describe('useAddSheetActions handleAddJournal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isReady.mockReturnValue(true);
  });

  it('opens the Journal screen', () => {
    renderActions().handleAddJournal();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({ name: 'Journal', params: undefined })
    );
  });
});

describe('useAddSheetActions handleAddBloodPressure', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isReady.mockReturnValue(true);
  });

  it('opens a blank Blood Pressure reading', () => {
    renderActions().handleAddBloodPressure();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({ name: 'BloodPressureAdd', params: {} })
    );
  });
});

describe('useAddSheetActions handleAddLabResult', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isReady.mockReturnValue(true);
  });

  it('opens a blank Lab Result entry with no marker chosen', () => {
    renderActions().handleAddLabResult();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({ name: 'LabResultAdd', params: {} })
    );
  });
});

describe('useAddSheetActions handleImportLabResult', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isReady.mockReturnValue(true);
  });

  it('opens the lab report import flow', () => {
    renderActions().handleImportLabResult();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({ name: 'LabReportImport', params: undefined })
    );
  });
});

describe('useAddSheetActions handleOpenCycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isReady.mockReturnValue(true);
    queryClient.clear();
  });

  afterAll(() => {
    queryClient.clear();
  });

  it('opens the log once cycle is set up', () => {
    queryClient.setQueryData(cycleSettingsQueryKey, {
      enabled: true,
      onboarded_at: '2026-10-01T00:00:00.000Z',
    });

    renderActions().handleOpenCycle();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({ name: 'CycleLogModal', params: undefined })
    );
  });

  it('opens the setup while cycle is on but not set up yet', () => {
    queryClient.setQueryData(cycleSettingsQueryKey, {
      enabled: true,
      onboarded_at: null,
    });

    renderActions().handleOpenCycle();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({ name: 'CycleOnboarding', params: undefined })
    );
  });
});

describe('useAddSheetActions handleCopyFromYesterday', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isReady.mockReturnValue(true);
    queryClient.clear();
    useDiaryDateStore.setState({ selectedDate: '2026-10-22' });
  });

  afterAll(() => {
    queryClient.clear();
  });

  const renderWithPresent = (presentCopyFromYesterday: jest.Mock) =>
    renderHook(() =>
      useAddSheetActions({
        syncMutation: syncMutationStub,
        presentCopyFromYesterday,
      })
    ).result.current;

  it('presents the sheet for the Diary route active date', () => {
    queryClient.setQueryData(serverConnectionQueryKey, true);
    getRootState.mockReturnValue(
      rootStateWithDiaryParams({ selectedDate: '2026-10-20' }) as ReturnType<
        typeof navigationRef.getRootState
      >
    );
    const presentCopyFromYesterday = jest.fn();

    renderWithPresent(presentCopyFromYesterday).handleCopyFromYesterday();

    expect(presentCopyFromYesterday).toHaveBeenCalledWith('2026-10-20');
  });

  it('falls back to the diary store date when the route has none', () => {
    queryClient.setQueryData(serverConnectionQueryKey, true);
    getRootState.mockReturnValue(
      rootStateWithDiaryParams() as ReturnType<
        typeof navigationRef.getRootState
      >
    );
    const presentCopyFromYesterday = jest.fn();

    renderWithPresent(presentCopyFromYesterday).handleCopyFromYesterday();

    expect(presentCopyFromYesterday).toHaveBeenCalledWith('2026-10-22');
  });

  it('prompts for a server connection and presents nothing while disconnected', () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const presentCopyFromYesterday = jest.fn();

    renderWithPresent(presentCopyFromYesterday).handleCopyFromYesterday();

    expect(presentCopyFromYesterday).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(
      'No Server Connected',
      expect.stringContaining('copy from yesterday'),
      expect.any(Array)
    );
    alertSpy.mockRestore();
  });
});

it('stops Quick Add sync after one failed profile lookup', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    jest.mocked(initHealthConnect).mockResolvedValueOnce(true);
    jest.mocked(writebackAccount).mockResolvedValueOnce(null);
    await renderActions().handleSyncHealthData();
    expect(writebackAccount).toHaveBeenCalledTimes(1);
    expect(loadHealthPreference).not.toHaveBeenCalled();
    expect(syncMutationStub.mutate).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalled();
  } finally {
    alert.mockRestore();
  }
});

it.each([false, true])(
  'Quick Add with paused imports and exports enabled = %s',
  async (enabled) => {
    jest.clearAllMocks();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      jest.mocked(initHealthConnect).mockResolvedValueOnce(true);
      jest.mocked(writebackAccount).mockResolvedValueOnce({
        key: (k) => 'export:' + k,
        importKey: (k) => 'wb:profile:' + k,
        current: () => true,
        check: () => {},
      });
      jest
        .mocked(loadHealthPreference)
        .mockImplementation(
          async (key) => enabled && key === 'export:writebackNutritionEnabled'
        );
      await renderActions().handleSyncHealthData();
      expect(syncMutationStub.mutate).toHaveBeenCalledTimes(enabled ? 1 : 0);
      if (!enabled)
        expect(alert).toHaveBeenCalledWith(
          expect.any(String),
          expect.stringContaining('Sync settings')
        );
    } finally {
      alert.mockRestore();
    }
  }
);

it.each(['read failure', 'account change'])(
  'stops Quick Add on %s and explains why',
  async (reason) => {
    jest.clearAllMocks();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      jest.mocked(initHealthConnect).mockResolvedValueOnce(true);
      let current = true;
      jest.mocked(writebackAccount).mockResolvedValueOnce({
        key: (k) => k,
        importKey: (k) => 'wb:profile:' + k,
        current: () => current,
        check: () => {},
      });
      jest
        .mocked(loadHealthPreference)
        .mockResolvedValueOnce(true)
        .mockImplementationOnce(async () => {
          if (reason === 'read failure') throw new Error('storage unavailable');
          current = false;
          return false;
        });
      await renderActions().handleSyncHealthData();
      expect(loadHealthPreference).toHaveBeenCalledWith(
        expect.stringMatching(/^wb:profile:/),
        'permission'
      );
      expect(syncMutationStub.mutate).not.toHaveBeenCalled();
      expect(alert).toHaveBeenCalledWith(
        expect.any(String),
        expect.stringContaining(
          reason === 'read failure'
            ? 'load your sync settings'
            : 'sync settings changed'
        )
      );
    } finally {
      alert.mockRestore();
    }
  }
);

describe('useAddSheetActions handleAddBowel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    isReady.mockReturnValue(true);
    useDiaryDateStore.setState({ selectedDate: '2026-10-22' });
  });

  it('logs on the Dashboard day when the Diary tab has no date yet', () => {
    getRootState.mockReturnValue(
      rootStateWithDiaryParams() as ReturnType<
        typeof navigationRef.getRootState
      >
    );

    renderActions().handleAddBowel();

    expect(dispatch).toHaveBeenCalledWith(
      CommonActions.navigate({
        name: 'BowelLog',
        params: { date: '2026-10-22' },
      })
    );
  });
});
