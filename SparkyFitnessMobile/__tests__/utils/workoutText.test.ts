import { formatWorkoutAsText } from '@workspace/shared';
import type { WorkoutTextOptions } from '@workspace/shared';

const options = (
  over: Partial<WorkoutTextOptions> = {}
): WorkoutTextOptions => ({
  subtitle: 'Mon, Nov 16, 2026',
  weightUnit: 'kg',
  distanceUnit: 'km',
  locale: 'en-US',
  labels: {
    set: (n) => `Set ${n}`,
    warmup: 'Warm-up',
    reps: (count) => `${count} reps`,
    weightUnit: over.weightUnit ?? 'kg',
    distanceUnit: over.distanceUnit === 'miles' ? 'mi' : 'km',
  },
  formatDurationSeconds: (sec) => `${sec}s`,
  ...over,
});

const set = (over: Record<string, unknown>) => ({
  set_type: null,
  reps: null,
  weight: null,
  duration: null,
  distance: null,
  ...over,
});

describe('formatWorkoutAsText (#3693)', () => {
  const session = {
    name: 'Upper body',
    notes: null,
    exercises: [
      {
        exercise_snapshot: { name: 'Pull-ups' },
        notes: 'Weighted',
        duration_minutes: 10,
        distance: null,
        sets: [
          set({ set_type: 'warmup', reps: 5 }),
          set({ weight: 5, reps: 5 }),
          set({ weight: 5, reps: 4 }),
          set({ reps: 3 }),
        ],
      },
      {
        exercise_snapshot: { name: 'Plank' },
        notes: null,
        duration_minutes: 2,
        distance: null,
        sets: [set({ duration: 45 })],
      },
      {
        exercise_snapshot: { name: 'Run' },
        notes: null,
        duration_minutes: 20,
        distance: 3.2,
        sets: [],
      },
    ],
  };

  it('lists each exercise with numbered working sets', () => {
    expect(formatWorkoutAsText(session, options())).toBe(
      [
        'Upper body',
        'Mon, Nov 16, 2026',
        '',
        'Pull-ups',
        '"Weighted"',
        'Warm-up: 5 reps',
        'Set 1: 5 kg × 5',
        'Set 2: 5 kg × 4',
        'Set 3: 3 reps',
        '',
        'Plank',
        'Set 1: 45s',
        '',
        'Run',
        '1200s · 3.2 km',
      ].join('\n')
    );
  });

  it('shows weights and distances in the person’s units', () => {
    const text = formatWorkoutAsText(
      session,
      options({ weightUnit: 'lbs', distanceUnit: 'miles' })
    );
    expect(text).toContain('Set 1: 11 lbs × 5');
    expect(text).toContain('1200s · 2 mi');
  });

  it('reads an older timed hold’s reps as seconds, and keeps a short carry', () => {
    const text = formatWorkoutAsText(
      {
        name: null,
        notes: null,
        exercises: [
          {
            exercise_snapshot: { name: 'Wall sit', modality: 'duration' },
            notes: null,
            duration_minutes: 1,
            distance: null,
            sets: [set({ reps: 45 })],
          },
          {
            exercise_snapshot: {
              name: 'Farmer carry',
              modality: 'weight_distance',
            },
            notes: null,
            duration_minutes: 1,
            distance: null,
            sets: [set({ weight: 24, distance: 0.02 })],
          },
        ],
      },
      options()
    );
    expect(text).toContain('Wall sit\nSet 1: 45s');
    expect(text).not.toContain('45 reps');
    expect(text).toContain('Set 1: 24 kg · 0.02 km');
  });

  it('adds the exercise distance when its sets carry none', () => {
    const text = formatWorkoutAsText(
      {
        name: null,
        notes: null,
        exercises: [
          {
            exercise_snapshot: { name: 'Run', modality: 'duration_distance' },
            notes: null,
            duration_minutes: 20,
            distance: 3.2,
            sets: [set({ duration: 1200 })],
          },
        ],
      },
      options()
    );
    expect(text).toContain('Run\nSet 1: 1200s\n3.2 km');
  });
});
