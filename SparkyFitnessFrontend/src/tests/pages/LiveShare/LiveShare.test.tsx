import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { LiveShareView } from '@workspace/shared';
import { viewLiveShare } from '@/api/LiveShare/liveShareApi';
import LiveShare from '@/pages/LiveShare/LiveShare';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/LiveShare/liveShareApi', () => ({ viewLiveShare: jest.fn() }));

const live: Extract<LiveShareView, { status: 'live' }> = {
  status: 'live',
  activity: 'run',
  paused: false,
  position: { lat: 52.37, lon: 4.89 },
  seconds_since_update: 20,
  elapsed_seconds: 3725,
  distance_meters: 10_000,
  trail: [],
};

const flush = (ms = 0) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

async function open(answer: LiveShareView | null) {
  jest.mocked(viewLiveShare).mockResolvedValue(answer);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/live#a-token']}>
        <LiveShare />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await flush(10);
}

describe('the public live location page', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it('shows the position, its age, the distance and the time', async () => {
    await open(live);
    expect(viewLiveShare).toHaveBeenCalledWith('a-token');
    expect(screen.getByTestId('circle-marker')).toBeInTheDocument();
    expect(screen.queryByTestId('polyline')).not.toBeInTheDocument();
    expect(screen.getByText('Updated 20 seconds ago')).toBeInTheDocument();
    expect(screen.getByText('10.0 km (6.2 mi)')).toBeInTheDocument();
    expect(screen.getByText('1:02:05')).toBeInTheDocument();
    expect(
      screen.getByText(/This is not an emergency service/)
    ).toBeInTheDocument();
  });

  it('warns when the phone has gone quiet', async () => {
    await open({ ...live, seconds_since_update: 365 });
    expect(
      screen.getByText('No update for 6 min. The phone may have no signal.')
    ).toBeInTheDocument();
  });

  it('lets the age grow while the server cannot be reached', async () => {
    await open(live);
    jest.mocked(viewLiveShare).mockRejectedValue(new Error('offline'));
    await flush(180_000);
    expect(
      screen.getByText('No update for 3 min. The phone may have no signal.')
    ).toBeInTheDocument();
    expect(screen.getByTestId('circle-marker')).toBeInTheDocument();
  });

  it('waits when no position has come in yet', async () => {
    await open({ ...live, position: null, seconds_since_update: null });
    expect(
      screen.getByText('Waiting for the first position.')
    ).toBeInTheDocument();
  });

  it('says a pause and still shows the age', async () => {
    await open({ ...live, paused: true, seconds_since_update: 600 });
    expect(screen.getByText('Paused')).toBeInTheDocument();
    expect(screen.getByText(/No update for 10 min/)).toBeInTheDocument();
  });

  it.each([
    ['finished', { status: 'finished' } as const, 'Finished'],
    ['not working', null, /This link does not work/],
  ])('stops asking once a link is %s', async (_name, answer, text) => {
    await open(answer);
    expect(screen.getByText(text)).toBeInTheDocument();
    await flush(60_000);
    expect(viewLiveShare).toHaveBeenCalledTimes(1);
  });

  it('asks search engines to stay away while it is open', async () => {
    await open(live);
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute(
      'content',
      'noindex, nofollow'
    );
  });
});
