import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useRefetchOnForeground } from '../../src/hooks/useRefetchOnForeground';

// The react-native preset already mocks AppState.addEventListener, so the spy
// below is that mock and keeps its calls unless they are cleared.
beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

function captureAppState() {
  const remove = jest.fn();
  const state: { listener?: (status: AppStateStatus) => void } = {};
  const addEventListener = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, callback) => {
      state.listener = callback;
      return { remove };
    });
  return { state, remove, addEventListener };
}

it('refetches each time the app comes back, not when it leaves', () => {
  const { state } = captureAppState();
  const refetch = jest.fn();
  renderHook(() => useRefetchOnForeground(refetch));

  act(() => state.listener?.('background'));
  act(() => state.listener?.('inactive'));
  expect(refetch).not.toHaveBeenCalled();

  act(() => state.listener?.('active'));
  act(() => state.listener?.('background'));
  act(() => state.listener?.('active'));
  expect(refetch).toHaveBeenCalledTimes(2);
});

it('removes its listener on unmount', () => {
  const { remove } = captureAppState();
  const { unmount } = renderHook(() => useRefetchOnForeground(jest.fn()));
  expect(remove).not.toHaveBeenCalled();
  unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

it('listens to nothing while disabled, and starts once enabled', () => {
  const { state, addEventListener } = captureAppState();
  const refetch = jest.fn();
  const { rerender } = renderHook(
    ({ enabled }: { enabled: boolean }) =>
      useRefetchOnForeground(refetch, enabled),
    { initialProps: { enabled: false } }
  );
  expect(addEventListener).not.toHaveBeenCalled();

  rerender({ enabled: true });
  expect(addEventListener).toHaveBeenCalledTimes(1);
  act(() => state.listener?.('active'));
  expect(refetch).toHaveBeenCalledTimes(1);
});
