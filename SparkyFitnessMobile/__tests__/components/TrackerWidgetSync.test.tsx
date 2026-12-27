import React from 'react';
import { act, render } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';

import TrackerWidgetSync from '../../src/components/TrackerWidgetSync';
import {
  endFastingActivity,
  showFastingActivity,
} from '../../src/services/fastingLiveActivity';
import {
  setStoredFastingLiveTimer,
  writeFastingWidgetSnapshot,
  writeMedicationWidgetSnapshot,
} from '../../src/services/trackerWidgetStorage';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';

let mockFasting: 'on' | 'off' | 'unknown' = 'on';
let mockMedications: 'on' | 'off' | 'unknown' = 'on';
let mockFast: unknown = null;
let mockGeneration = 0;
let mockFastReadAt = 1;
let mockMedicationList: unknown[] | undefined = [];
const mockRefetch = jest.fn();

jest.mock('../../src/hooks/useFeatureOnState', () => ({
  useFeatureOnState: (key: string) => ({
    state: key === 'fasting' ? mockFasting : mockMedications,
  }),
}));
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useDeviceTimezone: () => 'UTC',
  useToday: () => '2026-12-22',
}));
jest.mock('../../src/hooks/useFasting', () => ({
  useCurrentFast: () => ({
    data: mockFast,
    dataUpdatedAt: mockFastReadAt,
    refetch: mockRefetch,
  }),
  useFastingPreferences: () => ({ data: undefined }),
}));
jest.mock('../../src/hooks/useMedications', () => ({
  useMedications: () => ({ data: mockMedicationList, refetch: mockRefetch }),
  useMedicationEntries: () => ({ data: [], refetch: mockRefetch }),
}));
jest.mock('../../src/hooks/useServerConfigs', () => ({
  useServerConfigs: () => ({ activeConfigId: 'server-1' }),
}));
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: () => ({ isConnected: true }),
}));
jest.mock('../../src/offline/accountGeneration', () => ({
  accountGeneration: () => mockGeneration,
}));
jest.mock('../../src/offline/events', () => ({
  subscribeAccountChanged: () => () => {},
}));
jest.mock('../../src/services/fastingLiveActivity', () => ({
  showFastingActivity: jest.fn(),
  endFastingActivity: jest.fn(),
}));
jest.mock('../../src/services/trackerWidgetStorage', () => ({
  setStoredFastingLiveTimer: jest.fn().mockResolvedValue(undefined),
  writeFastingWidgetSnapshot: jest.fn().mockResolvedValue(undefined),
  writeMedicationWidgetSnapshot: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/services/widgetDoseResults', () => ({
  applyWidgetDoseResults: jest.fn().mockResolvedValue(undefined),
}));

const writeFasting = jest.mocked(writeFastingWidgetSnapshot);
const writeMedication = jest.mocked(writeMedicationWidgetSnapshot);

const runningFast = {
  id: 'fast-1',
  status: 'ACTIVE',
  start_time: '2026-12-22T04:00:00.000Z',
  target_end_time: '2026-12-22T20:00:00.000Z',
};

describe('TrackerWidgetSync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
    mockFasting = 'on';
    mockMedications = 'on';
    mockFast = runningFast;
    mockGeneration = 0;
    mockFastReadAt = 1;
    mockMedicationList = [];
  });

  it('writes both widgets and starts the timer for a running fast', () => {
    render(<TrackerWidgetSync />);

    expect(writeFasting).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'fasting', fastId: 'fast-1' })
    );
    expect(writeMedication).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'on', serverId: 'server-1' })
    );
    expect(showFastingActivity).toHaveBeenCalledWith(
      expect.objectContaining({ startMs: Date.parse(runningFast.start_time) })
    );
  });

  it('ends the timer when its switch is off', () => {
    useAppPreferencesStore.setState({ fastingLiveTimerEnabled: false });
    render(<TrackerWidgetSync />);

    expect(showFastingActivity).not.toHaveBeenCalled();
    expect(endFastingActivity).toHaveBeenCalled();
    expect(setStoredFastingLiveTimer).toHaveBeenCalledWith(false);
  });

  it('says off and ends the timer for a feature that is turned off', () => {
    mockFasting = 'off';
    mockMedications = 'off';
    render(<TrackerWidgetSync />);

    expect(writeFasting).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'off' })
    );
    expect(writeMedication).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'off', days: [] })
    );
    expect(endFastingActivity).toHaveBeenCalled();
  });

  it('leaves everything alone while the switches are not known', () => {
    mockFasting = 'unknown';
    mockMedications = 'unknown';
    render(<TrackerWidgetSync />);

    expect(writeFasting).not.toHaveBeenCalled();
    expect(writeMedication).not.toHaveBeenCalled();
    expect(endFastingActivity).not.toHaveBeenCalled();
  });

  it('does not write what was read under the previous account', () => {
    // The account changes between the render and its second effect.
    writeFasting.mockImplementationOnce(async () => {
      mockGeneration = 1;
    });
    mockGeneration = 0;
    render(<TrackerWidgetSync />);

    expect(writeMedication).not.toHaveBeenCalledWith(
      expect.objectContaining({ state: 'on' })
    );
  });

  it('waits for a fresh read of the fast after the app comes back', () => {
    const listener = jest
      .spyOn(AppState, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() } as never);
    const view = render(<TrackerWidgetSync />);
    const onChange = listener.mock.calls[0][1] as (s: AppStateStatus) => void;
    writeFasting.mockClear();

    act(() => onChange('active'));
    expect(writeFasting).not.toHaveBeenCalled();

    mockFastReadAt = Date.now() + 1;
    mockFast = null;
    view.rerender(<TrackerWidgetSync />);
    expect(writeFasting).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'none' })
    );
  });

  it('drops the stored names when they are hidden and nothing can be read', () => {
    mockMedicationList = undefined;
    render(<TrackerWidgetSync />);
    expect(writeMedication).not.toHaveBeenCalled();

    act(() => {
      useAppPreferencesStore.setState({ medicationReminderHideNames: true });
    });
    expect(writeMedication).toHaveBeenCalledWith(
      expect.objectContaining({ hideNames: true, days: [] })
    );
  });
});
