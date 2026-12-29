import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import type { RoutineItem, RoutinesResponse } from '@workspace/shared';
import RoutinesCard from '@/pages/Diary/RoutinesCard';
import { setWebFeatureChoices } from '@/tests/mocks/webFeatures';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockSetDone = jest.fn();
let mockRoutinesData: RoutinesResponse | undefined;

jest.mock(
  '@/hooks/Settings/useFeatureChoices',
  () => jest.requireActual('@/tests/mocks/webFeatures').featureChoicesModule
);
jest.mock(
  '@/hooks/useCycle',
  () => jest.requireActual('@/tests/mocks/webFeatures').cycleModule
);
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: false, activeUserId: 'u1' }),
}));
jest.mock('@/hooks/CheckIn/useRoutines', () => ({
  useRoutinesForDay: () => ({ data: mockRoutinesData, isLoading: false }),
  useSetRoutineDone: () => ({ mutate: mockSetDone }),
}));

const routine = (overrides: Partial<RoutineItem> = {}): RoutineItem => ({
  id: 'r1',
  name: 'brush_teeth',
  display_name: 'Brush teeth',
  routine_group: 'Care',
  notes: null,
  schedule_type: 'daily',
  schedule_days_of_week: null,
  schedule_interval_days: null,
  schedule_start_date: null,
  reminder_times: ['08:00'],
  due: true,
  done: false,
  streak: 2,
  ...overrides,
});

const renderCard = () =>
  render(
    <MemoryRouter>
      <RoutinesCard date="2026-12-20" />
    </MemoryRouter>
  );

beforeEach(() => {
  setWebFeatureChoices({});
  mockSetDone.mockReset();
  mockRoutinesData = {
    date: '2026-12-20',
    routines: [routine()],
  };
});

describe('RoutinesCard', () => {
  it('groups due routines by group with ungrouped last and shows the streak', () => {
    mockRoutinesData = {
      date: '2026-12-20',
      routines: [
        routine({ id: 'u1', display_name: 'Stretch', routine_group: null }),
        routine({
          id: 'c1',
          display_name: 'Brush teeth',
          routine_group: 'Care',
        }),
        routine({ id: 's1', display_name: 'Face mask', routine_group: 'Skin' }),
      ],
    };
    renderCard();
    const groups = screen
      .getAllByRole('region')
      .map((region) => region.getAttribute('aria-label'));
    expect(groups).toEqual(['Care', 'Skin', 'Other routines']);
    const care = screen.getByRole('region', { name: 'Care' });
    expect(within(care).getByText('Brush teeth')).toBeInTheDocument();
    expect(within(care).getByText('🔥 2')).toBeInTheDocument();
  });

  it('ticks a routine optimistically through the mutation', () => {
    renderCard();
    const checkbox = screen.getByRole('checkbox', { name: 'Brush teeth' });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(mockSetDone).toHaveBeenCalledWith({
      categoryId: 'r1',
      date: '2026-12-20',
      done: true,
    });
  });

  it('keeps not-due routines behind a toggle', () => {
    mockRoutinesData = {
      date: '2026-12-20',
      routines: [
        routine(),
        routine({
          id: 'r2',
          display_name: 'Shave',
          due: false,
          done: null,
        }),
      ],
    };
    renderCard();
    expect(screen.queryByText('Shave')).not.toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Not due today (1)' });
    fireEvent.click(toggle);
    expect(screen.getByText('Shave')).toBeInTheDocument();
  });

  it('hides the card while the routines feature is off', () => {
    setWebFeatureChoices({ routines: false });
    const { container } = renderCard();
    expect(container).toBeEmptyDOMElement();
  });

  it('shows an empty state linking to custom categories', () => {
    mockRoutinesData = { date: '2026-12-20', routines: [] };
    renderCard();
    const link = screen.getByRole('link', {
      name: 'Add a routine',
    });
    expect(link).toHaveAttribute(
      'href',
      '/settings?section=custom-categories&add=routine'
    );
  });
});
