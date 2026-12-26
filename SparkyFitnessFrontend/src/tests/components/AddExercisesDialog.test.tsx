import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AddExercisesDialog from '@/pages/Diary/AddExercisesDialog';

const mockAdd = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string) => fallback,
  }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ weightUnit: 'kg', loggingLevel: 'ERROR' }),
}));
jest.mock('@/hooks/Exercises/useWorkoutPresets', () => ({
  useWorkoutPresets: () => ({
    data: {
      presets: [
        {
          id: 7,
          name: 'Push day',
          exercises: [
            {
              id: 1,
              exercise_id: 'ex-1',
              exercise_name: 'Bench Press',
              sets: [{ id: 1, set_number: 1, reps: 8, weight: '60' }],
            },
          ],
        },
      ],
    },
  }),
}));
jest.mock('@/hooks/Exercises/useExerciseEntries', () => ({
  useAddLoggedWorkoutMutation: () => ({
    mutateAsync: mockAdd,
    isPending: false,
  }),
}));
jest.mock('@/pages/Exercises/AddExerciseDialog', () => () => null);
jest.mock('@/pages/Exercises/SortableExerciseItem', () => ({
  SortableExerciseItem: ({ ex }: { ex: { exercise_name: string } }) => (
    <div>{ex.exercise_name}</div>
  ),
}));

describe('AddExercisesDialog', () => {
  it('fills from a template and sends it as a logged workout', async () => {
    mockAdd.mockResolvedValue({});
    const onClose = jest.fn();
    render(<AddExercisesDialog entryId="watch-1" onClose={onClose} />);
    expect(screen.getByText('Add to workout').closest('button')).toHaveProperty(
      'disabled',
      true
    );

    fireEvent.change(screen.getByLabelText('Start from a template'), {
      target: { value: '7' },
    });
    expect(screen.getByText('Bench Press')).toBeTruthy();
    fireEvent.click(screen.getByText('Add to workout'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const { entryId, body } = mockAdd.mock.calls[0][0];
    expect(entryId).toBe('watch-1');
    expect(body.workout_preset_id).toBe(7);
    expect(body.name).toBe('Push day');
    expect(body.exercises[0]).toMatchObject({
      exercise_id: 'ex-1',
      sets: [{ set_number: 1, reps: 8, weight: 60 }],
    });
  });
});
