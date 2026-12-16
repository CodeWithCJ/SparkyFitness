import { act, renderHook, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCopyTime } from '../../src/hooks/useCopyTime';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

let mockConfigId = 'first';
jest.mock('../../src/hooks/useServerConfigs', () => ({
  useServerConfigs: () => ({ activeConfigId: mockConfigId }),
}));
jest.mock('../../src/hooks/useDeviceClock', () => ({
  useToday: () => '2026-06-10',
  useTodayInZone: () => '2026-06-11',
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { timezone: 'UTC' } }),
}));

it('remembers the switch for this server and applies it only to device today when UTC is a day ahead', async () => {
  await AsyncStorage.clear();
  const mount = (day: string) =>
    renderHook(() => useCopyTime(day), {
      wrapper: createQueryWrapper(
        createTestQueryClient({ queries: { gcTime: Infinity, retry: false } })
      ),
    });
  const first = mount('2026-06-10');
  await waitFor(() => expect(first.result.current.visible).toBe(true));
  expect(first.result.current.enabled).toBe(false);
  act(() => first.result.current.change(true, true));
  first.unmount();
  const reopened = mount('2026-06-10');
  await waitFor(() => expect(reopened.result.current.enabled).toBe(true));
  expect(reopened.result.current.skipPrompt).toBe(true);
  const tomorrow = mount('2026-06-11');
  expect(tomorrow.result.current.visible).toBe(false);
  expect(tomorrow.result.current.enabled).toBe(false);
  mockConfigId = 'second';
  const other = mount('2026-06-10');
  await waitFor(() => expect(other.result.current.visible).toBe(true));
  expect(other.result.current.enabled).toBe(false);
});
