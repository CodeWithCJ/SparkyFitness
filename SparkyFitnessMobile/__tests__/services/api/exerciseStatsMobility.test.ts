import { apiFetch } from '../../../src/services/api/apiClient';
import {
  fetchCardioSessionsPage,
  fetchMobilitySessionsPage,
} from '../../../src/services/api/exerciseStatsApi';

jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
}));

const request = {
  startDate: '2026-09-01',
  endDate: '2026-09-30',
  page: 2,
  pageSize: 50,
};

it('requests the server-paginated mobility group with an exact-category fallback', async () => {
  const signal = new AbortController().signal;
  await fetchMobilitySessionsPage({ ...request, signal });
  const call = jest.mocked(apiFetch).mock.lastCall?.[0];
  const params = new URLSearchParams(call?.endpoint.split('?')[1]);
  expect(Object.fromEntries(params)).toMatchObject({
    startDate: request.startDate,
    endDate: request.endDate,
    activityGroup: 'mobility',
    category: 'mobility',
    page: '2',
    pageSize: '50',
    sortBy: 'entry_date',
    sortOrder: 'desc',
  });
  expect(call?.signal).toBe(signal);
});

it('keeps the existing server-side Cardio filter', async () => {
  await fetchCardioSessionsPage(request);
  const call = jest.mocked(apiFetch).mock.lastCall?.[0];
  const params = new URLSearchParams(call?.endpoint.split('?')[1]);
  expect(params.has('category')).toBe(false);
  expect(params.has('activityGroup')).toBe(false);
});
