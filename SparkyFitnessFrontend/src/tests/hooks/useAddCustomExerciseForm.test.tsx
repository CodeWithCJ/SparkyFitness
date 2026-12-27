import { act, renderHook } from '@testing-library/react';
import { useAddCustomExerciseForm } from '@/hooks/Exercises/useAddCustomExerciseForm';
import { HttpApiError } from '@/api/api';
import { toast } from '@/hooks/use-toast';

jest.mock('@/hooks/Settings/useFoodLoggingPreferences', () => ({
  useFoodLoggingPreferences: () => ({
    quantityMode: 'current',
    nutrientDisplayMode: 'consumed',
    shareFoodsPublic: false,
    shareExercisesPublic: false,
    setQuantityMode: jest.fn(),
    setNutrientDisplayMode: jest.fn(),
    setShareFoodsPublic: jest.fn(),
    setShareExercisesPublic: jest.fn(),
  }),
}));
jest.mock('@/hooks/use-toast', () => ({
  toast: jest.fn(),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

const mockCreateExercise = jest.fn();
jest.mock('@/hooks/Exercises/useExercises', () => ({
  useCreateExerciseMutation: () => ({ mutateAsync: mockCreateExercise }),
}));

const mockLinkSave = jest.fn();
jest.mock('@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks', () => ({
  useExerciseEquipmentLinkChoice: () => ({
    choice: 'automatic',
    setChoice: jest.fn(),
    edit: jest.fn(),
    save: mockLinkSave,
    copyTo: jest.fn(),
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue?: string) => defaultValue,
  }),
}));

beforeEach(() => {
  mockCreateExercise.mockReset();
  mockLinkSave.mockReset();
  mockLinkSave.mockResolvedValue(true);
});

const renderForm = () =>
  renderHook(() => useAddCustomExerciseForm(jest.fn(), jest.fn()));

describe('useAddCustomExerciseForm modality', () => {
  it('follows the selected category until the user picks a modality', () => {
    const { result } = renderForm();

    expect(result.current.newExerciseModality).toBe('weight_reps');

    act(() => {
      result.current.setNewExerciseCategory('cardio');
    });
    expect(result.current.newExerciseModality).toBe('duration_distance');

    act(() => {
      result.current.setNewExerciseCategory('isometric');
    });
    expect(result.current.newExerciseModality).toBe('duration');
  });

  it('keeps a pinned modality when the category changes', () => {
    const { result } = renderForm();

    act(() => {
      result.current.setNewExerciseModality('reps_only');
    });
    act(() => {
      result.current.setNewExerciseCategory('cardio');
    });

    expect(result.current.newExerciseModality).toBe('reps_only');
  });
});

describe('useAddCustomExerciseForm bar or machine', () => {
  it('saves the choice for the exercise it just created', async () => {
    mockCreateExercise.mockResolvedValueOnce({
      id: 'new-1',
      name: 'SSB squat',
    });
    const { result } = renderForm();
    act(() => result.current.setNewExerciseName('SSB squat'));
    await act(() => result.current.handleAddCustomExercise());
    expect(mockLinkSave).toHaveBeenCalledWith('new-1');
  });

  it('keeps the link error on screen when the bar or machine was not saved', async () => {
    mockCreateExercise.mockResolvedValueOnce({ id: 'new-1', name: 'SSB' });
    mockLinkSave.mockResolvedValueOnce(false);
    const onAdded = jest.fn();
    const { result } = renderHook(() =>
      useAddCustomExerciseForm(onAdded, jest.fn())
    );
    act(() => result.current.setNewExerciseName('SSB'));
    jest.mocked(toast).mockClear();
    await act(() => result.current.handleAddCustomExercise());
    // The exercise is added; no success toast replaces the link error.
    expect(onAdded).toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('runs one save at a time until the link is saved too', async () => {
    mockCreateExercise.mockResolvedValueOnce({ id: 'new-1', name: 'SSB' });
    let finishLink!: (saved: boolean) => void;
    mockLinkSave.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        finishLink = resolve;
      })
    );
    const { result } = renderForm();
    act(() => result.current.setNewExerciseName('SSB'));
    let first!: Promise<void>;
    act(() => {
      first = result.current.handleAddCustomExercise();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.isSubmitting).toBe(true);
    // A second click while the link is still being saved does nothing.
    await act(() => result.current.handleAddCustomExercise());
    expect(mockCreateExercise).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishLink(true);
      await first;
    });
    expect(result.current.isSubmitting).toBe(false);
  });
});

describe('useAddCustomExerciseForm refused pictures', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('says why the server refused the request', async () => {
    mockCreateExercise.mockRejectedValue(
      new HttpApiError(
        'Exercise pictures must be JPEG, PNG, GIF or WebP images.',
        400
      )
    );
    const { result } = renderForm();
    act(() => result.current.setNewExerciseName('Curl'));
    await act(async () => {
      await result.current.handleAddCustomExercise();
    });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description:
          'Failed to add exercise — Exercise pictures must be JPEG, PNG, GIF or WebP images.',
        variant: 'destructive',
      })
    );
  });

  it('keeps the plain message for a failure with no server reason', async () => {
    mockCreateExercise.mockRejectedValue(new Error('network'));
    const { result } = renderForm();
    act(() => result.current.setNewExerciseName('Curl'));
    await act(async () => {
      await result.current.handleAddCustomExercise();
    });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Failed to add exercise' })
    );
  });
});
