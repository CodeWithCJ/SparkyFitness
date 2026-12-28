import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { LinkSyncedWorkoutForEntry } from '../../src/components/LinkSyncedWorkoutCard';
import { fetchExerciseEntry } from '../../src/services/api/exerciseStatsApi';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/services/api/exerciseStatsApi');

const mockPresent = jest.fn();
let mockSheetProps: {
  entryId: string;
  entryDate: string;
  onLinkChange: (
    resolution: string | null,
    applied: Record<string, number | null>,
    role: 'primary' | null
  ) => void;
};
jest.mock('../../src/components/LinkSyncedWorkoutSheet', () => {
  const ReactModule = require('react');
  return {
    __esModule: true,
    default: ReactModule.forwardRef(
      (props: typeof mockSheetProps, ref: React.Ref<unknown>) => {
        mockSheetProps = props;
        ReactModule.useImperativeHandle(ref, () => ({ present: mockPresent }));
        return null;
      }
    ),
  };
});

const mockedFetch = jest.mocked(fetchExerciseEntry);

const strava = {
  id: 'entry-1',
  entry_date: '2026-12-21',
  source: 'Strava',
  exercise_name: 'Lake Bled Speed Burst Intervals',
  exercise_preset_entry_id: null,
  calorie_link_resolution: null,
  calorie_link_role: null,
  calories_applied: null,
};

const renderFor = (overrides: object = {}) => {
  mockedFetch.mockResolvedValue({ ...strava, ...overrides } as never);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <LinkSyncedWorkoutForEntry exerciseEntryId="entry-1" />
    </QueryClientProvider>
  );
  return client;
};

const entryLoaded = (client: QueryClient) =>
  waitFor(() =>
    expect(
      client.getQueryData(['cardioSessionDetail', 'entry', 'entry-1'])
    ).toBeTruthy()
  );

beforeAll(async () => {
  await initializeI18n('en');
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('LinkSyncedWorkoutForEntry', () => {
  it('lets a workout synced from Strava be linked', async () => {
    renderFor();
    fireEvent.press(
      await screen.findByText('Link to the same workout from another source')
    );
    expect(mockPresent).toHaveBeenCalled();
    expect(mockSheetProps.entryId).toBe('entry-1');
    expect(mockSheetProps.entryDate).toBe('2026-12-21');
  });

  it('offers a workout logged in the app the synced ones', async () => {
    renderFor({ source: 'manual' });
    expect(await screen.findByText('Link a synced workout')).toBeTruthy();
  });

  it('shows the new state after linking and unlinking', async () => {
    const client = renderFor();
    await screen.findByTestId('link-synced-workout');

    act(() =>
      mockSheetProps.onLinkChange('synced', { 'entry-1': 0 }, 'primary')
    );
    expect(await screen.findByText('Linked to a synced workout')).toBeTruthy();
    expect(
      client.getQueryData(['cardioSessionDetail', 'entry', 'entry-1'])
    ).toMatchObject({
      calorie_link_resolution: 'synced',
      calorie_link_role: 'primary',
      calories_applied: 0,
    });

    act(() => mockSheetProps.onLinkChange(null, {}, null));
    expect(
      await screen.findByText('Link to the same workout from another source')
    ).toBeTruthy();
  });

  it('leaves a link to a logged workout to that workout', async () => {
    renderFor();
    await screen.findByTestId('link-synced-workout');

    act(() => mockSheetProps.onLinkChange('synced', { 'entry-1': 0 }, null));
    await waitFor(() =>
      expect(screen.queryByTestId('link-synced-workout')).toBeNull()
    );
  });

  it.each([
    ['the other side of a link between synced workouts', 'secondary', true],
    ['the synced side of a link from a logged workout', null, false],
  ])('on %s', async (_name, role, shown) => {
    const client = renderFor({
      calorie_link_resolution: 'sparkyfitness',
      calorie_link_role: role,
    });
    await entryLoaded(client);
    expect(!!screen.queryByTestId('link-synced-workout')).toBe(shown);
  });

  it.each([
    ['part of a synced session', { exercise_preset_entry_id: 'preset-1' }],
    ['a daily calorie total', { exercise_name: 'Active Calories' }],
  ])('shows nothing for %s', async (_name, overrides) => {
    const client = renderFor(overrides);
    await entryLoaded(client);
    expect(screen.queryByTestId('link-synced-workout')).toBeNull();
  });
});
