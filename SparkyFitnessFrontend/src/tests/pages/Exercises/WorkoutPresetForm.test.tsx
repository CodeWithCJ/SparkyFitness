import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { GymMachineListResponse } from '@workspace/shared';
import WorkoutPresetForm from '@/pages/Exercises/WorkoutPresetForm';
import { fetchGymMachines } from '@/api/GymMachines/gymMachineService';
import { gymMachineKeys } from '@/api/keys/gymMachines';
import type { WorkoutPreset } from '@/types/workout';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

jest.mock('@/api/GymMachines/gymMachineService', () => ({
  fetchGymMachines: jest.fn(),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ weightUnit: 'kg', loggingLevel: 'ERROR' }),
}));

jest.mock('@/components/ExerciseHistoryDisplay', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@/pages/Exercises/AddExerciseDialog', () => ({
  __esModule: true,
  default: () => null,
}));

const mockFetchGymMachines = jest.mocked(fetchGymMachines);

const MACHINE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const machine: GymMachineListResponse[number] = {
  id: MACHINE_ID,
  user_id: 'user-1',
  name: 'Leg Press',
  label: null,
  brand: null,
  notes: null,
  image_url: null,
  plate_loaded: false,
  base_weight_kg: null,
  weight_horns: 2,
  weight_stack: null,
  preset_count: 1,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};

const presetWithMachine = {
  id: 1,
  user_id: 'user-1',
  name: 'Legs',
  description: '',
  is_public: false,
  exercises: [
    {
      id: 7,
      exercise_id: 'exercise-1',
      exercise_name: 'Leg Press',
      category: 'strength',
      machine_id: MACHINE_ID,
      machine: { id: MACHINE_ID, name: 'Leg Press', label: null },
      sets: [
        {
          id: 1,
          set_number: 1,
          set_type: 'Working Set',
          reps: 10,
          weight: 80,
          duration: null,
          rest_time: null,
          notes: null,
        },
      ],
    },
  ],
} as unknown as WorkoutPreset;

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const createTestQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

const renderForm = (
  queryClient: QueryClient,
  preset: WorkoutPreset = presetWithMachine,
  onSave = jest.fn()
) =>
  render(
    <QueryClientProvider client={queryClient}>
      <WorkoutPresetForm
        isOpen
        onClose={jest.fn()}
        onSave={onSave}
        initialPreset={preset}
      />
    </QueryClientProvider>
  );

describe('WorkoutPresetForm machine list confirmation (#3990)', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    mockFetchGymMachines.mockReset();
    queryClient = createTestQueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  it('keeps a linked machine when a read from before opening answers with an empty cache', async () => {
    // A read started before the form opened, while nothing is cached yet. Its
    // answer predates the machine, so it must not confirm the list.
    const preOpenRead = deferred<GymMachineListResponse>();
    const freshRead = deferred<GymMachineListResponse>();
    mockFetchGymMachines
      .mockReturnValueOnce(preOpenRead.promise)
      .mockReturnValueOnce(freshRead.promise);
    const preOpenFetch = queryClient
      .fetchQuery({
        queryKey: gymMachineKeys.lists(),
        queryFn: fetchGymMachines,
      })
      .catch(() => undefined);
    expect(queryClient.getQueryData(gymMachineKeys.lists())).toBeUndefined();

    renderForm(queryClient);

    // The form cancels the earlier read and starts its own.
    await waitFor(() => expect(mockFetchGymMachines).toHaveBeenCalledTimes(2));

    await act(async () => {
      preOpenRead.resolve([]);
      await preOpenFetch;
    });
    expect(queryClient.getQueryData(gymMachineKeys.lists())).toBeUndefined();

    await act(async () => {
      freshRead.resolve([machine]);
    });

    const picker = await screen.findByLabelText('Equipment');
    await waitFor(() => expect(picker).toHaveTextContent('Leg Press'));
    expect(mockFetchGymMachines).toHaveBeenCalledTimes(2);
  });

  it('clears the link when the read started after opening no longer has the machine', async () => {
    mockFetchGymMachines.mockResolvedValue([]);

    renderForm(queryClient);

    const picker = await screen.findByLabelText('Equipment');
    await waitFor(() => expect(picker).toHaveTextContent('No equipment'));
  });
});

describe('WorkoutPresetForm equipment', () => {
  it('saves the entry picked and drops the text it replaces', async () => {
    mockFetchGymMachines.mockReset();
    mockFetchGymMachines.mockResolvedValue([
      { ...machine, kind: 'fixed_weight', name: 'Dumbbells rack 1' },
    ]);
    const queryClient = createTestQueryClient();
    const onSave = jest.fn();
    renderForm(
      queryClient,
      {
        ...presetWithMachine,
        exercises: [
          {
            ...presetWithMachine.exercises[0]!,
            machine_id: null,
            machine: null,
            equipment_brand: 'Red band',
          },
        ],
      },
      onSave
    );

    const picker = await screen.findByLabelText('Equipment');
    expect(picker).toHaveTextContent('Red band');
    fireEvent.click(picker);
    fireEvent.click(
      await screen.findByRole('option', { name: 'Dumbbells rack 1' })
    );
    expect(picker).toHaveTextContent('Dumbbells rack 1');
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    expect(onSave.mock.calls[0]?.[0].exercises[0]).toMatchObject({
      machine_id: MACHINE_ID,
      equipment_brand: null,
    });
    queryClient.clear();
  });
});
