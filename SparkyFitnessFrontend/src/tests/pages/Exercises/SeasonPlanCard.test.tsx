import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  SeasonBlockResponse,
  SeasonPlanResponse,
} from '@workspace/shared';
import SeasonPlanCard from '@/pages/Exercises/TrainingPrograms/SeasonPlanCard';
import { apiCall } from '@/api/api';
import { makeRunProgram } from '@/tests/mocks/runProgramFixture';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));

const block = (
  id: string,
  over: Partial<SeasonBlockResponse>
): SeasonBlockResponse => ({
  id,
  kind: 'program',
  program_id: 'zone2Base',
  start_date: '2026-01-05',
  end_date: '2026-03-15',
  run_days: [0, 2, 4],
  lifting_days: [],
  status: 'waiting',
  started_program_id: null,
  ...over,
});
const none: SeasonPlanResponse = {
  season: null,
  defaults: { race_date: '2026-05-10', race_distance: '10k', level: 'some' },
  lifting_plan: { id: '7', name: 'Gym', training_days: [1, 3] },
};
const planned: SeasonPlanResponse = {
  ...none,
  season: {
    race_date: '2026-05-10',
    race_distance: '10k',
    level: 'some',
    blocks: [
      block('a', { lifting_days: [1, 3] }),
      block('b', {
        kind: 'race',
        program_id: null,
        start_date: '2026-03-16',
        end_date: '2026-05-10',
      }),
    ],
  },
};
const mockApi = apiCall as jest.Mock;
/** The body of the last request that changed something. */
const sent = () => {
  const [url, options] = mockApi.mock.calls.filter((c) => c[1]).at(-1) ?? [];
  return [options?.method, url, options?.body];
};

