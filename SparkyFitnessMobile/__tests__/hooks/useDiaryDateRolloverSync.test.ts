import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useDiaryDateRolloverSync } from '../../src/hooks/useDiaryDateRolloverSync';
import { useDiaryDateStore } from '../../src/stores/diaryDateStore';

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

function renderWithCapturedListener() {
  const listeners: ((status: AppStateStatus) => void)[] = [];
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, cb) => {
    listeners.push(cb);
    return { remove };
  });
  const { unmount } = renderHook(() => useDiaryDateRolloverSync());
  return { listeners, remove, unmount };
}

describe('useDiaryDateRolloverSync', () => {
  it('rolls the diary date forward to today when the app returns to the foreground', () => {
    // The app was last active on 2024-06-14 with the diary on that day (today).
    jest.setSystemTime(new Date(2024, 5, 14, 22, 30));
    useDiaryDateStore.setState({
      selectedDate: '2024-06-14',
      lastKnownToday: '2024-06-14',
    });

    const { listeners, remove, unmount } = renderWithCapturedListener();
    expect(listeners).toHaveLength(1);

    // Midnight passes while the app is backgrounded; it is reopened in the morning.
    jest.setSystemTime(new Date(2024, 5, 15, 7, 15));
    act(() => listeners[0]('active'));

    expect(useDiaryDateStore.getState().selectedDate).toBe('2024-06-15');
    expect(useDiaryDateStore.getState().lastKnownToday).toBe('2024-06-15');

    unmount();
    expect(remove).toHaveBeenCalled();
  });

  it('keeps a deliberately selected past date when the app returns to the foreground', () => {
    jest.setSystemTime(new Date(2024, 5, 14, 22, 30));
    useDiaryDateStore.setState({
      selectedDate: '2024-06-10',
      lastKnownToday: '2024-06-14',
    });

    const { listeners, unmount } = renderWithCapturedListener();

    jest.setSystemTime(new Date(2024, 5, 15, 7, 15));
    act(() => listeners[0]('active'));

    expect(useDiaryDateStore.getState().selectedDate).toBe('2024-06-10');
    expect(useDiaryDateStore.getState().lastKnownToday).toBe('2024-06-15');
    unmount();
  });

  it('is a no-op when the calendar day has not changed', () => {
    jest.setSystemTime(new Date(2024, 5, 15, 7, 15));
    useDiaryDateStore.setState({
      selectedDate: '2024-06-15',
      lastKnownToday: '2024-06-15',
    });

    const { listeners, unmount } = renderWithCapturedListener();
    act(() => listeners[0]('active'));

    expect(useDiaryDateStore.getState().selectedDate).toBe('2024-06-15');
    expect(useDiaryDateStore.getState().lastKnownToday).toBe('2024-06-15');
    unmount();
  });

  it('only re-anchors on active, not on background or inactive', () => {
    jest.setSystemTime(new Date(2024, 5, 14, 22, 30));
    useDiaryDateStore.setState({
      selectedDate: '2024-06-14',
      lastKnownToday: '2024-06-14',
    });

    const { listeners, unmount } = renderWithCapturedListener();

    jest.setSystemTime(new Date(2024, 5, 15, 7, 15));
    act(() => listeners[0]('background'));
    act(() => listeners[0]('inactive'));
    expect(useDiaryDateStore.getState().selectedDate).toBe('2024-06-14');
    expect(useDiaryDateStore.getState().lastKnownToday).toBe('2024-06-14');

    act(() => listeners[0]('active'));
    expect(useDiaryDateStore.getState().selectedDate).toBe('2024-06-15');
    expect(useDiaryDateStore.getState().lastKnownToday).toBe('2024-06-15');
    unmount();
  });
});
