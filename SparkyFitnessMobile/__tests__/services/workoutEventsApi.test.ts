import { sendWorkoutEvent } from '../../src/services/api/workoutEventsApi';
import { apiFetch } from '../../src/services/api/apiClient';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: async () => ({ id: 'mine' }),
}));
const state = {
  sessionId: 's',
  sourceServerConfigId: 'mine',
  pendingCreate: null,
};
it('only sends opted-in, fresh, live events to the originating server', async () => {
  sendWorkoutEvent(state, 'workout.started', Date.now());
  useAppPreferencesStore.getState().setLiveWorkoutEvents(true);
  sendWorkoutEvent(state, 'workout.rest.completed', Date.now() - 60000);
  sendWorkoutEvent(
    { ...state, pendingCreate: {} },
    'workout.started',
    Date.now()
  );
  sendWorkoutEvent(
    { ...state, sourceServerConfigId: 'other' },
    'workout.started',
    Date.now()
  );
  sendWorkoutEvent(state, 'workout.completed', Date.now());
  await Promise.resolve();
  expect(apiFetch).toHaveBeenCalledTimes(1);
  expect(apiFetch).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.objectContaining({ event: 'workout.completed' }),
    })
  );
});