const setup = async (
  plan: SeasonPlanResponse,
  {
    today = '2026-01-05',
    program = null,
    answer = plan,
  }: {
    today?: string;
    program?: ReturnType<typeof makeRunProgram> | null;
    answer?: object;
  } = {}
) => {
  let stored: object = plan;
  mockApi.mockImplementation(async (_url: string, options?: object) => {
    if (options) stored = answer;
    return stored;
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SeasonPlanCard program={program} today={today} />
    </QueryClientProvider>
  );
  await screen.findByTestId('season-plan');
};
const day = (name: string, group: string) =>
  [
    ...screen.getByRole('group', { name: group }).querySelectorAll('button'),
  ].find((b) => b.textContent === name)!;

const pick = (field: string, option: string) => {
  fireEvent.keyDown(screen.getAllByRole('combobox', { name: field })[0]!, {
    key: 'Enter',
  });
  fireEvent.click(screen.getByRole('option', { name: option }));
};

describe('SeasonPlanCard', () => {
  beforeEach(() => jest.clearAllMocks());

  it('plans a season from the race in the goals, with a preview', async () => {
    await setup(none, { answer: planned });
    fireEvent.click(screen.getByText('Plan a season'));
    expect(screen.getByLabelText('Race day')).toHaveValue('2026-05-10');
    const preview = screen.getByTestId('season-preview');
    expect(preview).toHaveTextContent('Zone 2 base');
    expect(preview).toHaveTextContent('10K race plan');
    fireEvent.click(day('Fri', 'Lifting days'));
    fireEvent.click(screen.getByText('Save season plan'));
    await screen.findByText('Skip this block');
    expect(sent()).toEqual([
      'POST',
      '/v2/season-plan',
      {
        race_date: '2026-05-10',
        race_distance: '10k',
        level: 'some',
        run_days: [0, 2, 4],
        lifting_days: [1, 3, 5],
      },
    ]);
  });

  it('says when there is too little time and does not save', async () => {
    await setup(none);
    fireEvent.click(screen.getByText('Plan a season'));
    fireEvent.change(screen.getByLabelText('Race day'), {
      target: { value: '2026-02-01' },
    });
    expect(screen.getByTestId('season-preview')).toHaveTextContent(
      'at least 8 weeks'
    );
    expect(screen.getByText('Save season plan')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Race day'), {
      target: { value: '' },
    });
    expect(screen.getByTestId('season-preview')).toHaveTextContent(
      'Pick your race day.'
    );
    expect(screen.getByText('Save season plan')).toBeDisabled();
  });

  it('offers no lifting days without one rotating plan', async () => {
    await setup({ ...none, lifting_plan: null });
    fireEvent.click(screen.getByText('Plan a season'));
    expect(screen.queryByText('Lifting days')).not.toBeInTheDocument();
  });

  it('starts the next block only after asking', async () => {
    await setup(planned, {
      program: makeRunProgram(),
      answer: { ...planned, lifting: 'failed' },
    });
    expect(
      screen.getByText('It is time for the next block: Zone 2 base.')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Start Zone 2 base'));
    expect(
      screen.getByText(/takes the place of the program you are following/)
    ).toBeInTheDocument();
    expect(sent()[0]).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'your lifting days could not be changed'
    );
    expect(sent()).toEqual([
      'POST',
      '/v2/season-plan/blocks/a/start',
      {
        titles: expect.objectContaining({
          plan: '10K race plan',
          race: 'Race day: 10K',
        }),
      },
    ]);
  });

  it('fills the free weeks and moves a block before saving', async () => {
    await setup(
      {
        ...none,
        defaults: {
          race_date: '2026-12-05',
          race_distance: 'half',
          level: 'some',
        },
        lifting_plan: null,
      },
      { answer: planned }
    );
    fireEvent.click(screen.getByText('Plan a season'));
    expect(screen.getByTestId('season-gap-0')).toHaveTextContent(
      'Nothing planned from'
    );
    pick('Add a program', 'Zone 2 base · 3 days a week · 10 weeks');
    fireEvent.click(
      screen.getAllByRole('button', { name: /^Change Zone 2 base/ })[0]!
    );
    pick('Program', 'Zone 2 base · 4 days a week · 10 weeks');
    const firstDay = () => screen.getByLabelText('First day');
    expect(firstDay()).toHaveAttribute('min', '2026-01-05');
    // Too soon: kept in the field, but no block moves.
    fireEvent.change(firstDay(), { target: { value: '2026-01-04' } });
    fireEvent.change(firstDay(), { target: { value: '2026-01-07' } });
    fireEvent.click(screen.getByText('Save season plan'));
    await screen.findByText('Skip this block');
    const { blocks } = sent()[2];
    expect(blocks[0]).toEqual({
      program_id: 'zone2Base4',
      start_date: '2026-01-07',
      run_days: [0, 2, 4, 6],
    });
    expect(blocks.at(-1).program_id).toBeNull();
  });

  it('changes the blocks of a saved season', async () => {
    await setup(planned);
    fireEvent.click(screen.getByText('Change blocks'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Change 10K race plan' })
    );
    const run = 'Run days of 10K race plan';
    fireEvent.click(day('Tue', run));
    fireEvent.click(day('Thu', run));
    expect(screen.getByRole('alert')).toHaveTextContent('That does not fit');
    fireEvent.click(day('Wed', run));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(day('Fri', 'Lifting days of 10K race plan'));
    fireEvent.click(screen.getByText('Save'));
    await screen.findByText('Skip this block');
    expect(sent()).toEqual([
      'PUT',
      '/v2/season-plan/blocks',
      {
        waiting: ['a', 'b'],
        blocks: [
          {
            program_id: 'zone2Base',
            start_date: '2026-01-05',
            run_days: [0, 2, 4],
            lifting_days: [1, 3],
          },
          {
            program_id: null,
            start_date: '2026-03-16',
            run_days: [0, 3, 4],
            lifting_days: [5],
          },
        ],
      },
    ]);
  });

  it('skips a block and removes the plan', async () => {
    await setup(planned);
    fireEvent.click(screen.getByText('Skip this block'));
    await waitFor(() =>
      expect(sent()[1]).toBe('/v2/season-plan/blocks/a/skip')
    );
    await waitFor(() => expect(screen.getByText('Remove')).toBeEnabled());
    fireEvent.click(screen.getByText('Remove'));
    const buttons = screen.getAllByRole('button', { name: 'Remove' });
    fireEvent.click(buttons.at(-1)!);
    await waitFor(() => expect(sent()[0]).toBe('DELETE'));
  });

  it('ends after race day', async () => {
    await setup(planned, { today: '2026-05-11' });
    expect(screen.getByText(/Race day has passed/)).toBeInTheDocument();
    expect(screen.queryByText(/^Start /)).not.toBeInTheDocument();
    expect(screen.queryByText('Change blocks')).not.toBeInTheDocument();
  });
});
