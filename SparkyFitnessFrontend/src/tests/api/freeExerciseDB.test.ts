import {
  getFreeExerciseDBEquipment,
  getFreeExerciseDBMuscleGroups,
} from '@/api/Exercises/freeExerciseDB';

jest.mock('@/utils/logging', () => ({ debug: jest.fn(), error: jest.fn() }));
jest.mock('@/utils/userPreferences', () => ({
  getUserLoggingLevel: () => 'ERROR',
}));

const muscles = { type: 'string', enum: ['abdominals', 'biceps'] };

describe('Free Exercise DB filter lists', () => {
  const originalFetch = global.fetch;

  afterAll(() => {
    global.fetch = originalFetch;
  });

  // The schema is cached after the first read, so each shape needs a new module.
  it.each([
    ['one schema', muscles],
    ['a tuple of schemas', [muscles]],
  ])('reads muscle groups when items is %s', async (_name, items) => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ properties: { primaryMuscles: { items } } }),
    });
    let load: typeof getFreeExerciseDBMuscleGroups | undefined;
    jest.isolateModules(() => {
      load = jest.requireActual<
        typeof import('@/api/Exercises/freeExerciseDB')
      >('@/api/Exercises/freeExerciseDB').getFreeExerciseDBMuscleGroups;
    });

    await expect(load?.()).resolves.toEqual(['abdominals', 'biceps']);
  });

  it('leaves the null entry out of the equipment list', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        properties: { equipment: { enum: ['dumbbell', null] } },
      }),
    });

    await expect(getFreeExerciseDBEquipment()).resolves.toEqual(['dumbbell']);
  });
});
