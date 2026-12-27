import '@testing-library/jest-dom';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiCall, HttpApiError } from '@/api/api';
import { fetchIdentityUser } from '@/api/Auth/auth';
import { toast } from '@/hooks/use-toast';
import {
  useCopyFoodEntriesMutation,
  useCopyAllFoodEntriesMutation,
} from '@/hooks/Diary/useFoodEntries';

const mockOwner = 'd2950e18-8c12-4ed4-aab1-05d43f5687dd';
const mockInvalidate = jest.fn();
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: mockOwner }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'actor' } }),
}));
jest.mock('@/api/Auth/auth', () => ({ fetchIdentityUser: jest.fn() }));
jest.mock('@/api/api', () => ({
  HttpApiError: jest.requireActual('@/api/api').HttpApiError,
  apiCall: jest.fn(),
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('@/hooks/useInvalidateKeys', () => ({
  useFoodEntryInvalidation: () => mockInvalidate,
}));
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const api = jest.mocked(apiCall);
const identity = jest.mocked(fetchIdentityUser);
const profile = {
  activeUserId: mockOwner,
  authenticatedUserId: 'actor',
  fullName: null,
  activeUserEmail: '',
};
const dates = { sourceDate: '2027-01-31', targetDate: '2027-02-01' };
const id = '7c24687e-6ec7-45ed-94d6-05e3f19063cd';
const result = { copied: 1, skippedEmpty: 0, replayed: false };
function Tools() {
  const day = useCopyAllFoodEntriesMutation();
  const meal = useCopyFoodEntriesMutation();
  return (
    <>
      <button disabled={day.isPending} onClick={() => day.mutate(dates)}>
        Day
      </button>
      <button
        disabled={meal.isPending}
        onClick={() =>
          meal.mutate({
            ...dates,
            sourceMealType: id,
            targetMealType: id,
            useCurrentTime: true,
          })
        }
      >
        Meal
      </button>
      {day.dialog}
      {meal.dialog}
    </>
  );
}
function show(client = new QueryClient()) {
  return render(
    <QueryClientProvider client={client}>
      <Tools />
    </QueryClientProvider>
  );
}
const click = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));
beforeEach(() => {
  jest.clearAllMocks();
  identity.mockResolvedValue(profile);
  api
    .mockReset()
    .mockImplementation(async (url) =>
      url.endsWith('/capabilities') ? { atomic: true } : result
    );
});
it('retains the entire day across remounts and lets the user cancel, retry, then add another serving', async () => {
  const client = new QueryClient();
  const view = show(client);
  api
    .mockResolvedValueOnce({ atomic: true })
    .mockRejectedValueOnce(new Error('lost'));
  await click('Day');
  await waitFor(() => expect(mockInvalidate).toHaveBeenCalledTimes(1));
  view.unmount();
  show(client);
  await click('Meal');
  await click('Cancel');
  expect(api).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.getByText('Meal')).toBeEnabled());
  api.mockResolvedValueOnce({ ...result, replayed: true });
  await click('Meal');
  await click('Retry original copy');
  await waitFor(() => expect(mockInvalidate).toHaveBeenCalledTimes(2));
  expect(api.mock.calls[2]).toEqual(api.mock.calls[1]);
  expect(api.mock.calls[2]?.[1]?.body).toMatchObject({
    ...dates,
    kind: 'day',
    expectedOwnerId: mockOwner,
  });
  await waitFor(() => expect(screen.getByText('Meal')).toBeEnabled());
  await click('Meal');
  await waitFor(() => expect(mockInvalidate).toHaveBeenCalledTimes(3));
  expect(api.mock.calls[4]?.[1]?.body).toMatchObject({
    kind: 'meal',
    useCurrentTime: true,
    client_id: expect.not.stringMatching(api.mock.calls[1]![1]!.body.client_id),
  });
});
it('starts only the selection on screen when a new serving is requested', async () => {
  show();
  api
    .mockResolvedValueOnce({ atomic: true })
    .mockRejectedValueOnce(new Error('lost'));
  await click('Day');
  await waitFor(() => expect(mockInvalidate).toHaveBeenCalledTimes(1));
  await click('Meal');
  await click('Start new copy');
  await waitFor(() => expect(mockInvalidate).toHaveBeenCalledTimes(2));
  const [day, meal] = [
    api.mock.calls[1]![1]!.body,
    api.mock.calls[2]![1]!.body,
  ];
  expect(day.kind).toBe('day');
  expect(meal).toMatchObject({
    sourceMealTypeId: id,
    targetDates: [dates.targetDate],
    useCurrentTime: true,
  });
  expect(meal.client_id).not.toEqual(day.client_id);
  expect(api).toHaveBeenCalledTimes(3);
});

