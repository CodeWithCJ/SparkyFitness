import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HEART_RATE_ZONE_SETTINGS,
  resolveHeartRateZones,
} from '@workspace/shared';
import {
  pushNextRunWorkoutToGarmin,
  pushPresetToGarmin,
  pushRunProgramWeekToGarmin,
  pushWorkoutPlanToGarmin,
  toGarminRunSteps,
} from '../services/garminWorkoutPushService.js';
import { garminWorkoutName } from '../services/garmin/garminWorkoutName.js';
import heartRateZoneService from '../services/heartRateZoneService.js';
import { getRunProgram } from '../models/runProgramRepository.js';
import { getWorkoutPresetById } from '../models/workoutPresetRepository.js';
import {
  getActiveWorkoutPlanForDate,
  getWorkoutPlanTemplateById,
} from '../models/workoutPlanTemplateRepository.js';
import garminExerciseLinkRepository from '../models/garminExerciseLinkRepository.js';
import garminConnectService, {
  GarminLinkChangedError,
} from '../integrations/garminconnect/garminConnectService.js';

vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: { resolveZonesForUser: vi.fn() },
}));
vi.mock('../models/trainingBreakRepository.js', () => ({
  listTrainingBreaks: async () => [],
}));
vi.mock('../models/runProgramRepository.js', () => ({
  getRunProgram: vi.fn(),
}));
vi.mock('../integrations/garminconnect/garminConnectService.js', async () => {
  const actual = await vi.importActual<
    typeof import('../integrations/garminconnect/garminConnectService.js')
  >('../integrations/garminconnect/garminConnectService.js');
  return {
    GarminLinkChangedError: actual.GarminLinkChangedError,
    default: {
      pushRunWorkout: vi.fn(),
      pushRunWeek: vi.fn(),
      pushStrengthWorkout: vi.fn(),
      pushStrengthPlan: vi.fn(),
    },
  };
});
vi.mock('../models/workoutPlanTemplateRepository.js', () => ({
  getActiveWorkoutPlanForDate: vi.fn(),
  getWorkoutPlanTemplateById: vi.fn(),
}));
vi.mock('../models/garminExerciseLinkRepository.js', () => ({
  default: { saveLinks: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('../models/workoutPresetRepository.js', () => ({
  getWorkoutPresetById: vi.fn(),
}));

const steps = [
  { kind: 'warmup' as const, seconds: 300 },
  {
    kind: 'work' as const,
    seconds: 600,
    pace: { minSecondsPerKm: 300, maxSecondsPerKm: 330 },
  },
  {
    kind: 'recovery' as const,
    seconds: 90,
    heartRate: { minBpm: 100, maxBpm: 130 },
  },
];

const program = {
  id: 'p1',
  program_id: 'custom:abc',
  name: '10K build',
  activity: 'run' as const,
  enabled: true,
  next_index: 1,
  workouts: [
    { week: 0, day: 1, plan: { style: 'fastEasy' as const, steps } },
    {
      week: 0,
      day: 3,
      title: 'Tempo',
      plan: { style: 'fastEasy' as const, steps },
    },
  ],
  adjustment_log: [],
  effort_log: [],
  completion_log: [],
  run_days: [],
  start_date: null,
  end_date: null,
  last_done_date: null,
  updated_at: '2026-12-01T00:00:00.000Z',
};

beforeEach(() => vi.clearAllMocks());

describe('garmin workout push', () => {
  it('maps paces and heart-rate bands to watch targets, effort-only steps to time', () => {
    expect(toGarminRunSteps(steps)).toEqual([
      { kind: 'warmup', seconds: 300 },
      {
        kind: 'work',
        seconds: 600,
        pace_min_seconds_per_km: 300,
        pace_max_seconds_per_km: 330,
      },
      {
        kind: 'recovery',
        seconds: 90,
        heart_rate_min_bpm: 100,
        heart_rate_max_bpm: 130,
      },
    ]);
  });

  it('names the workout after the program, week and day', () => {
    expect(garminWorkoutName('10K build', 0, 3, 'Tempo')).toBe(
      '10K build W1D4: Tempo'
    );
    expect(garminWorkoutName(null, 2, 0, null)).toBe('Sparky run W3D1');
  });

  it('never sends a ride program, as a run or otherwise', async () => {
    vi.mocked(getRunProgram).mockResolvedValue({
      ...program,
      program_id: 'startRiding',
      activity: null as unknown as 'run',
    });
    const result = await pushNextRunWorkoutToGarmin('u', 'u', '2026-12-05');
    expect(result).toEqual({ status: 'no_workout' });
    expect(garminConnectService.pushRunWorkout).not.toHaveBeenCalled();
  });

  it('uploads the due workout on the given day', async () => {
    vi.mocked(getRunProgram).mockResolvedValue(program);
    vi.mocked(garminConnectService.pushRunWorkout).mockResolvedValue(555);
    const result = await pushNextRunWorkoutToGarmin('u', 'u', '2026-12-05');
    expect(result).toEqual({
      status: 'pushed',
      workoutId: 555,
      date: '2026-12-05',
      name: '10K build W1D4: Tempo',
      steps: 3,
    });
    expect(garminConnectService.pushRunWorkout).toHaveBeenCalledWith(
      'u',
      expect.objectContaining({
        date: '2026-12-05',
        activity: 'run',
        indoor: false,
      })
    );
  });

  it('marks the workout as a treadmill run when asked', async () => {
    vi.mocked(getRunProgram).mockResolvedValue(program);
    vi.mocked(garminConnectService.pushRunWorkout).mockResolvedValue(556);
    await pushNextRunWorkoutToGarmin('u', 'u', '2026-12-05', true);
    expect(garminConnectService.pushRunWorkout).toHaveBeenCalledWith(
      'u',
      expect.objectContaining({ indoor: true })
    );
  });

  it('sends a distance step with its metres', () => {
    expect(
      toGarminRunSteps([{ kind: 'work', seconds: 90, meters: 400 }])
    ).toEqual([{ kind: 'work', seconds: 90, meters: 400 }]);
  });

  describe('a Zone 2 workout', () => {
    const zone2Program = {
      ...program,
      next_index: 0,
      workouts: [
        {
          week: 0,
          day: 1,
          plan: {
            style: 'fastEasy' as const,
            steps: [
              { kind: 'warmup' as const, seconds: 300 },
              {
                kind: 'work' as const,
                seconds: 1800,
                effort: 'zone2' as const,
              },
              { kind: 'work' as const, seconds: 20, effort: 'stride' as const },
            ],
          },
        },
      ],
    };
    const sentSteps = async () => {
      vi.mocked(getRunProgram).mockResolvedValue(zone2Program);
      vi.mocked(garminConnectService.pushRunWorkout).mockResolvedValue(1);
      await pushNextRunWorkoutToGarmin('u', 'u', '2026-12-05');
      return vi.mocked(garminConnectService.pushRunWorkout).mock.calls[0][1]
        .steps;
    };

    it('holds only the Zone 2 step to their Zone 2 range', async () => {
      vi.mocked(heartRateZoneService.resolveZonesForUser).mockResolvedValue(
        resolveHeartRateZones({
          settings: {
            ...DEFAULT_HEART_RATE_ZONE_SETTINGS,
            method: 'custom',
            customFloors: [100, 120, 140, 160, 180],
          },
          today: '2026-12-05',
        })
      );
      expect(await sentSteps()).toEqual([
        { kind: 'warmup', seconds: 300 },
        {
          kind: 'work',
          seconds: 1800,
          heart_rate_min_bpm: 120,
          heart_rate_max_bpm: 139,
        },
        { kind: 'work', seconds: 20 },
      ]);
    });

    it('sends time only when nothing is known about their heart rate', async () => {
      vi.mocked(heartRateZoneService.resolveZonesForUser).mockResolvedValue(
        resolveHeartRateZones({
          settings: DEFAULT_HEART_RATE_ZONE_SETTINGS,
          today: '2026-12-05',
        })
      );
      expect((await sentSteps())[1]).toEqual({ kind: 'work', seconds: 1800 });
    });

    it('still sends the workout when their zones cannot be read', async () => {
      vi.mocked(heartRateZoneService.resolveZonesForUser).mockRejectedValue(
        new Error('settings unavailable')
      );
      expect((await sentSteps())[1]).toEqual({ kind: 'work', seconds: 1800 });
    });

    it('leaves warm-up and cool-down steps without a target', () => {
      const band = { minBpm: 120, maxBpm: 139 };
      const steps = (['warmup', 'cooldown'] as const).map((kind) => ({
        kind,
        seconds: 300,
        effort: 'zone2' as const,
      }));
      expect(toGarminRunSteps(steps, band)).toEqual([
        { kind: 'warmup', seconds: 300 },
        { kind: 'cooldown', seconds: 300 },
      ]);
    });

    it("keeps the step's own range", () => {
      const band = { minBpm: 120, maxBpm: 139 };
      const step = {
        kind: 'work' as const,
        seconds: 60,
        effort: 'zone2' as const,
      };
      const own = { minBpm: 110, maxBpm: 125 };
      expect(
        toGarminRunSteps([{ ...step, heartRate: own }], band)[0]
      ).toMatchObject({ heart_rate_min_bpm: 110, heart_rate_max_bpm: 125 });
    });
  });

  it('puts a week of workouts on the days the program schedules them', async () => {
    // 2026-12-05 is a Saturday (6); the plan runs Sunday (0) and Wednesday (3).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    try {
      vi.mocked(getRunProgram).mockResolvedValue({
        ...program,
        next_index: 0,
        run_days: [0, 3],
      });
      vi.mocked(garminConnectService.pushRunWeek).mockResolvedValue([
        { date: '2026-12-06', name: 'a', workoutId: 1, replaced: false },
      ]);
      const result = await pushRunProgramWeekToGarmin('u', 'u', true);
      expect(result.status).toBe('pushed');
      const sent = vi.mocked(garminConnectService.pushRunWeek).mock.calls[0][1];
      expect(sent.map((w) => w.date)).toEqual(['2026-12-06', '2026-12-09']);
      expect(sent.every((w) => w.indoor)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends every workout the program has left, in batches, when asked for the whole program', async () => {
    // 2026-12-05 is a Saturday; the plan runs every day, so each workout gets its own day.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    try {
      const many = Array.from({ length: 20 }, (_, i) => ({
        week: Math.floor(i / 7),
        day: (i % 7) + 1,
        plan: { style: 'fastEasy' as const, steps },
      }));
      vi.mocked(getRunProgram).mockResolvedValue({
        ...program,
        next_index: 0,
        workouts: many,
        run_days: [0, 1, 2, 3, 4, 5, 6],
      });
      vi.mocked(garminConnectService.pushRunWeek).mockImplementation(
        async (_user, batch) =>
          batch.map((w) => ({
            date: w.date,
            name: w.name,
            workoutId: 1,
            replaced: false,
          }))
      );
      const result = await pushRunProgramWeekToGarmin(
        'u',
        'u',
        false,
        'program'
      );
      const calls = vi.mocked(garminConnectService.pushRunWeek).mock.calls;
      expect(calls.map((c) => c[1].length)).toEqual([14, 6]);
      expect(calls[0][2]).toBe(calls[1][2]);
      expect(result.status === 'pushed' && result.workouts).toHaveLength(20);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops remaining run-program batches and reports already-sent workouts if the Garmin link changes mid-send', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    try {
      const many = Array.from({ length: 20 }, (_, i) => ({
        week: Math.floor(i / 7),
        day: (i % 7) + 1,
        plan: { style: 'fastEasy' as const, steps },
      }));
      vi.mocked(getRunProgram).mockResolvedValue({
        ...program,
        next_index: 0,
        workouts: many,
        run_days: [0, 1, 2, 3, 4, 5, 6],
      });
      let batchCount = 0;
      vi.mocked(garminConnectService.pushRunWeek).mockImplementation(
        async (_user, batch) => {
          batchCount += 1;
          if (batchCount === 2) {
            throw new GarminLinkChangedError('link_changed');
          }
          return batch.map((w, idx) => ({
            date: w.date,
            name: w.name,
            workoutId: idx + 1,
            replaced: false,
          }));
        }
      );
      const result = await pushRunProgramWeekToGarmin(
        'u',
        'u',
        false,
        'program'
      );
      expect(garminConnectService.pushRunWeek).toHaveBeenCalledTimes(2);
      expect(result).toEqual({
        status: 'pushed',
        workouts: expect.arrayContaining([
          expect.objectContaining({ date: '2026-12-05', workoutId: 1 }),
        ]),
        partial: true,
        stoppedReason: 'link_changed',
        remainingWorkouts: 6,
      });
      expect(result.status === 'pushed' && result.workouts).toHaveLength(14);
    } finally {
      vi.useRealTimers();
    }
  });

  it('throws when a route-pinned link is already gone before batch 1 succeeds', async () => {
    const routeSession = {
      pinned: {
        providerId: 'prov-1',
        externalUserId: 'guid-a',
        storedExternalUserId: 'guid-a',
        hasVerifiedExternalUserId: true,
      },
    };
    vi.mocked(getRunProgram).mockResolvedValue(program);
    vi.mocked(garminConnectService.pushRunWeek).mockRejectedValue(
      new GarminLinkChangedError('link_removed')
    );
    await expect(
      pushRunProgramWeekToGarmin('u', 'u', false, 'week', routeSession)
    ).rejects.toThrow(GarminLinkChangedError);
    expect(garminConnectService.pushRunWeek).toHaveBeenCalledWith(
      'u',
      expect.any(Array),
      routeSession
    );
  });

  it('sends only the next workout for today when no weekdays are chosen', async () => {
    vi.mocked(getRunProgram).mockResolvedValue(program);
    vi.mocked(garminConnectService.pushRunWeek).mockResolvedValue([]);
    await pushRunProgramWeekToGarmin('u', 'u');
    const sent = vi.mocked(garminConnectService.pushRunWeek).mock.calls[0][1];
    expect(sent).toHaveLength(1);
    expect(sent[0].name).toBe('10K build W1D4: Tempo');
  });

  it('says there is no workout for the week when the program is off', async () => {
    vi.mocked(getRunProgram).mockResolvedValue({ ...program, enabled: false });
    expect(await pushRunProgramWeekToGarmin('u', 'u')).toEqual({
      status: 'no_workout',
    });
  });

  it('says there is no workout when the program is off or finished', async () => {
    vi.mocked(getRunProgram).mockResolvedValue({ ...program, enabled: false });
    expect(await pushNextRunWorkoutToGarmin('u', 'u')).toEqual({
      status: 'no_workout',
    });
    vi.mocked(getRunProgram).mockResolvedValue({ ...program, next_index: 2 });
    expect(await pushNextRunWorkoutToGarmin('u', 'u')).toEqual({
      status: 'no_workout',
    });
    expect(garminConnectService.pushRunWorkout).not.toHaveBeenCalled();
  });
});

describe('garmin strength push', () => {
  const preset = {
    name: 'Push A',
    exercises: [
      {
        exercise_name: 'Bench Press',
        // pg returns numeric columns as strings
        sets: [
          { reps: 8, weight: '60.00', duration: null, rest_time: 120 },
          { reps: 8, weight: '60.00', duration: null, rest_time: null },
        ],
      },
    ],
  };

  it('sends the preset with kilogram weights and Garmin-ready sets', async () => {
    vi.mocked(getWorkoutPresetById).mockResolvedValue(preset);
    vi.mocked(garminConnectService.pushStrengthWorkout).mockResolvedValue({
      workoutId: 9,
      unmatched: ['Mystery lift'],
      matches: [],
    });
    const result = await pushPresetToGarmin('u', 12, '2026-12-05');
    expect(result).toEqual({
      status: 'pushed',
      workoutId: 9,
      date: '2026-12-05',
      name: 'Push A',
      exercises: 1,
      unmatched: ['Mystery lift'],
    });
    expect(garminConnectService.pushStrengthWorkout).toHaveBeenCalledWith('u', {
      name: 'Push A',
      date: '2026-12-05',
      exercises: [
        {
          name: 'Bench Press',
          sets: [
            {
              reps: 8,
              weight_kg: 60,
              duration_seconds: null,
              rest_seconds: 120,
            },
            {
              reps: 8,
              weight_kg: 60,
              duration_seconds: null,
              rest_seconds: null,
            },
          ],
        },
      ],
    });
  });

  it('reports a missing or empty workout without calling Garmin', async () => {
    vi.mocked(getWorkoutPresetById).mockResolvedValue(undefined);
    expect(await pushPresetToGarmin('u', 1)).toEqual({ status: 'not_found' });
    vi.mocked(getWorkoutPresetById).mockResolvedValue({
      name: 'Empty',
      exercises: [],
    });
    expect(await pushPresetToGarmin('u', 1)).toEqual({ status: 'empty' });
    expect(garminConnectService.pushStrengthWorkout).not.toHaveBeenCalled();
  });
});

describe('garmin strength plan push', () => {
  const preset = (
    name: string,
    exercises: unknown[] = [
      {
        exercise_name: 'Squat',
        sets: [{ reps: 5, weight: '100.00', duration: null, rest_time: 180 }],
      },
    ]
  ) => ({ name, exercises });

  // 2026-12-05 is a Saturday. The plan trains Monday (1) and Thursday (4).
  const plan = {
    id: 3,
    schedule_type: 'weekly' as const,
    start_date: '2026-11-01',
    end_date: null,
    assignments: [
      { id: 1, day_of_week: 1, workout_preset_id: 10 },
      { id: 2, day_of_week: 4, workout_preset_id: 10 },
      { id: 3, day_of_week: 4, workout_preset_id: 11 },
      { id: 4, day_of_week: 2, workout_preset_id: null },
    ],
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    vi.mocked(getWorkoutPresetById).mockImplementation(async (id) =>
      String(id) === '10' ? preset('Lower A') : preset('Upper B')
    );
    vi.mocked(garminConnectService.pushStrengthPlan).mockImplementation(
      async (_user, batch) =>
        batch.map((w) => ({
          name: w.name,
          workoutId: w.name,
          replaced: false,
          scheduled: w.dates,
          unmatched: [],
          matches: [],
        }))
    );
  });
  afterEach(() => vi.useRealTimers());

  it('schedules each workout once, on its weekdays for four weeks', async () => {
    vi.mocked(getActiveWorkoutPlanForDate).mockResolvedValue([plan]);
    const result = await pushWorkoutPlanToGarmin('u');
    const sent = vi.mocked(garminConnectService.pushStrengthPlan).mock
      .calls[0][1];
    expect(sent.map((w) => w.name)).toEqual(['Lower A', 'Upper B']);
    expect(sent[0].dates).toEqual([
      '2026-12-07',
      '2026-12-10',
      '2026-12-14',
      '2026-12-17',
      '2026-12-21',
      '2026-12-24',
      '2026-12-28',
      '2026-12-31',
    ]);
    expect(sent[1].dates).toEqual([
      '2026-12-10',
      '2026-12-17',
      '2026-12-24',
      '2026-12-31',
    ]);
    expect(sent[0].exercises[0].sets[0]).toEqual({
      reps: 5,
      weight_kg: 100,
      duration_seconds: null,
      rest_seconds: 180,
    });
    expect(result.status === 'pushed' && result.from).toBe('2026-12-07');
    expect(result.status === 'pushed' && result.to).toBe('2026-12-31');
  });

  it('stops at the plan end day and waits for its start day', async () => {
    vi.mocked(getWorkoutPlanTemplateById).mockResolvedValue({
      ...plan,
      start_date: '2026-12-08',
      end_date: '2026-12-15',
    });
    await pushWorkoutPlanToGarmin('u', 3, 12);
    const sent = vi.mocked(garminConnectService.pushStrengthPlan).mock
      .calls[0][1];
    expect(sent[0].dates).toEqual(['2026-12-10', '2026-12-14']);
  });

  it('refuses a sequential plan and reports a missing one', async () => {
    vi.mocked(getWorkoutPlanTemplateById).mockResolvedValue({
      ...plan,
      schedule_type: 'sequential',
    });
    expect(await pushWorkoutPlanToGarmin('u', 3)).toEqual({
      status: 'unsupported',
    });
    vi.mocked(getWorkoutPlanTemplateById).mockResolvedValue(null);
    expect(await pushWorkoutPlanToGarmin('u', 99)).toEqual({
      status: 'not_found',
    });
    expect(garminConnectService.pushStrengthPlan).not.toHaveBeenCalled();
  });

  it('leaves out a workout with no exercises and says which', async () => {
    vi.mocked(getActiveWorkoutPlanForDate).mockResolvedValue([plan]);
    vi.mocked(getWorkoutPresetById).mockImplementation(async (id) =>
      String(id) === '10' ? preset('Lower A') : preset('Empty day', [])
    );
    const result = await pushWorkoutPlanToGarmin('u');
    expect(result.status === 'pushed' && result.skipped).toEqual(['Empty day']);
  });

  it('says there is no workout when no weekly plan is active', async () => {
    vi.mocked(getActiveWorkoutPlanForDate).mockResolvedValue([
      { ...plan, schedule_type: 'sequential' },
    ]);
    expect(await pushWorkoutPlanToGarmin('u')).toEqual({
      status: 'no_workout',
    });
  });

  it('stops remaining strength-plan batches and reports already-sent workouts if the Garmin link disappears mid-send', async () => {
    // 25 presets across 4 weeks exceeds PLAN_BATCH_WORKOUTS (20), producing 2 batches (20 + 5).
    const multiBatchPlan = {
      id: 9,
      schedule_type: 'weekly' as const,
      start_date: '2026-11-01',
      end_date: null,
      assignments: Array.from({ length: 25 }, (_, i) => ({
        id: i + 1,
        day_of_week: i < 20 ? 1 : 4,
        workout_preset_id: 100 + i,
      })),
    };
    vi.mocked(getWorkoutPlanTemplateById).mockResolvedValue(multiBatchPlan);
    vi.mocked(getWorkoutPresetById).mockImplementation(async (id) =>
      preset(`Preset ${id}`)
    );
    let batchCount = 0;
    vi.mocked(garminConnectService.pushStrengthPlan).mockImplementation(
      async (_user, batch) => {
        batchCount += 1;
        if (batchCount === 2) {
          throw new GarminLinkChangedError('link_removed');
        }
        return batch.map((w) => ({
          name: w.name,
          workoutId: w.name,
          replaced: false,
          scheduled: w.dates,
          unmatched: [],
          matches: [],
        }));
      }
    );

    const result = await pushWorkoutPlanToGarmin('u', 9, 4);
    expect(garminConnectService.pushStrengthPlan).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('pushed');
    if (result.status === 'pushed') {
      expect(result.workouts).toHaveLength(20);
      expect(result.partial).toBe(true);
      expect(result.stoppedReason).toBe('link_removed');
      expect(result.remainingWorkouts).toBe(5);
      // Only Monday dates from batch 1 were sent; Thursday dates from batch 2 are excluded.
      expect(result.from).toBe('2026-12-07');
      expect(result.to).toBe('2026-12-28');
    }
  });

  it('throws when a route-pinned link changes before batch 1 of a strength plan succeeds', async () => {
    const routeSession = {
      pinned: {
        providerId: 'prov-1',
        externalUserId: 'guid-a',
        storedExternalUserId: 'guid-a',
        hasVerifiedExternalUserId: true,
      },
    };
    vi.mocked(getActiveWorkoutPlanForDate).mockResolvedValue([plan]);
    vi.mocked(garminConnectService.pushStrengthPlan).mockRejectedValue(
      new GarminLinkChangedError('link_changed')
    );
    await expect(
      pushWorkoutPlanToGarmin('u', undefined, 4, routeSession)
    ).rejects.toThrow(GarminLinkChangedError);
    expect(garminConnectService.pushStrengthPlan).toHaveBeenCalledWith(
      'u',
      expect.any(Array),
      routeSession
    );
  });
});

describe('remembering what was sent to Garmin', () => {
  const sets = [{ reps: 8, weight: null, duration: null, rest_time: 60 }];
  const exercise = (exercise_id: string, exercise_name: string) => ({
    exercise_id,
    exercise_name,
    sets,
  });
  const push = async (
    exercises: unknown[],
    matches: ({ category: string; exercise: string } | null)[]
  ) => {
    vi.mocked(getWorkoutPresetById).mockResolvedValue({
      name: 'Arms',
      exercises,
    });
    vi.mocked(garminConnectService.pushStrengthWorkout).mockResolvedValue({
      workoutId: 9,
      unmatched: [],
      matches,
    });
    return pushPresetToGarmin('u', 12, '2026-12-05');
  };
  const rope = { category: 'TRICEPS_EXTENSION', exercise: 'ROPE_PRESSDOWN' };
  const fly = { category: 'FLYE', exercise: '' };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('saves each matched exercise under its Garmin code', async () => {
    await push(
      [exercise('a', 'Rope Press-down'), exercise('b', 'Zzz Madeup')],
      [rope, null]
    );
    expect(garminExerciseLinkRepository.saveLinks).toHaveBeenCalledWith(
      'u',
      [{ ...rope, exerciseId: 'a' }],
      []
    );
  });

  it('remembers neither of two exercises that share a code', async () => {
    await push(
      [
        exercise('a', 'Pec Deck'),
        exercise('b', 'Rear Delt Fly'),
        exercise('c', 'Rope Press-down'),
        exercise('a', 'Pec Deck'),
      ],
      [fly, fly, rope, fly]
    );
    expect(garminExerciseLinkRepository.saveLinks).toHaveBeenCalledWith(
      'u',
      [{ ...rope, exerciseId: 'c' }],
      [{ ...fly, exerciseId: 'a' }]
    );
  });

  it('still reports the workout as sent when saving fails', async () => {
    vi.mocked(garminExerciseLinkRepository.saveLinks).mockRejectedValueOnce(
      new Error('db down')
    );
    const result = await push([exercise('a', 'Rope Press-down')], [rope]);
    expect(result.status).toBe('pushed');
  });

  it('saves nothing when an older Garmin service sends no matches', async () => {
    await push([exercise('a', 'Rope Press-down')], []);
    expect(garminExerciseLinkRepository.saveLinks).toHaveBeenCalledWith(
      'u',
      [],
      []
    );
  });

  it('saves the exercises of a sent plan', async () => {
    vi.mocked(getWorkoutPlanTemplateById).mockResolvedValue({
      id: 3,
      schedule_type: 'weekly',
      start_date: null,
      end_date: null,
      assignments: [{ day_of_week: 1, workout_preset_id: 10 }],
    } as unknown as Awaited<ReturnType<typeof getWorkoutPlanTemplateById>>);
    vi.mocked(getWorkoutPresetById).mockResolvedValue({
      name: 'Arms',
      exercises: [exercise('a', 'Rope Press-down')],
    });
    vi.mocked(garminConnectService.pushStrengthPlan).mockResolvedValue([
      {
        name: 'Arms',
        workoutId: 1,
        replaced: false,
        scheduled: [],
        unmatched: [],
        matches: [rope],
      },
    ]);
    await pushWorkoutPlanToGarmin('u', 3, 1);
    expect(garminExerciseLinkRepository.saveLinks).toHaveBeenCalledWith(
      'u',
      [{ ...rope, exerciseId: 'a' }],
      []
    );
  });
});
