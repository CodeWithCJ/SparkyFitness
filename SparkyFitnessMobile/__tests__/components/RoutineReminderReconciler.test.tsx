import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RoutinesResponse } from '@workspace/shared';

import RoutineReminderReconciler from '../../src/components/RoutineReminderReconciler';
import { reconcileRoutineReminders } from '../../src/services/routineReminderService';
import { useFeatureOnState } from '../../src/hooks/useFeatureOnState';
import { fetchRoutinesForDay } from '../../src/services/api/routinesApi';
import { useServerConfigs } from '../../src/hooks/useServerConfigs';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import type { FeatureOnState } from '../../src/utils/featureOnState';

jest.mock('../../src/services/routineReminderService', () => ({
  reconcileRoutineReminders: jest.fn(async () => undefined),
  cancelRoutineRemindersForAccountChange: jest.fn(async () => undefined),
}));
jest.mock('../../src/hooks/useFeatureOnState', () => ({
  useFeatureOnState: jest.fn(),
}));
jest.mock('../../src/services/api/routinesApi', () => ({
  fetchRoutinesForDay: jest.fn(),
  setRoutineDone: jest.fn(),
}));
jest.mock('../../src/hooks/useServerConfigs', () => ({
  useServerConfigs: jest.fn(),
}));
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => '2026-12-20',
}));

const mockReconcile = jest.mocked(reconcileRoutineReminders);
const mockFeatureState = jest.mocked(useFeatureOnState);
const mockFetchRoutines = jest.mocked(fetchRoutinesForDay);
const mockServerConfigs = jest.mocked(useServerConfigs);

const routinesResponse: RoutinesResponse = {
  date: '2026-12-20',
  routines: [
    {
      id: 'r1',
      name: 'Brush teeth',
      display_name: 'Brush teeth',
      routine_group: null,
      notes: null,
      schedule_type: 'daily',
      schedule_days_of_week: null,
      schedule_interval_days: null,
      schedule_start_date: null,
      reminder_times: ['08:00'],
      due: true,
      done: null,
      streak: 0,
    },
  ],
};

function mockFeature(state: FeatureOnState) {
  mockFeatureState.mockReturnValue({
    state,
    refetch: jest.fn(async () => undefined),
  } as never);
}

describe('RoutineReminderReconciler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
    mockServerConfigs.mockReturnValue({
      activeConfigId: 'server-1',
      isLoading: false,
    } as never);
    mockFeature('on');
    mockFetchRoutines.mockResolvedValue(routinesResponse);
  });

  const renderReconciler = () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={client}>
        <RoutineReminderReconciler />
      </QueryClientProvider>
    );
  };

  it('reconciles the day’s routines when the feature is on', async () => {
    renderReconciler();
    await waitFor(() =>
      expect(mockReconcile).toHaveBeenCalledWith({
        mode: 'on',
        routines: routinesResponse.routines,
        today: '2026-12-20',
      })
    );
  });

  it('cancels and clears reminders when the feature is off', async () => {
    mockFeature('off');
    renderReconciler();
    await waitFor(() =>
      expect(mockReconcile).toHaveBeenCalledWith({
        mode: 'off',
        dismissDelivered: true,
      })
    );
  });

  it('leaves reminders as they are while the feature state is unknown', async () => {
    mockFeature('unknown');
    renderReconciler();
    await waitFor(() => expect(mockFeatureState).toHaveBeenCalled());
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('cancels reminders when notifications or the routine switch are off', async () => {
    useAppPreferencesStore.setState({ routineRemindersEnabled: false });
    renderReconciler();
    await waitFor(() =>
      expect(mockReconcile).toHaveBeenCalledWith({ mode: 'off' })
    );
  });
});
