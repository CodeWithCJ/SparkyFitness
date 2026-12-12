import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ExercisePresetEntryDisplay from '@/pages/Diary/ExercisePresetEntryDisplay';
import type { PresetSessionEntry } from '@/types/exercises';
import { toast } from '@/hooks/use-toast';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'user-1',
    hasWritePermission: () => true,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timeFormat: 'HH:mm',
    weightUnit: 'lbs',
    distanceUnit: 'km',
    formatDate: (date: string) => `on ${date}`,
  }),
}));
jest.mock('@/hooks/Exercises/useExerciseEntries', () => ({
  useUpdatePresetSessionMutation: () => ({ mutateAsync: jest.fn() }),
  isPresetSessionConflictError: () => false,
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('@/pages/Diary/WorkoutFeedbackPanel', () => () => null);
jest.mock('@/pages/Diary/ExerciseEntryDisplay', () => () => null);

const presetEntry = {
  type: 'preset',
  id: 'session-1',
  entry_date: '2026-11-16',
  workout_preset_id: null,
  name: 'Upper Body',
  description: null,
  notes: null,
  source: 'manual',
  status: 'completed',
  revision: 3,
  total_duration_minutes: 0,
  activity_details: [],
  exercises: [
    {
      id: 'entry-1',
      exercise_snapshot: { name: 'Bench Press' },
      notes: null,
      duration_minutes: 0,
      distance: null,
      sets: [
        { set_type: 'warmup', reps: 8, weight: 20, duration: null },
        { set_type: 'working', reps: 5, weight: 60, duration: null },
      ],
    },
  ],
} as unknown as PresetSessionEntry;

describe('ExercisePresetEntryDisplay copy as text (#3693)', () => {
  it('copies the workout with its sets in the person’s units', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(
      <ExercisePresetEntryDisplay
        presetEntry={presetEntry}
        currentUserId="user-1"
        handleDelete={jest.fn()}
        handleDeleteExerciseEntry={jest.fn()}
        handleEdit={jest.fn()}
        handleEditExerciseDatabase={jest.fn()}
        setExerciseToPlay={jest.fn()}
        setIsPlaybackModalOpen={jest.fn()}
        energyUnit="kcal"
        convertEnergy={(value) => value}
        getEnergyUnitString={() => 'kcal'}
      />
    );

    await act(async () => {
      fireEvent.click(screen.getByLabelText('Copy workout as text'));
    });

    expect(writeText).toHaveBeenCalledWith(
      [
        'Upper Body',
        'on 2026-11-16',
        '',
        'Bench Press',
        'Warm-up: 44.1 lbs × 8',
        'Set 1: 132.3 lbs × 5',
      ].join('\n')
    );
    expect(toast).toHaveBeenCalledWith({ title: 'Workout copied as text' });
  });
});
