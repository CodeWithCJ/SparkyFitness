import React from 'react';
import { render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import Vo2EstimateForEntry from '../../src/components/Vo2EstimateForEntry';
import { fetchExerciseEntry } from '../../src/services/api/exerciseStatsApi';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/services/api/exerciseStatsApi');
jest.mock('../../src/services/api/exerciseApi');
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const mockedFetch = jest.mocked(fetchExerciseEntry);

const renderFor = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <Vo2EstimateForEntry exerciseEntryId="entry-1" />
    </QueryClientProvider>
  );
};

const toggle = () => screen.getByLabelText('Use in VO2 max estimate');

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Vo2EstimateForEntry', () => {
  it('shows the switch on for a run that counts', async () => {
    mockedFetch.mockResolvedValue({
      activity_sport: 'running',
      exclude_from_vo2_estimate: false,
    } as never);
    renderFor();
    await waitFor(() => expect(toggle().props.value).toBe(true));
  });

  it('shows the switch off for a run that was left out', async () => {
    mockedFetch.mockResolvedValue({
      activity_sport: 'running',
      exclude_from_vo2_estimate: true,
    } as never);
    renderFor();
    await waitFor(() => expect(toggle().props.value).toBe(false));
  });

  it('treats an entry from an older server (no fields) as counting', async () => {
    // No activity_sport either: the name decides, as before.
    mockedFetch.mockResolvedValue({
      exercise_snapshot: { name: 'Running', category: 'Cardio' },
    } as never);
    renderFor();
    await waitFor(() => expect(toggle().props.value).toBe(true));
  });

  it("follows the server's sport when the name does not say run", async () => {
    mockedFetch.mockResolvedValue({
      activity_sport: 'running',
      exercise_snapshot: { name: 'Morning activity', category: 'Cardio' },
    } as never);
    renderFor();
    await waitFor(() => expect(toggle().props.value).toBe(true));
  });

  it('shows nothing for a ride', async () => {
    mockedFetch.mockResolvedValue({
      activity_sport: 'cycling',
      exercise_snapshot: { name: 'Road Cycling', category: 'Cardio' },
    } as never);
    renderFor();
    await waitFor(() => expect(mockedFetch).toHaveBeenCalled());
    expect(screen.queryByTestId('vo2-estimate-card')).toBeNull();
  });

  it('shows nothing until the entry has loaded', () => {
    mockedFetch.mockReturnValue(new Promise(() => {}));
    renderFor();
    expect(screen.queryByTestId('vo2-estimate-card')).toBeNull();
  });
});
