import { renderHook } from '@testing-library/react';
import { useLinkedExercisesEntry } from '@/hooks/Exercises/useLinkedExercisesEntry';
import { useExerciseEntries } from '@/hooks/Exercises/useExerciseEntries';

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'user-1' }),
}));
jest.mock('@/hooks/Exercises/useExerciseEntries', () => ({
  useExerciseEntries: jest.fn(),
}));

const mockEntries = (data: unknown[]) =>
  jest.mocked(useExerciseEntries).mockReturnValue({
    data,
  } as unknown as ReturnType<typeof useExerciseEntries>);

const recording = {
  type: 'individual',
  id: 'recording',
  source: 'Health Connect',
  entry_date: '2026-12-26',
  calorie_link_id: 'link-1',
  link_supplies: ['route', 'heart_rate'],
  name: 'Strength Training',
  sets: [],
};

describe('useLinkedExercisesEntry', () => {
  it('reads a linked recording from the logged exercise', () => {
    const logged = {
      ...recording,
      id: 'logged',
      source: 'manual',
      link_supplies: ['exercises'],
      name: 'Ab Crunch Machine',
      sets: [{ reps: 10, weight: 45 }],
    };
    mockEntries([logged, recording]);
    const { result } = renderHook(() => useLinkedExercisesEntry(recording));
    expect(result.current.name).toBe('Ab Crunch Machine');
    expect(result.current.entry).toMatchObject({ id: 'logged' });
  });

  it('points at the whole session when that is what was logged', () => {
    const exercise = (id: string) => ({
      id,
      source: 'sparky',
      calorie_link_id: 'link-1',
      link_supplies: ['exercises'],
      sets: [{ reps: 8, weight: 60 }],
    });
    mockEntries([
      {
        type: 'preset',
        id: 'session-1',
        source: 'sparky',
        entry_date: '2026-12-26',
        name: 'Leg day',
        exercises: [exercise('a'), exercise('b')],
      },
      recording,
    ]);
    const { result } = renderHook(() => useLinkedExercisesEntry(recording));
    expect(result.current.name).toBe('Leg day');
    expect(result.current.entry).toMatchObject({
      exercise_preset_entry_id: 'session-1',
    });
  });

  it('leaves an unlinked entry alone and loads no day', () => {
    mockEntries([]);
    const plain = { ...recording, calorie_link_id: null };
    const { result } = renderHook(() => useLinkedExercisesEntry(plain));
    expect(result.current).toEqual({ entry: plain, name: null });
    expect(useExerciseEntries).toHaveBeenLastCalledWith('', 'user-1');
  });
});
