import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SuggestTrainingWeekResponse } from '@workspace/shared';
import BetterWeek from '../../src/components/trainingCalendar/BetterWeek';
import {
  applyTrainingWeek,
  suggestTrainingWeek,
  undoTrainingWeek,
} from '../../src/services/api/trainingPlannerApi';
import { ApiError } from '../../src/services/api/errors';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/services/api/trainingPlannerApi');

type Suggestion = NonNullable<SuggestTrainingWeekResponse['suggestion']>;
const week = (legsOn: number): Suggestion['current']['week'] =>
  [1, 2, 3, 4, 5, 6, 0].map((dayOfWeek) => ({
    dayOfWeek,
    sessions:
      dayOfWeek === legsOn ? [{ label: 'Leg day', fromPlan: true }] : [],
    run: dayOfWeek === 6 ? 'longRun' : null,
  }));
const suggestion: Suggestion = {
  planId: '7',
  planName: 'Gym',
  scheduleType: 'weekly',
  state: 'better',
  updatedAt: '2026-10-10T08:00:00.000Z',
  current: { week: week(5), warnings: 4, suggestions: 1 },
  move: {
    changes: [{ from: 5, to: 3, reason: 'legsBeforeLongRun' }],
    week: week(3),
    warnings: 0,
    suggestions: 1,
  },
  fewer: null,
  runDaysMayHelp: false,
};
const saved = {
  planId: '7',
  updatedAt: '2026-10-12T09:00:00.000Z',
  regenerationFailed: false,
};
const suggests = (value: Partial<Suggestion> | null) =>
  jest.mocked(suggestTrainingWeek).mockResolvedValue({
    suggestion: value && { ...suggestion, ...value },
  });

let client: QueryClient;
let invalidate: jest.SpyInstance;
const setup = (hasTips = true) => {
  const ui = (tips: boolean) => (
    <QueryClientProvider client={client}>
      <BetterWeek hasTips={tips} />
    </QueryClientProvider>
  );
  render(ui(hasTips));
  return (tips: boolean) => screen.rerender(ui(tips));
};
/** Waits without comparing elements: a failed match prints the whole tree. */
const gone = (query: () => unknown) =>
  waitFor(() => expect(query() === null).toBe(true));
const look = async () => {
  fireEvent.press(screen.getByText('Suggest a better week'));
  await gone(() => screen.queryByText('Some days work against each other'));
};

beforeAll(async () => {
  await initializeI18n('en');
});
beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity } },
  });
  invalidate = jest.spyOn(client, 'invalidateQueries');
});
afterEach(() => client.clear());

test('stays away when nothing clashes', () => {
  setup(false);
  expect(screen.queryByTestId('better-week')).toBeNull();
});

test('shows the week before and after, applies it and undoes it', async () => {
  suggests({});
  jest.mocked(applyTrainingWeek).mockResolvedValue(saved);
  jest.mocked(undoTrainingWeek).mockResolvedValue(saved);
  const setTips = setup();
  await look();
  expect(screen.getByText('A better week for Gym')).toBeTruthy();
  expect(screen.getByText('Move Friday to Wednesday')).toBeTruthy();
  expect(
    screen.getByText('Keeps heavy legs off the day before a long run.')
  ).toBeTruthy();
  expect(
    screen.getByLabelText('Friday, Now: Leg day, After: Rest')
  ).toBeTruthy();
  expect(
    screen.getByLabelText('Saturday, Long run, Now: –, After: –')
  ).toBeTruthy();
  expect(screen.getByText(/5 now, 1 after/)).toBeTruthy();
  expect(screen.getByText(/Past weeks on this calendar/)).toBeTruthy();
  expect(invalidate).not.toHaveBeenCalled();

  fireEvent.press(screen.getByText('Apply'));
  await screen.findByText('Your lifting days have changed.');
  expect(jest.mocked(applyTrainingWeek).mock.calls[0]![0]).toEqual({
    planId: '7',
    updatedAt: suggestion.updatedAt,
    moves: suggestion.move!.changes,
  });
  const keys = invalidate.mock.calls.map(([f]) => f.queryKey[0]);
  expect(keys).toEqual(
    expect.arrayContaining(['trainingCalendar', 'activeWorkoutPlan'])
  );

  // The clash is gone from the calendar, and Undo still has to be there.
  setTips(false);
  fireEvent.press(screen.getByText('Undo'));
  await gone(() => screen.queryByTestId('better-week'));
  expect(jest.mocked(undoTrainingWeek).mock.calls[0]![0]).toMatchObject({
    updatedAt: saved.updatedAt,
    moves: suggestion.move!.changes,
  });
});

test('changes nothing on Not now', async () => {
  suggests({});
  setup();
  await look();
  fireEvent.press(screen.getByText('Not now'));
  expect(screen.getByText('Suggest a better week')).toBeTruthy();
  expect(applyTrainingWeek).not.toHaveBeenCalled();
});

test('asks to look again when the training changed in between', async () => {
  suggests({});
  jest
    .mocked(applyTrainingWeek)
    .mockRejectedValue(new ApiError('changed', 409));
  setup();
  await look();
  fireEvent.press(screen.getByText('Apply'));
  await screen.findByText(/Your training has changed since/);
  fireEvent.press(screen.getByText('Suggest a better week'));
  await gone(() => screen.queryByText(/Your training has changed/));
  expect(suggestTrainingWeek).toHaveBeenCalledTimes(2);
});

test('labels a day less as such', async () => {
  suggests({
    scheduleType: 'sequential',
    fewer: {
      ...suggestion.move!,
      changes: [{ from: 5, to: null, reason: 'noRestDay' }],
    },
  });
  setup();
  await look();
  expect(screen.getByText('Or lift one day less a week')).toBeTruthy();
  expect(screen.getByText('No lifting on Friday')).toBeTruthy();
  expect(screen.getByText(/runs its sessions in order/)).toBeTruthy();
});

test.each([
  [null, /no active workout plan/],
  [{ state: 'clear' as const }, /Nothing clashes/],
  [{ state: 'noBetter' as const }, /^No other lifting days would be better\.$/],
  [{ state: 'noBetter' as const, runDaysMayHelp: true }, /Different run days/],
  [{ state: 'noTrainingDays' as const }, /training days of Gym first/],
])('says why there is nothing to offer: %j', async (overrides, text) => {
  suggests(overrides && { ...overrides, move: null });
  setup();
  await look();
  expect(screen.getByText(text)).toBeTruthy();
  expect(screen.queryByText('Apply')).toBeNull();
});

test('says so when looking fails', async () => {
  jest.mocked(suggestTrainingWeek).mockRejectedValue(new ApiError('down', 500));
  setup();
  fireEvent.press(screen.getByText('Suggest a better week'));
  expect(await screen.findByText(/That did not work/)).toBeTruthy();
});
