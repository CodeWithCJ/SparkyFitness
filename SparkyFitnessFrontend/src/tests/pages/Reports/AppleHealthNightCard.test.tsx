import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { todayInZone } from '@workspace/shared';
import { apiCall } from '@/api/api';
import AppleHealthNightCard from '@/pages/Reports/AppleHealthNightCard';

jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDate: String,
    temperatureUnit: 'fahrenheit',
    timezone: 'UTC',
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, value: string) => value,
    i18n: { language: 'en' },
  }),
}));

const measurements = { sleepMinutes: 420, hrv: 64, rhr: 49, wrist: null };
const appleNight = { date: '2000-01-01', measurements };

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

beforeEach(() => {
  jest.resetAllMocks();
});

it('shows the latest Apple Health measurements even when an optional vital is unavailable', async () => {
  jest.mocked(apiCall).mockResolvedValue(appleNight);
  renderCard('2000-01-01', '2000-01-02');
  expect(await screen.findByText('Apple Health · Overnight')).toBeTruthy();
  expect(screen.getByText('2000-01-01')).toBeTruthy();
  expect(screen.getByText('64 ms')).toBeTruthy();
  expect(screen.getByText('—')).toBeTruthy();
});

it('does not render a card when the report has no Apple Health night', async () => {
  jest.mocked(apiCall).mockResolvedValue(null);
  const { client, container } = renderCard('2000-01-01', '2000-01-02');
  await waitFor(() =>
    expect(client.getQueryCache().getAll()[0]?.state.status).toBe('success')
  );
  expect(container.textContent).toBe('');
});

it('includes past nights in a report that ends in the future', async () => {
  const today = todayInZone('UTC');
  jest.mocked(apiCall).mockResolvedValue({ ...appleNight, date: today });
  renderCard(today, '2999-01-02');
  expect(await screen.findByText('64 ms')).toBeTruthy();
  expect(apiCall).toHaveBeenCalledWith(
    `/reports/apple-health-night?start=${today}&end=${today}&userId=subject`,
    expect.anything()
  );
});

it('skips requests for a wholly future period', () => {
  renderCard('2999-01-01', '2999-01-02');
  expect(apiCall).not.toHaveBeenCalled();
  expect(screen.queryByText('Apple Health · Overnight')).toBeNull();
});

it('shows wrist temperature in the preferred unit', async () => {
  jest.mocked(apiCall).mockResolvedValue({
    ...appleNight,
    measurements: { ...measurements, wrist: 36.5 },
  });
  renderCard('2000-01-01', '2000-01-02');
  expect(await screen.findByText('97.7 °F')).toBeTruthy();
});
