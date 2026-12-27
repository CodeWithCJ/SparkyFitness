import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { todayInZone } from '@workspace/shared';
import { apiCall } from '@/api/api';
import AppleHealthNightCard from '@/pages/Reports/AppleHealthNightCard';

jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ formatDate: String, timezone: 'UTC' }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, value: string) => value,
    i18n: { language: 'en' },
  }),
}));

const night = { sleepMinutes: 420, hrv: 64, rhr: 49, wrist: null };
const garmin = {
  date: '2000-01-02',
  source: 'garmin',
  score: 55,
  status: 'ok',
  core: 55,
  sleepLoss: 0,
  vitalLoss: 0,
  feelingDelta: 0,
  referenceNights: 38,
  missing: [],
};
const apple = { ...garmin, date: '2000-01-01', appleHealthNight: night };

function renderCard(start: string, end: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={client}>
      <AppleHealthNightCard start={start} end={end} userId="subject" />
    </QueryClientProvider>
  );
  return { ...result, client };
}

function stubRows(rows: Array<typeof apple | typeof garmin>) {
  jest.mocked(apiCall).mockImplementation(async (endpoint) => {
    const params = new URLSearchParams(endpoint.split('?')[1]);
    return {
      end: params.get('end'),
      days: Number(params.get('days')),
      rows,
    };
  });
}

beforeEach(() => {
  jest.resetAllMocks();
});

it('shows only Apple Health measurements even when Garmin supplies the score and a newer night is Garmin-only', async () => {
  stubRows([apple, garmin]);
  renderCard('2000-01-01', '2000-01-02');
  expect(await screen.findByText('Apple Health · Overnight')).toBeTruthy();
  expect(screen.getByText('2000-01-01')).toBeTruthy();
  expect(screen.getByText('64 ms')).toBeTruthy();
  expect(screen.getByText('—')).toBeTruthy();
  expect(screen.queryByText('2000-01-02')).toBeNull();
});

it('does not render a card for Garmin only', async () => {
  stubRows([garmin]);
  const { client, container } = renderCard('2000-01-01', '2000-01-02');
  await waitFor(() =>
    expect(client.getQueryCache().getAll()[0]?.state.status).toBe('success')
  );
  expect(container.textContent).toBe('');
});

it('includes past nights in a report that ends in the future', async () => {
  const today = todayInZone('UTC');
  stubRows([{ ...apple, date: today }]);
  renderCard(today, '2999-01-02');
  expect(await screen.findByText('64 ms')).toBeTruthy();
  expect(apiCall).toHaveBeenCalledWith(
    `/reports/recovery-v4?end=${today}&days=7&userId=subject`,
    expect.anything()
  );
});

it('skips requests for a wholly future period', () => {
  renderCard('2999-01-01', '2999-01-02');
  expect(apiCall).not.toHaveBeenCalled();
  expect(screen.queryByText('Apple Health · Overnight')).toBeNull();
});

it('does not show an Apple Health night outside the selected period', async () => {
  stubRows([apple, garmin]);
  const { client } = renderCard('2000-01-02', '2000-01-02');
  await waitFor(() =>
    expect(client.getQueryCache().getAll()[0]?.state.status).toBe('success')
  );
  expect(screen.queryByText('Apple Health · Overnight')).toBeNull();
});

it('looks beyond seven days and continues in older windows until a match', async () => {
  jest.mocked(apiCall).mockImplementation(async (endpoint) => {
    const params = new URLSearchParams(endpoint.split('?')[1]);
    const end = params.get('end');
    return {
      end,
      days: Number(params.get('days')),
      rows: end === '2000-01-14' ? [apple, garmin] : [],
    };
  });
  renderCard('1999-01-01', '2000-04-13');
  expect(await screen.findByText('2000-01-01')).toBeTruthy();
  expect(jest.mocked(apiCall).mock.calls.map(([endpoint]) => endpoint)).toEqual(
    [
      '/reports/recovery-v4?end=2000-04-13&days=90&userId=subject',
      '/reports/recovery-v4?end=2000-01-14&days=90&userId=subject',
    ]
  );
});

it('uses a 30-day window for a two-week report', async () => {
  stubRows([apple, garmin]);
  renderCard('2000-01-01', '2000-01-14');
  expect(await screen.findByText('2000-01-01')).toBeTruthy();
  expect(apiCall).toHaveBeenCalledWith(
    '/reports/recovery-v4?end=2000-01-14&days=30&userId=subject',
    expect.anything()
  );
});
