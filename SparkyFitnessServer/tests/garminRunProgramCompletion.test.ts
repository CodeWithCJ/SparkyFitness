import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/runProgramRepository.js', () => ({
  getRunProgram: vi.fn(),
  completeRunProgramWorkout: vi.fn(),
  rateRunProgramWorkout: vi.fn(),
}));

import {
  completeRunProgramWorkout,
  getRunProgram,
  rateRunProgramWorkout,
} from '../models/runProgramRepository.js';
import {
  completeRunProgramFromGarmin,
  rateRunProgramFromGarmin,
  type NewGarminActivity,
} from '../services/garmin/garminRunProgramCompletion.js';
import { isActivityOfWorkout } from '../services/garmin/garminWorkoutName.js';

const TODAY = '2027-01-08';

type Program = NonNullable<Awaited<ReturnType<typeof getRunProgram>>>;

const workout = (day: number) => ({
  week: 0,
  day,
  plan: {
    style: 'steps',
    steps: [
      { kind: 'warmup', seconds: 300 },
      { kind: 'work', seconds: 1800 },
      { kind: 'cooldown', seconds: 300 },
    ],
  },
});

const program = (next_index: number, over: Record<string, unknown> = {}) =>
  ({
    program_id: 'zone2Base',
    name: null,
    enabled: true,
    next_index,
    updated_at: '2027-01-04T10:00:00.000Z',
    workouts: [workout(0), workout(1), workout(9)],
    ...over,
  }) as unknown as Program;

const activity = (
  name: string,
  over: Partial<NewGarminActivity> = {}
): NewGarminActivity => ({
  entryId: `entry-${name}`,
  name,
  day: '2027-01-04',
  startedAt: '2027-01-04T07:00:00.0',
  minutes: 40,
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getRunProgram).mockResolvedValue(program(0));
  vi.mocked(completeRunProgramWorkout).mockImplementation(async (_u, index) =>
    program(index + 1)
  );
});

describe('isActivityOfWorkout', () => {
  it.each([
    ['Sparky run W9D3', true],
    ['Springfield - Sparky run W9D3', true],
    ['Sparky run W9D3.1', true],
    ['Sparky run W9D31', false],
    ['Sparky run W9D2', false],
    ['My Sparky run W9D3', false],
  ])('%s: %s', (recorded, expected) => {
    expect(isActivityOfWorkout(recorded, 'Sparky run W9D3')).toBe(expected);
  });

  it('matches a name Garmin was sent cut to 80 characters', () => {
    const name = `Sparky run W1D1: ${'x'.repeat(100)}`;
    expect(isActivityOfWorkout(name.slice(0, 80), name)).toBe(true);
  });
});

describe('completeRunProgramFromGarmin', () => {
  it('completes the due workout and links the diary entry', async () => {
    const done = await completeRunProgramFromGarmin(
      'user-1',
      [activity('Springfield - Sparky zone2Base W1D1')],
      TODAY
    );
    expect(done).toBe(1);
    expect(completeRunProgramWorkout).toHaveBeenCalledWith(
      'user-1',
      0,
      undefined,
      {
        programId: 'zone2Base',
        day: '2027-01-04',
        entryId: 'entry-Springfield - Sparky zone2Base W1D1',
        revision: '2027-01-04T10:00:00.000Z',
        requireEntry: true,
      }
    );
  });

  it('completes several runs of one sync in the order they were run', async () => {
    const done = await completeRunProgramFromGarmin(
      'user-1',
      [
        activity('Sparky zone2Base W1D2', {
          day: '2027-01-06',
          startedAt: '2027-01-06T07:00:00.0',
        }),
        activity('Sparky zone2Base W1D1'),
      ],
      TODAY
    );
    expect(done).toBe(2);
    expect(
      vi.mocked(completeRunProgramWorkout).mock.calls.map((call) => call[1])
    ).toEqual([0, 1]);
  });

  it('leaves the program alone for a workout that is not the due one', async () => {
    await completeRunProgramFromGarmin(
      'user-1',
      [activity('Sparky zone2Base W1D2'), activity('Sparky zone2Base W1D10')],
      TODAY
    );
    expect(completeRunProgramWorkout).not.toHaveBeenCalled();
  });

  it('does not count a run stopped well short, but allows a cut cool-down', async () => {
    const name = 'Sparky zone2Base W1D1';
    await completeRunProgramFromGarmin(
      'user-1',
      [activity(name, { minutes: 20 })],
      TODAY
    );
    expect(completeRunProgramWorkout).not.toHaveBeenCalled();
    await completeRunProgramFromGarmin(
      'user-1',
      [activity(name, { minutes: 35 })],
      TODAY
    );
    expect(completeRunProgramWorkout).toHaveBeenCalledTimes(1);
  });

  it('skips a program that is off', async () => {
    vi.mocked(getRunProgram).mockResolvedValue(program(0, { enabled: false }));
    await completeRunProgramFromGarmin(
      'user-1',
      [activity('Sparky zone2Base W1D1')],
      TODAY
    );
    expect(completeRunProgramWorkout).not.toHaveBeenCalled();
  });

  it('reads no program for old runs or ones not sent from a program', async () => {
    await completeRunProgramFromGarmin(
      'user-1',
      [
        activity('Morning Run'),
        activity('Sparky zone2Base W1D1', { day: '2026-06-01' }),
      ],
      TODAY
    );
    expect(getRunProgram).not.toHaveBeenCalled();
  });

  it('never fails the sync', async () => {
    vi.mocked(completeRunProgramWorkout).mockRejectedValue(new Error('boom'));
    await expect(
      completeRunProgramFromGarmin(
        'user-1',
        [activity('Sparky zone2Base W1D1')],
        TODAY
      )
    ).resolves.toBe(0);
  });
});

