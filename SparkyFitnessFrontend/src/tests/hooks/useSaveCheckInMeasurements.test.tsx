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
  client.setQueryData(checkInKeys.dayCheckIn(date), row);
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

it('does not replace a newer reading that arrived during the POST if refetch fails', async () => {
  const { client, result, submit } = setup();
  let finish!: (response: typeof saved) => void;
  request
    .mockReturnValueOnce(
      new Promise<typeof saved>((resolve) => {
        finish = resolve;
      })
    )
    .mockRejectedValueOnce(new Error('Read failed'));
  const saving = submit();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  await act(async () => {
    client.setQueryData(checkInKeys.dayCheckIn(date), { ...row, waist: 92 });
    finish(saved);
    await saving;
  });
  await waitFor(() => expect(result.current.day.isRefetchError).toBe(true));
  expect(result.current.day.data?.waist).toBe(92);
});
