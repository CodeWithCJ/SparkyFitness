import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SuggestTrainingWeekResponse } from '@workspace/shared';
import BetterWeek from '@/pages/Exercises/TrainingCalendar/BetterWeek';
import { apiCall, HttpApiError } from '@/api/api';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/api', () => ({
  HttpApiError: class HttpApiError extends Error {
    constructor(
      message: string,
      readonly status: number
    ) {
      super(message);
    }
  },
  apiCall: jest.fn(),
}));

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
const mockApi = apiCall as jest.Mock;
const answers = (map: Record<string, unknown>) =>
  mockApi.mockImplementation(async (url: string) => {
    const answer = map[url.split('/').at(-1)!];
    if (answer instanceof Error) throw answer;
    return answer;
  });
const invalidated: unknown[] = [];
const setup = (hasTips = true) => {
  const client = new QueryClient();
  jest.spyOn(client, 'invalidateQueries').mockImplementation(async (f) => {
    invalidated.push(f?.queryKey?.[0]);
  });
  const ui = (tips: boolean) => (
    <QueryClientProvider client={client}>
      <BetterWeek hasTips={tips} />
    </QueryClientProvider>
  );
  const view = render(ui(hasTips));
  return { ...view, setTips: (tips: boolean) => view.rerender(ui(tips)) };
};
const look = async () => {
  fireEvent.click(screen.getByText('Suggest a better week'));
  await waitFor(() =>
    expect(
      screen.queryByText('Some days work against each other')
    ).not.toBeInTheDocument()
  );
};

describe('BetterWeek', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    invalidated.length = 0;
  });

  it('stays away when nothing clashes', () => {
    setup(false);
    expect(screen.queryByTestId('better-week')).toBeNull();
  });

  it('shows the week before and after, applies it and undoes it', async () => {
    const saved = {
      planId: '7',
      updatedAt: '2026-10-12T09:00:00.000Z',
      regenerationFailed: false,
    };
    answers({ suggest: { suggestion }, apply: saved, undo: saved });
    const { setTips } = setup();
    await look();
    expect(screen.getByText('A better week for Gym')).toBeInTheDocument();
    expect(screen.getByText('Move Friday to Wednesday')).toBeInTheDocument();
    expect(
      screen.getByText('Keeps heavy legs off the day before a long run.')
    ).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /Fri Leg day Rest/ })).toBeVisible();
    expect(screen.getByRole('row', { name: /Wed Rest Leg day/ })).toBeVisible();
    expect(screen.getByText(/5 now, 1 after/)).toBeInTheDocument();
    expect(screen.getByText(/Past weeks on this calendar/)).toBeInTheDocument();
    expect(invalidated).toEqual([]);

    fireEvent.click(screen.getByText('Apply'));
    await screen.findByText('Your lifting days have changed.');
    expect(mockApi).toHaveBeenLastCalledWith(
      '/v2/training-planner/apply',
      expect.objectContaining({
        body: {
          planId: '7',
          updatedAt: suggestion.updatedAt,
          moves: suggestion.move!.changes,
        },
      })
    );
    expect(invalidated).toEqual(
      expect.arrayContaining([
        'workoutPlanTemplates',
        'exerciseEntries',
        'dailyProgress',
      ])
    );

    // The clash is gone from the calendar, and Undo still has to be there.
    setTips(false);
    fireEvent.click(screen.getByText('Undo'));
    await waitFor(() => expect(screen.queryByTestId('better-week')).toBeNull());
    expect(mockApi).toHaveBeenLastCalledWith(
      '/v2/training-planner/undo',
      expect.objectContaining({
        body: expect.objectContaining({ updatedAt: saved.updatedAt }),
      })
    );
  });

  it('changes nothing on Not now', async () => {
    answers({ suggest: { suggestion } });
    setup();
    await look();
    fireEvent.click(screen.getByText('Not now'));
    expect(screen.getByText('Suggest a better week')).toBeInTheDocument();
    expect(mockApi).toHaveBeenCalledTimes(1);
  });

  it('asks to look again when the training changed in between', async () => {
    answers({
      suggest: { suggestion },
      apply: new HttpApiError('changed', 409),
    });
    setup();
    await look();
    fireEvent.click(screen.getByText('Apply'));
    expect(
      await screen.findByText(/Your training has changed since/)
    ).toBeInTheDocument();
    expect(screen.getByText('Apply')).toBeDisabled();
    fireEvent.click(screen.getByText('Suggest a better week'));
    await waitFor(() =>
      expect(screen.queryByText(/Your training has changed/)).toBeNull()
    );
    expect(screen.getByText('Apply')).toBeEnabled();
  });

  it('labels a day less as such', async () => {
    const fewer = {
      ...suggestion.move!,
      changes: [{ from: 5, to: null, reason: 'noRestDay' as const }],
    };
    answers({
      suggest: {
        suggestion: { ...suggestion, scheduleType: 'sequential', fewer },
      },
    });
    setup();
    await look();
    expect(screen.getByText('Or lift one day less a week')).toBeInTheDocument();
    expect(screen.getByText('No lifting on Friday')).toBeInTheDocument();
    expect(screen.getByText(/runs its sessions in order/)).toBeInTheDocument();
  });

  it.each([
    [null, /no active workout plan/],
    [{ state: 'clear' }, /Nothing clashes/],
    [{ state: 'noBetter' }, /^No other lifting days would be better\.$/],
    [{ state: 'noBetter', runDaysMayHelp: true }, /Different run days/],
    [{ state: 'noTrainingDays' }, /training days of Gym first/],
  ])('says why there is nothing to offer: %j', async (overrides, text) => {
    answers({
      suggest: {
        suggestion: overrides && { ...suggestion, move: null, ...overrides },
      },
    });
    setup();
    await look();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText('Apply')).toBeNull();
  });

  it('says so when looking fails', async () => {
    answers({ suggest: new HttpApiError('down', 500) });
    setup();
    fireEvent.click(screen.getByText('Suggest a better week'));
    expect(await screen.findByText(/That did not work/)).toBeInTheDocument();
  });
});
