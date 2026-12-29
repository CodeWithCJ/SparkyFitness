import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  act,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RoutineItem, RoutinesResponse } from '@workspace/shared';

import RoutinesCard from '../../src/components/RoutinesCard';
import {
  fetchRoutinesForDay,
  setRoutineDone,
} from '../../src/services/api/routinesApi';
import { initializeI18n } from '../../src/localization/i18n';
import { serverConfigsQueryKey } from '../../src/hooks/queryKeys';

let mockFeatureOn = true;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => mockFeatureOn }),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: () => undefined,
}));
jest.mock('../../src/services/api/routinesApi', () => ({
  fetchRoutinesForDay: jest.fn(),
  setRoutineDone: jest.fn(),
}));

const mockFetch = jest.mocked(fetchRoutinesForDay);
const mockSet = jest.mocked(setRoutineDone);

const routine = (over: Partial<RoutineItem> = {}): RoutineItem => ({
  id: 'r1',
  name: 'Brush teeth',
  display_name: 'Brush teeth',
  routine_group: null,
  notes: null,
  schedule_type: 'daily',
  schedule_days_of_week: null,
  schedule_interval_days: null,
  schedule_start_date: null,
  reminder_times: null,
  due: true,
  done: null,
  streak: 0,
  ...over,
});

const response = (routines: RoutineItem[]): RoutinesResponse => ({
  date: '2026-12-20',
  routines,
});

function renderCard(onSetUp?: () => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(serverConfigsQueryKey, {
    activeConfig: { id: 'server-1', url: 'https://example.test' },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <RoutinesCard selectedDate="2026-12-20" onSetUp={onSetUp} />
    </QueryClientProvider>
  );
  return { ...view, client };
}

describe('RoutinesCard', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFeatureOn = true;
  });

  it('ticks optimistically while the request is pending', async () => {
    mockFetch.mockResolvedValue(response([routine()]));
    let resolveTick: (value: {
      id: string;
      date: string;
      done: boolean;
    }) => void = () => undefined;
    mockSet.mockReturnValue(
      new Promise((resolve) => {
        resolveTick = resolve;
      })
    );
    renderCard();
    const checkbox = await screen.findByTestId('routine-checkbox-r1');
    expect(checkbox.props.accessibilityState.checked).toBe(false);

    fireEvent.press(checkbox);

    await waitFor(() =>
      expect(
        screen.getByTestId('routine-checkbox-r1').props.accessibilityState
          .checked
      ).toBe(true)
    );
    expect(screen.getByTestId('routine-streak-r1').props.children).toBeTruthy();
    resolveTick({ id: 'r1', date: '2026-12-20', done: true });
    await waitFor(() => expect(mockSet).toHaveBeenCalledTimes(1));
    expect(mockSet).toHaveBeenCalledWith(
      'r1',
      '2026-12-20',
      true,
      expect.objectContaining({ id: 'server-1' })
    );
  });

  it('groups due routines (ungrouped last) and hides not-due ones behind a toggle', async () => {
    mockFetch.mockResolvedValue(
      response([
        routine({ id: 'skin', routine_group: 'Skin' }),
        routine({ id: 'care', routine_group: 'Care' }),
        routine({ id: 'ungrouped', routine_group: null }),
        routine({ id: 'later', routine_group: 'Care', due: false }),
      ])
    );
    renderCard();
    await screen.findByTestId('routine-row-care');
    const order = screen
      .queryAllByTestId(/^routine-row-/)
      .map((node) => node.props.testID);
    expect(order).toEqual([
      'routine-row-care',
      'routine-row-skin',
      'routine-row-ungrouped',
    ]);
    expect(screen.queryByTestId('routine-row-later')).toBeNull();
    fireEvent.press(screen.getByTestId('routines-not-due-toggle'));
    expect(await screen.findByTestId('routine-row-later')).toBeTruthy();
  });

  it('hides the card while the routines feature is off', async () => {
    mockFeatureOn = false;
    mockFetch.mockResolvedValue(response([routine()]));
    renderCard();
    expect(screen.queryByTestId('routines-card')).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('expands routine notes on demand', async () => {
    mockFetch.mockResolvedValue(
      response([routine({ notes: 'Use the soft brush' })])
    );
    renderCard();
    await screen.findByTestId('routine-row-r1');
    expect(screen.queryByText('Use the soft brush')).toBeNull();
    fireEvent.press(screen.getByText('Show notes'));
    expect(await screen.findByText('Use the soft brush')).toBeTruthy();
  });

  it('explains how to add a routine when there are none', async () => {
    mockFetch.mockResolvedValue(response([]));
    const onSetUp = jest.fn();
    renderCard(onSetUp);

    fireEvent.press(await screen.findByTestId('routines-setup-action'));

    expect(onSetUp).toHaveBeenCalledTimes(1);
  });

  it('draws nothing with no routines and no setup action', async () => {
    mockFetch.mockResolvedValue(response([]));
    const { client } = renderCard();

    // Wait for the empty answer itself, not just for the request to start.
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
      expect(client.isFetching()).toBe(0);
    });
    await act(async () => {});
    expect(screen.queryByTestId('routines-setup-card')).toBeNull();
  });
});
