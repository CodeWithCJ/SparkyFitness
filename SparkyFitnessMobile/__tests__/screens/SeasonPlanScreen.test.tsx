import React from 'react';
import { Alert } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type {
  SeasonBlockResponse,
  SeasonPlanResponse,
} from '@workspace/shared';
import SeasonPlanEntryCard from '../../src/components/recording/SeasonPlanEntryCard';
import { useSeasonPlan } from '../../src/hooks/useSeasonPlan';
import SeasonPlanScreen from '../../src/screens/SeasonPlanScreen';
import { useRunProgram } from '../../src/services/runProgramService';

jest.mock('../../src/hooks/useSeasonPlan', () => ({
  useSeasonPlan: jest.fn(),
}));
let mockToday = '2026-01-05';
jest.mock('../../src/hooks/useAccountToday', () => ({
  useAccountToday: () => mockToday,
}));
jest.mock('../../src/services/runProgramService', () => ({
  useRunProgram: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));
// The race day's calendar has no limits; a block's first day has.
interface MockCalendar {
  minDate?: string;
  maxDate?: string;
  onSelectDate: (day: string) => void;
}
let mockRaceDay: MockCalendar;
let mockFirstDay: MockCalendar;
jest.mock('../../src/components/CalendarSheet', () => ({
  __esModule: true,
  default: (props: MockCalendar) => {
    if (props.minDate) mockFirstDay = props;
    else mockRaceDay = props;
    return null;
  },
}));
interface MockPicker {
  title: string;
  options: { label: string; value: string }[];
  onSelect: (id: string) => void;
}
let mockPickers: Record<string, MockPicker> = {};
jest.mock('../../src/components/BottomSheetPicker', () => ({
  __esModule: true,
  default: (props: MockPicker) => {
    mockPickers[props.title] = props;
    return null;
  },
}));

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

const mutations = {
  create: jest.fn(),
  remove: jest.fn(),
  change: jest.fn(),
  start: jest.fn(),
  skip: jest.fn(),
};
const refetch = jest.fn();
const withPlan = (plan: SeasonPlanResponse | null, isError = false) =>
  jest.mocked(useSeasonPlan).mockReturnValue({
    plan,
    isError,
    refetch,
    ...Object.fromEntries(
      Object.entries(mutations).map(([name, mutate]) => [
        name,
        { mutate, isPending: false, data: undefined },
      ])
    ),
  } as never);
const setup = (plan: SeasonPlanResponse | null, isError = false) => {
  withPlan(plan, isError);
  render(<SeasonPlanScreen {...({} as never)} />);
};
const text = (testID: string) =>
  within(screen.getByTestId(testID))
    .getAllByText(/./)
    .map((node) => node.props.children)
    .flat()
    .join(' ');

beforeEach(() => {
  jest.clearAllMocks();
  mockToday = '2026-01-05';
  mockPickers = {};
  jest
    .mocked(useRunProgram)
    .mockReturnValue({
      program: null,
      loaded: true,
      isError: false,
      refetch: jest.fn(),
    } as never);
});

describe('SeasonPlanScreen', () => {
  it('plans a season from the race in the goals, with a preview', () => {
    setup(none);
    expect(text('season-preview')).toContain('Zone 2 base');
    expect(text('season-preview')).toContain('10K race plan');
    fireEvent.press(screen.getByTestId('season-lifting-day-5'));
    fireEvent.press(screen.getByTestId('season-save'));
    expect(mutations.create).toHaveBeenCalledWith(
      {
        race_date: '2026-05-10',
        race_distance: '10k',
        level: 'some',
        run_days: [0, 2, 4],
        lifting_days: [1, 3, 5],
      },
      expect.anything()
    );
  });

  it('says when there is too little time and does not save', () => {
    setup({ ...none, lifting_plan: null });
    expect(screen.queryByTestId('season-lifting-day-1') === null).toBe(true);
    React.act(() => mockRaceDay.onSelectDate('2026-02-01'));
    expect(text('season-preview')).toContain('at least 8 weeks');
    fireEvent.press(screen.getByTestId('season-save'));
    expect(mutations.create).not.toHaveBeenCalled();
  });

  it('starts the next block only after asking', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    setup(planned);
    fireEvent.press(screen.getByTestId('season-start'));
    expect(alert.mock.calls[0][0]).toBe('Start Zone 2 base?');
    expect(mutations.start).not.toHaveBeenCalled();
    alert.mock.calls[0][2]?.[1].onPress?.();
    expect(mutations.start).toHaveBeenCalledWith(
      {
        id: 'a',
        titles: expect.objectContaining({
          plan: '10K race plan',
          race: 'Race day: 10K',
        }),
      },
      expect.anything()
    );
    alert.mockRestore();
  });

  it('fills the free weeks, changes a program and moves a block', () => {
    setup({
      ...none,
      defaults: {
        race_date: '2026-12-05',
        race_distance: 'half',
        level: 'some',
      },
      lifting_plan: null,
    });
    expect(text('season-gap-0')).toContain('Nothing planned from');
    React.act(() => mockPickers['Add a program'].onSelect('zone2Base'));
    fireEvent.press(screen.getByTestId('season-change-0'));
    const program = mockPickers['Program'];
    expect(program.options.map((o) => o.label)).toContain(
      'Zone 2 base · 4 days a week · 10 weeks'
    );
    React.act(() => program.onSelect('zone2Base4'));
    expect(mockFirstDay.minDate).toBe('2026-01-05');
    React.act(() => mockFirstDay.onSelectDate('2026-01-07'));
    fireEvent.press(screen.getByTestId('season-save'));
    const { blocks } = mutations.create.mock.calls[0][0];
    expect(blocks[0]).toEqual({
      program_id: 'zone2Base4',
      start_date: '2026-01-07',
      run_days: [0, 2, 4, 6],
    });
    expect(blocks.at(-1).program_id).toBeNull();

    // Another answer above goes back to the suggestion.
    fireEvent.press(screen.getByTestId('season-level-regular'));
    fireEvent.press(screen.getByTestId('season-save'));
    expect(mutations.create.mock.calls[1][0].blocks).toBeUndefined();
  });

  it('changes the blocks of a saved season', () => {
    setup(planned);
    fireEvent.press(screen.getByTestId('season-edit'));
    fireEvent.press(screen.getByTestId('season-change-1'));
    // Race day is a Sunday, which the race block keeps; one run day is too few.
    for (const day of [2, 4]) {
      fireEvent.press(screen.getByTestId(`edit-run-day-${day}`));
    }
    expect(screen.getByTestId('season-refused')).toBeTruthy();
    fireEvent.press(screen.getByTestId('edit-run-day-3'));
    expect(screen.queryByTestId('season-refused') === null).toBe(true);
    fireEvent.press(screen.getByTestId('edit-lifting-day-5'));
    fireEvent.press(screen.getByTestId('season-blocks-save'));
    expect(mutations.change).toHaveBeenCalledWith(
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
      expect.anything()
    );
  });

  it('skips a block and plans again', () => {
    setup(planned);
    fireEvent.press(screen.getByTestId('season-skip'));
    expect(mutations.skip).toHaveBeenCalledWith('a', expect.anything());
    fireEvent.press(screen.getByTestId('season-plan-again'));
    expect(screen.getByTestId('season-form')).toBeTruthy();
    fireEvent.press(screen.getByTestId('season-cancel'));
    expect(screen.getByTestId('season-view')).toBeTruthy();
  });

  it('ends after race day', () => {
    mockToday = '2026-05-11';
    setup(planned);
    expect(screen.getByText(/Race day has passed/)).toBeTruthy();
    expect(screen.queryByTestId('season-start') === null).toBe(true);
    expect(screen.queryByTestId('season-edit') === null).toBe(true);
  });

  it('offers to try again when it cannot be read', () => {
    setup(null, true);
    fireEvent.press(screen.getByText('Retry'));
    expect(refetch).toHaveBeenCalled();
  });

  it('offers to try again when the run program cannot be read', () => {
    const refetchProgram = jest.fn();
    jest.mocked(useRunProgram).mockReturnValue({
      program: null,
      loaded: false,
      isError: true,
      refetch: refetchProgram,
    } as never);
    withPlan(planned);
    render(<SeasonPlanScreen {...({} as never)} />);
    fireEvent.press(screen.getByText('Retry'));
    expect(refetch).toHaveBeenCalled();
    expect(refetchProgram).toHaveBeenCalled();
  });
});

describe('SeasonPlanEntryCard', () => {
  const card = (plan: SeasonPlanResponse | null) => {
    withPlan(plan);
    const onOpen = jest.fn();
    render(
      <SeasonPlanEntryCard program={null} today="2026-01-05" onOpen={onOpen} />
    );
    return onOpen;
  };
  it('says when the next block is due', () => {
    const onOpen = card(planned);
    expect(text('season-entry')).toContain(
      'It is time for the next block: Zone 2 base.'
    );
    fireEvent.press(screen.getByTestId('season-open'));
    expect(onOpen).toHaveBeenCalled();
  });
  it('is not there on a server without it', () => {
    card(null);
    expect(screen.queryByTestId('season-entry') === null).toBe(true);
  });
});
