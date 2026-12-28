import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { RoutineItem } from '@workspace/shared';
import { CompareQuickLog } from '@/pages/Reports/Compare/CompareQuickLog';

const mockTick = jest.fn();
const mockAdd = jest.fn();
const mockRoutines = jest.fn();
let mockFeatureOn = true;

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ isShown: () => mockFeatureOn }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ timezone: 'UTC' }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1', activeUserId: 'u1' } }),
}));
jest.mock('@/hooks/CheckIn/useRoutines', () => ({
  useRoutinesForDay: (date: string) => mockRoutines(date),
  useSetRoutineDone: () => ({ mutate: mockTick }),
}));
jest.mock('@/hooks/Settings/useCustomCategories', () => ({
  useAddCategoryMutation: () => ({ mutate: mockAdd, isPending: false }),
}));

const routine = (extra: Partial<RoutineItem>): RoutineItem => ({
  id: 'r1',
  name: 'Late meal',
  display_name: 'Late meal',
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
  ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date('2026-10-20T12:00:00Z') });
  mockFeatureOn = true;
  mockRoutines.mockReturnValue({
    data: {
      date: '2026-10-20',
      routines: [
        routine({}),
        routine({ id: 'r2', name: 'Gym', display_name: 'Gym', due: false }),
      ],
    },
  });
});
afterEach(() => jest.useRealTimers());

describe('CompareQuickLog', () => {
  it('logs a no as well as a yes, for the chosen day', () => {
    render(<CompareQuickLog />);
    const row = within(screen.getByRole('group', { name: 'Late meal' }));

    fireEvent.click(row.getByRole('button', { name: 'No' }));
    expect(mockTick).toHaveBeenLastCalledWith({
      categoryId: 'r1',
      date: '2026-10-20',
      done: false,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Late meal' })).getByRole(
        'button',
        { name: 'Yes' }
      )
    );
    expect(mockTick).toHaveBeenLastCalledWith({
      categoryId: 'r1',
      date: '2026-10-19',
      done: true,
    });
    // A routine not due that day is not asked about.
    expect(screen.queryByRole('group', { name: 'Gym' })).toBeNull();
  });

  it('starts tracking a suggestion or a typed thing as a daily routine', () => {
    render(<CompareQuickLog />);
    // Already tracked, so not offered again.
    expect(screen.queryByRole('button', { name: '+ Late meal' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '+ Nap' }));
    expect(mockAdd.mock.calls[0]?.[0]).toMatchObject({
      name: 'Nap',
      data_type: 'boolean',
      is_routine: true,
      schedule_type: 'daily',
    });

    fireEvent.change(
      screen.getByRole('textbox', { name: 'Something to track' }),
      { target: { value: '  Sauna ' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Track' }));
    expect(mockAdd.mock.calls[1]?.[0]).toMatchObject({ name: 'Sauna' });
  });

  it('is left out while routines are off', () => {
    mockFeatureOn = false;
    render(<CompareQuickLog />);
    expect(screen.queryByTestId('compare-quick-log')).toBeNull();
  });
});
