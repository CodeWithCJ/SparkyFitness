import { act, renderHook } from '@testing-library/react';
import { useEditExerciseForm } from '@/hooks/Exercises/useEditExerciseForm';
import type { Exercise } from '@/types/exercises';

const mockUpdateExercise = jest.fn();

jest.mock('@/hooks/Exercises/useExercises', () => ({
  useCreateExerciseMutation: () => ({ mutateAsync: jest.fn() }),
  useUpdateExerciseMutation: () => ({ mutateAsync: mockUpdateExercise }),
  useUpdateExerciseEntriesSnapshotMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
  }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

const exercise: Exercise = {
  id: 'exercise-1',
  name: 'Running',
  category: ' Cardio ',
  modality: 'duration_distance',
  images: [],
  primary_muscles: [],
  secondary_muscles: [],
  equipment: [],
  instructions: [],
  force: null,
  level: null,
  mechanic: null,
};

it.each([
  [' Cardio ', 'cardio'],
  [' Mobility ', 'mobility'],
  ['My custom category', 'My custom category'],
])(
  'saves category %j as %j even if the category picker was untouched',
  async (category, expected) => {
    mockUpdateExercise.mockClear();
    const { result } = renderHook(() => useEditExerciseForm());
    act(() => result.current.openEditDialog({ ...exercise, category }));
    await act(() => result.current.handleEditExercise());

    const payload = mockUpdateExercise.mock.lastCall?.[0]?.payload as FormData;
    expect(JSON.parse(String(payload.get('exerciseData')))).toMatchObject({
      category: expected,
      modality: 'duration_distance',
    });
  }
);