it('retries only the identity read when the post-copy check fails once', async () => {
  identity
    .mockResolvedValueOnce(profile)
    .mockRejectedValueOnce(new Error('offline'));
  show();
  await click('Day');
  await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
  expect(identity).toHaveBeenCalledTimes(3);
  expect(api).toHaveBeenCalledTimes(2); // capabilities and one copy
  expect(mockInvalidate).toHaveBeenCalledTimes(1);
});

it('reports a saved replay and asks for a refresh if the diary cannot be verified', async () => {
  identity
    .mockResolvedValueOnce(profile)
    .mockRejectedValue(new Error('offline'));
  api
    .mockResolvedValueOnce({ atomic: true })
    .mockResolvedValueOnce({ ...result, replayed: true });
  show();
  await click('Day');
  await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
  expect(identity).toHaveBeenCalledTimes(3);
  expect(api).toHaveBeenCalledTimes(2);
  expect(mockInvalidate).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({
      title: expect.stringContaining('Meals copied: 1'),
      description: expect.stringContaining(
        'Already saved. No additional entries were added. Refresh your diary before copying again.'
      ),
    })
  );
});

it('does not refresh or notify if the second identity read finds another diary', async () => {
  identity
    .mockResolvedValueOnce(profile)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ...profile, activeUserId: 'other' });
  show();
  await click('Day');
  await waitFor(() => expect(identity).toHaveBeenCalledTimes(3));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Day' })).toBeEnabled()
  );
  expect(mockInvalidate).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(2);
});

it('does not refresh another profile after a switch', async () => {
  identity
    .mockResolvedValueOnce(profile)
    .mockResolvedValue({ ...profile, activeUserId: 'other' });
  show();
  await click('Day');
  await waitFor(() => expect(identity).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByText('Day')).toBeEnabled());
  expect(mockInvalidate).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});
it.each([new Error('offline'), new HttpApiError('Proxy error', 404)])(
  'does not suggest an upgrade or write on a failed probe (%s)',
  async (error) => {
    show();
    api.mockRejectedValueOnce(error);
    await click('Meal');
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Failed to copy entries.' })
      )
    );
    expect(api).toHaveBeenCalledTimes(1);
    expect(mockInvalidate).not.toHaveBeenCalled();
  }
);

it('requires an update on a confirmed old server and can copy after upgrade', async () => {
  show();
  api.mockRejectedValueOnce(
    new HttpApiError(
      '<pre>Cannot GET /api/v2/meal-copies/capabilities</pre>',
      404
    )
  );
  await click('Day');
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Server update required',
        description: expect.stringContaining('v1.14.1'),
      })
    )
  );
  expect(api).toHaveBeenCalledTimes(1);
  expect(api.mock.calls[0]?.[0]).toBe('/v2/meal-copies/capabilities');
  expect(mockInvalidate).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByText('Day')).toBeEnabled());
  await click('Day');
  await waitFor(() => expect(mockInvalidate).toHaveBeenCalledTimes(1));
  expect(api.mock.calls.map(([url]) => url)).toEqual([
    '/v2/meal-copies/capabilities',
    '/v2/meal-copies/capabilities',
    '/v2/meal-copies',
  ]);
});
