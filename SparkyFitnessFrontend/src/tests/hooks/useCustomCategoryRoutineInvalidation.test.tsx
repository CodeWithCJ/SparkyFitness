import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import {
  useAddCategoryMutation,
  useUpdateCategoryMutation,
  useDeleteCategoryMutation,
} from '@/hooks/Settings/useCustomCategories';
import {
  addCategory,
  updateCategory,
  deleteCategory,
} from '@/api/Settings/customCategoryService';
import { checkInKeys } from '@/api/keys/checkin';
import { reportKeys } from '@/api/keys/reports';
import { routinesKeys } from '@/api/keys/routines';

jest.mock('@/api/Settings/customCategoryService', () => ({
  getCategories: jest.fn(),
  addCategory: jest.fn(),
  updateCategory: jest.fn(),
  deleteCategory: jest.fn(),
}));

test('category create, update and delete invalidate routine queries', async () => {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  jest.mocked(addCategory).mockResolvedValue({} as never);
  jest.mocked(updateCategory).mockResolvedValue({} as never);
  jest.mocked(deleteCategory).mockResolvedValue(undefined as never);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => ({
      add: useAddCategoryMutation('u1'),
      update: useUpdateCategoryMutation('u1'),
      remove: useDeleteCategoryMutation('u1'),
    }),
    { wrapper }
  );

  const createdKey = routinesKeys.day('2026-12-01');
  client.setQueryData(createdKey, { date: '2026-12-01', routines: [] });
  await act(async () => {
    await result.current.add.mutateAsync({
      user_id: 'u1',
      name: 'Routine',
      measurement_type: 'routine',
      frequency: 'Daily',
      data_type: 'boolean',
    });
  });
  expect(client.getQueryState(createdKey)?.isInvalidated).toBe(true);

  const updatedKey = routinesKeys.day('2026-12-02');
  const recentCustomKey = checkInKeys.recentCustom();
  const updatedReportKey = reportKeys.all;
  client.setQueryData(updatedKey, { date: '2026-12-02', routines: [] });
  client.setQueryData(recentCustomKey, []);
  client.setQueryData(updatedReportKey, {});
  await act(async () => {
    await result.current.update.mutateAsync({
      categoryId: 'c1',
      categoryData: { name: 'Routine' },
    });
  });
  expect(client.getQueryState(updatedKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(recentCustomKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(updatedReportKey)?.isInvalidated).toBe(true);

  const reportKey = ['reports', 'core'];
  const recentKey = ['checkIn', 'recentCustom'];
  client.setQueryData(reportKey, []);
  client.setQueryData(recentKey, []);
  const deletedKey = routinesKeys.day('2026-12-03');
  client.setQueryData(deletedKey, { date: '2026-12-03', routines: [] });
  await act(async () => {
    await result.current.remove.mutateAsync('c1');
  });
  expect(client.getQueryState(deletedKey)?.isInvalidated).toBe(true);
  expect(deleteCategory).toHaveBeenCalledWith('c1');
  expect(client.getQueryState(reportKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(recentKey)?.isInvalidated).toBe(true);
  await act(async () => {
    await result.current.remove.mutateAsync({
      categoryId: 'c1',
      mode: 'delete_with_history',
    });
  });
  expect(deleteCategory).toHaveBeenCalledWith('c1', 'delete_with_history');
  client.clear();
});
