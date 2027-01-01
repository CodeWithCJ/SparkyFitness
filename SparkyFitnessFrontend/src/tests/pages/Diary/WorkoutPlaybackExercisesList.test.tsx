import { fireEvent, render, screen } from '@testing-library/react';
import WorkoutPlaybackExercisesList from '@/pages/Diary/WorkoutPlaybackExercisesList';
import type { WorkoutPlaybackExerciseDraft } from '@/utils/workoutPlayback';

const mockLightbox = jest.fn();
jest.mock('@/components/ImageLightbox', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    mockLightbox(props);
    return null;
  },
}));
jest.mock('@/pages/Diary/WorkoutPlaybackSetRow', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Diary/AdaptiveSuggestionNotice', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/hooks/PlateInventory/usePlateInventory', () => ({
  usePlateInventory: () => ({ data: null }),
  usePlateMachines: () => undefined,
}));
jest.mock('@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks', () => ({
  useExerciseEquipmentLinks: () => ({ data: undefined }),
}));
jest.mock('@/components/PlateCalculator/PlateCalculatorDialog', () => ({
  PlateCalculatorDialog: () => null,
}));

const PHOTO = '/uploads/gym_machines/machine-1/a.jpg';

const machine = {
  id: 'machine-1',
  name: 'Chest Press Machine',
  label: 'R04',
  brand: null,
  notes: 'Seat 4',
  image_url: PHOTO,
};

const exerciseWith = (image_url: string | null) =>
  ({
    exercise_id: 'exercise-1',
    exercise_name: 'Chest Press',
    notes: null,
    sets: [],
    machine: { ...machine, image_url },
  }) as unknown as WorkoutPlaybackExerciseDraft;

const renderList = (item: WorkoutPlaybackExerciseDraft) =>
  render(
    <WorkoutPlaybackExercisesList
      exercises={[item]}
      setNotesVisibility={{}}
      onToggleSetNotesVisibility={jest.fn()}
      onSelectSet={jest.fn()}
      onCompleteSet={jest.fn()}
      onUncompleteSet={jest.fn()}
      onSetFieldChange={jest.fn()}
      onOpenRestEditor={jest.fn()}
      onRemoveSet={jest.fn()}
      onAddSet={jest.fn()}
      weightUnit="kg"
      distanceUnit="km"
    />
  );

describe('WorkoutPlaybackExercisesList machine photo (#3990)', () => {
  beforeEach(() => {
    mockLightbox.mockClear();
  });

  it('shows the machine with its settings and opens the photo enlarged', () => {
    renderList(exerciseWith(PHOTO));
    expect(
      screen.getByTestId('playback-exercise-machine').textContent
    ).toContain('R04 · Chest Press Machine');
    fireEvent.click(screen.getByTestId('playback-exercise-machine-photo'));
    const calls = mockLightbox.mock.calls;
    const lastCall = calls[calls.length - 1]?.[0];
    expect(lastCall).toMatchObject({
      open: true,
      images: [PHOTO],
      title: 'R04 · Chest Press Machine',
      // The photo is described as the machine, not as a food image.
      alt: 'Photo of Chest Press Machine',
    });
  });

  it('has no photo button for a machine without a photo', () => {
    renderList(exerciseWith(null));
    expect(screen.getByTestId('playback-exercise-machine')).toBeTruthy();
    expect(screen.queryByTestId('playback-exercise-machine-photo')).toBeNull();
  });
});

describe('WorkoutPlaybackExercisesList own equipment text', () => {
  const withText = (overrides: Record<string, unknown>) =>
    ({
      ...exerciseWith(null),
      equipment_brand: 'Red band',
      ...overrides,
    }) as unknown as WorkoutPlaybackExerciseDraft;

  it('shows the text when no machine is linked', () => {
    renderList(withText({ machine: null }));
    expect(screen.getByTestId('playback-exercise-equipment').textContent).toBe(
      'Red band'
    );
  });

  it('shows only the machine when a preset holds both', () => {
    renderList(withText({}));
    expect(screen.getByTestId('playback-exercise-machine')).toBeTruthy();
    expect(screen.queryByTestId('playback-exercise-equipment')).toBeNull();
  });
});
