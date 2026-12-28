import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { apiCall } from '@/api/api';
import { checkInKeys } from '@/api/keys/checkin';
import {
  useCheckInMeasurementsForDate,
  useSaveCheckInMeasurementsMutation,
} from '@/hooks/CheckIn/useCheckIn';

jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));

const request = jest.mocked(apiCall);
const date = '2026-05-15';
const dayKey = checkInKeys.dayCheckIn(date);
const row = {
  entry_date: date,
  id: 'row',
  user_id: 'user',
  created_by_user_id: 'user',
  updated_by_user_id: 'user',
  updated_at: '2026-05-15T12:00:00Z',
  waist: 90,
};
const saved = { ...row, waist: 91 };

function setup() {
  request.mockReset();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(dayKey, row);
  const { result } = renderHook(
    () => ({
      day: useCheckInMeasurementsForDate(date),
      save: useSaveCheckInMeasurementsMutation(),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
  const submit = () =>
    result.current.save.mutateAsync({ entry_date: date, waist: 91 });
  return { result, submit, client };
}

it('waits for the day refresh before the form releases the saved draft', async () => {
  const { result, submit } = setup();
  let finish!: (rows: (typeof row)[]) => void;
  request.mockResolvedValueOnce(saved).mockReturnValueOnce(
    new Promise<(typeof row)[]>((resolve) => {
      finish = resolve;
    })
  );
  const settled = jest.fn();
  const saving = submit().then(settled);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(settled).not.toHaveBeenCalled();
  await act(async () => {
    finish([{ ...row, waist: 92 }]);
    await saving;
  });
  await waitFor(() => expect(result.current.day.data?.waist).toBe(92));
});

it('keeps the confirmed row if the follow-up read fails', async () => {
  const { result, submit } = setup();
  request
    .mockResolvedValueOnce(saved)
    .mockRejectedValueOnce(new Error('Read failed'));
  await act(async () => {
    await submit();
  });
  await waitFor(() => expect(result.current.day.isRefetchError).toBe(true));
  expect(result.current.day.data?.waist).toBe(91);
});

// Hold the POST open so the day cache can change before the server replies.
// Fail subsequent reads so a successful refetch cannot mask a stale cache.
async function startPendingSave() {
  const { client, result, submit } = setup();
  let finish!: (response: typeof saved) => void;
  request
    .mockReturnValueOnce(
      new Promise<typeof saved>((resolve) => {
        finish = resolve;
      })
    )
    .mockRejectedValue(new Error('Read failed'));
  const saving = submit();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const confirm = () =>
    act(async () => {
      finish(saved);
      await saving;
    });
  return { client, result, confirm };
}

it('does not replace a newer reading that arrived during the POST if refetch fails', async () => {
  const { client, result, confirm } = await startPendingSave();
  act(() => {
    client.setQueryData(dayKey, { ...row, waist: 92 });
  });
  await confirm();
  await waitFor(() => expect(result.current.day.isRefetchError).toBe(true));
  expect(result.current.day.data?.waist).toBe(92);
});

it('keeps the confirmed row when reads fail both during and after the POST', async () => {
  const { client, confirm } = await startPendingSave();
  await act(async () => {
    await client.refetchQueries({ queryKey: dayKey });
  });
  expect(client.getQueryState(dayKey)?.status).toBe('error');

  await confirm();
  expect(request).toHaveBeenCalledTimes(3);
  expect(client.getQueryData(dayKey)).toEqual(saved);
});

it('does not write the previous profile’s response into a replacement query with the same update count', async () => {
  const { client, confirm } = await startPendingSave();
  const before = client.getQueryState(dayKey);
  const other = { ...row, id: 'other-row', user_id: 'other-user', waist: 77 };
  act(() => {
    // Switching profiles clears the cache. The date key can be reused.
    client.clear();
    client.setQueryData(dayKey, other);
  });
  expect(client.getQueryState(dayKey)?.dataUpdateCount).toBe(
    before?.dataUpdateCount
  );

  await confirm();
  expect(client.getQueryData(dayKey)).toEqual(other);
});
