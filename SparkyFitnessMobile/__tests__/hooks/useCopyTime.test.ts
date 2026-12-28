import { act, renderHook, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCopyTime } from '../../src/hooks/useCopyTime';
import { createQueryWrapper, createTestQueryClient } from './queryTestUtils';

let mockConfigId = 'first';
jest.mock('../../src/hooks/useServerConfigs', () => ({
  useServerConfigs: () => ({ activeConfigId: mockConfigId }),
}));

it('remembers separate choices per tool and server', async () => {
  await AsyncStorage.clear();
  const mount = (tool: 'date' | 'yesterday') =>
    renderHook(() => useCopyTime(tool), {
      wrapper: createQueryWrapper(
        createTestQueryClient({ queries: { gcTime: Infinity, retry: false } })
      ),
    });
  const first = mount('yesterday');
  await waitFor(() => expect(first.result.current.visible).toBe(true));
  expect(first.result.current.enabled).toBe(false);
  act(() => first.result.current.change(true, true));
  first.unmount();
  const date = mount('date');
  await waitFor(() => expect(date.result.current.visible).toBe(true));
  expect(date.result.current.enabled).toBe(false);
  expect(date.result.current.skipPrompt).toBe(false);
  act(() => date.result.current.change(true));
  date.unmount();
  const reopened = mount('yesterday');
  await waitFor(() => expect(reopened.result.current.enabled).toBe(true));
  expect(reopened.result.current.skipPrompt).toBe(true);
  const nextDate = mount('date');
  await waitFor(() => expect(nextDate.result.current.enabled).toBe(true));
  expect(nextDate.result.current.skipPrompt).toBe(false);
  mockConfigId = 'second';
  const other = mount('date');
  await waitFor(() => expect(other.result.current.visible).toBe(true));
  expect(other.result.current.enabled).toBe(false);
});
