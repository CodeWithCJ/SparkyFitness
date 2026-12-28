import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import WorkoutPlansManager from '@/pages/Exercises/WorkoutPlansManager';

const mockPushPlan = jest.fn();
let mockGarminLinked = false;
let mockScheduleType: 'weekly' | 'sequential' = 'weekly';

jest.mock('@/hooks/Integrations/useGarminWorkoutPush', () => ({
  useGarminLinked: () => mockGarminLinked,
  usePushStrengthPlanToGarminMutation: () => ({
    mutate: mockPushPlan,
    isPending: false,
  }),
}));

jest.mock('@/hooks/Exercises/useWorkoutPrograms', () => ({
  useExportWorkoutProgramMutation: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
  useImportWorkoutProgramMutation: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultOrValues?: string | Record<string, unknown>) =>
      typeof defaultOrValues === 'string' ? defaultOrValues : key,
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ loggingLevel: 'error' }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'user-1', isActingOnBehalf: false }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));
jest.mock('@/pages/Exercises/AddWorkoutPlanDialog', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

jest.mock('@/hooks/Exercises/useWorkoutPlans', () => ({
  useWorkoutPlanTemplates: () => ({
    data: [
      {
        id: 7,
        plan_name: 'Strength block',
        description: null,
        is_active: true,
        schedule_type: mockScheduleType,
        start_date: '2026-12-01',
        end_date: null,
        assignments: [],
      },
    ],
  }),
  useActiveWorkoutPlan: () => ({ data: null }),
  useCreateWorkoutPlanTemplateMutation: () => ({ mutateAsync: jest.fn() }),
  useUpdateWorkoutPlanTemplateMutation: () => ({ mutateAsync: jest.fn() }),
  useDeleteWorkoutPlanTemplateMutation: () => ({ mutateAsync: jest.fn() }),
}));

const openMenu = async () => {
  const trigger = screen.getAllByRole('button', { name: /open menu/i })[0]!;
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerId: 1 });
  fireEvent.click(trigger);
  await screen.findByText('Edit');
};

describe('WorkoutPlansManager Garmin', () => {
  beforeEach(() => {
    mockPushPlan.mockClear();
    mockGarminLinked = true;
    mockScheduleType = 'weekly';
  });

  it('sends a weekly plan to Garmin', async () => {
    render(<WorkoutPlansManager />);
    await openMenu();
    fireEvent.click(await screen.findByText('Send next 4 weeks to Garmin'));
    expect(mockPushPlan).toHaveBeenCalledWith({ planId: 7 });
  });

  it('offers nothing when Garmin is not linked', async () => {
    mockGarminLinked = false;
    render(<WorkoutPlansManager />);
    await openMenu();
    expect(
      screen.queryByText('Send next 4 weeks to Garmin')
    ).not.toBeInTheDocument();
  });

  it('offers nothing for a sequential plan, which has no weekdays', async () => {
    mockScheduleType = 'sequential';
    render(<WorkoutPlansManager />);
    await openMenu();
    expect(
      screen.queryByText('Send next 4 weeks to Garmin')
    ).not.toBeInTheDocument();
  });
});