describe('rateRunProgramFromGarmin', () => {
  const done = (index: number, entry_id: string, day = '04') => ({
    index,
    entry_id,
    at: `2027-01-${day}T08:00:00Z`,
  });
  const answer = (index: number, day: string) => ({
    index,
    rating: 5,
    at: `2027-01-${day}T09:00:00Z`,
  });
  const withLogs = (
    completion_log: unknown[],
    effort_log: unknown[] = [],
    next_index = 2
  ) =>
    vi
      .mocked(getRunProgram)
      .mockResolvedValue(program(next_index, { completion_log, effort_log }));

  beforeEach(() => {
    vi.mocked(rateRunProgramWorkout).mockResolvedValue(program(2));
  });

  it('answers for the workout the activity finished', async () => {
    withLogs([done(0, 'entry-a'), done(1, 'entry-b')]);
    expect(
      await rateRunProgramFromGarmin('user-1', [
        { entryId: 'entry-b', effort: 8 },
        { entryId: 'other-run', effort: 3 },
      ])
    ).toBe(1);
    expect(vi.mocked(rateRunProgramWorkout).mock.calls).toEqual([
      ['user-1', 1, 8, undefined, 'zone2Base', '2027-01-04T08:00:00Z'],
    ]);
  });

  it('keeps an answer already given, unless the workout was repeated since', async () => {
    const rating = [{ entryId: 'entry-a', effort: 8 }];
    withLogs([done(0, 'entry-a')], [answer(0, '04')]);
    expect(await rateRunProgramFromGarmin('user-1', rating)).toBe(0);
    withLogs(
      [done(0, 'entry-old', '02'), done(0, 'entry-a', '06')],
      [answer(0, '02')]
    );
    expect(await rateRunProgramFromGarmin('user-1', rating)).toBe(1);
  });

  it('leaves out an earlier go at a repeated workout, and one not done now', async () => {
    withLogs([done(0, 'entry-a', '02'), done(0, 'entry-b', '06')]);
    const rating = [{ entryId: 'entry-a', effort: 8 }];
    expect(await rateRunProgramFromGarmin('user-1', rating)).toBe(0);
    withLogs([done(0, 'entry-a')], [], 0);
    expect(await rateRunProgramFromGarmin('user-1', rating)).toBe(0);
  });

  it('reads no program without a rating, and never fails the sync', async () => {
    expect(await rateRunProgramFromGarmin('user-1', [])).toBe(0);
    expect(getRunProgram).not.toHaveBeenCalled();
    withLogs([done(0, 'entry-a')]);
    vi.mocked(rateRunProgramWorkout).mockRejectedValue(new Error('boom'));
    await expect(
      rateRunProgramFromGarmin('user-1', [{ entryId: 'entry-a', effort: 8 }])
    ).resolves.toBe(0);
  });
});
