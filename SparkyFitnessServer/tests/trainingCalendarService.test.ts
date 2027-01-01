import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCalendarEntries: vi.fn(),
  getEntryDays: vi.fn(),
  getPlanAssignmentsLoggedOn: vi.fn(),
  getTrainingLoadSessions: vi.fn(),
  getPlanTemplatesForCalendar: vi.fn(),
  getActiveWorkoutPlanForDate: vi.fn(),
  getUserPreferences: vi.fn(),
  getRunProgram: vi.fn(),
  resolveZonesForUser: vi.fn(),
  getDailyWalkingLoads: vi.fn(),
}));

vi.mock('../models/trainingBreakRepository.js', () => ({
  listTrainingBreaks: async () => [],
}));
vi.mock('../models/reportRepository.js', () => ({
  default: {
    getCalendarEntries: mocks.getCalendarEntries,
    getEntryDays: mocks.getEntryDays,
    getPlanAssignmentsLoggedOn: mocks.getPlanAssignmentsLoggedOn,
    getTrainingLoadSessions: mocks.getTrainingLoadSessions,
  },
}));
vi.mock('../models/workoutPlanTemplateRepository.js', () => ({
  default: {
    getPlanTemplatesForCalendar: mocks.getPlanTemplatesForCalendar,
    getActiveWorkoutPlanForDate: mocks.getActiveWorkoutPlanForDate,
  },
}));
vi.mock('../models/preferenceRepository.js', () => ({
  default: { getUserPreferences: mocks.getUserPreferences },
}));
vi.mock('../models/runProgramRepository.js', () => ({
  getRunProgram: mocks.getRunProgram,
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: { resolveZonesForUser: mocks.resolveZonesForUser },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/walkingLoadService.js', () => ({
  getDailyWalkingLoads: mocks.getDailyWalkingLoads,
}));
vi.mock('@workspace/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@workspace/shared')>()),
  todayInZone: () => '2026-10-14',
}));

import { getTrainingCalendar } from '../services/trainingCalendarService.js';

const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const run = {
  id: ENTRY_ID,
  day: '2026-10-12',
  exerciseName: 'Run',
  category: 'Cardio',
  notes: null,
  providerName: null,
  detailData: null,
  exerciseSourceId: null,
  durationMinutes: 30,
  distanceKm: 5,
  avgHeartRate: null,
  presetEntryId: null,
  presetName: null,
  workoutPlanAssignmentId: null,
};
const inDays = (start: string, end: string) =>
  [run].filter((row) => row.day >= start && row.day <= end);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUserPreferences.mockResolvedValue({ first_day_of_week: 1 });
  mocks.resolveZonesForUser.mockResolvedValue({
    floors: [95, 114, 133, 152, 171],
  });
  mocks.getTrainingLoadSessions.mockResolvedValue([]);
  mocks.getDailyWalkingLoads.mockResolvedValue([]);
  mocks.getPlanTemplatesForCalendar.mockResolvedValue([]);
  mocks.getEntryDays.mockResolvedValue(new Map([[ENTRY_ID, '2026-10-12']]));
  mocks.getPlanAssignmentsLoggedOn.mockResolvedValue([]);
  mocks.getCalendarEntries.mockImplementation(
    async (_user: string, start: string, end: string) => inDays(start, end)
  );
  // Runs on Friday and Monday since 9 October; workout 3 was done on the 12th.
  mocks.getRunProgram.mockResolvedValue({
    program_id: 'beginner5k',
    enabled: true,
    next_index: 3,
    run_days: [1, 5],
    start_date: '2026-10-09',
    end_date: null,
    last_done_date: '2026-10-12',
    completion_log: [{ index: 2, entry_id: ENTRY_ID }],
    workouts: Array.from({ length: 10 }, () => ({
      plan: { steps: [{ seconds: 1800 }] },
    })),
  });
});

const statusOn = (
  planned: { day: string; status: string }[],
  day: string
): string | undefined => planned.find((item) => item.day === day)?.status;

describe('getTrainingCalendar boundaries', () => {
  it('gives the same day the same status whatever range is asked for', async () => {
    const narrow = await getTrainingCalendar(
      'u',
      'u',
      '2026-10-09',
      '2026-10-11'
    );
    const wide = await getTrainingCalendar(
      'u',
      'u',
      '2026-10-09',
      '2026-10-12'
    );
    // The completion of the 12th is one day past the narrow range, yet it
    // claims the 12th in both, so the 9th stays missed in both.
    expect(statusOn(narrow.planned, '2026-10-09')).toBe('missed');
    expect(statusOn(wide.planned, '2026-10-09')).toBe('missed');
    expect(statusOn(wide.planned, '2026-10-12')).toBe('done');
    for (const day of ['2026-10-09', '2026-10-10', '2026-10-11']) {
      expect(narrow.planned.filter((p) => p.day === day)).toEqual(
        wide.planned.filter((p) => p.day === day)
      );
    }
  });

  it('shows only what falls inside the requested range', async () => {
    const narrow = await getTrainingCalendar(
      'u',
      'u',
      '2026-10-09',
      '2026-10-11'
    );
    expect(narrow.planned.every((p) => p.day <= '2026-10-11')).toBe(true);
    expect(narrow.completed).toEqual([]);
    expect(narrow.weeks.reduce((n, w) => n + w.completedSessions, 0)).toBe(0);
  });

  it('counts walking outside workouts in the form, as the Reports form does', async () => {
    mocks.getDailyWalkingLoads.mockResolvedValue([
      { day: '2026-10-14', load: 200 },
    ]);
    const calendar = await getTrainingCalendar(
      'u',
      'u',
      '2026-10-09',
      '2026-10-14'
    );
    const [, start, end, timezone] = mocks.getDailyWalkingLoads.mock.calls[0]!;
    expect([start, end, timezone]).toEqual(['2026-04-24', '2026-10-14', 'UTC']);
    expect(calendar.fitnessFatigue.today?.load).toBe(200);
  });
});

describe('rotating plans on the calendar', () => {
  const assignment = (id: number, session: number) => ({
    id,
    day_of_week: null,
    session_index: session,
    session_name: `Session ${session}`,
    name: 'Full body',
    modality: null,
    is_preset: true,
    minutes: null,
  });
  const plan = (training_days: number[]) => ({
    id: 7,
    plan_name: 'Full body',
    schedule_type: 'sequential',
    training_days,
    start_day: '2026-10-01',
    end_day: null,
    assignments: [assignment(1, 1), assignment(2, 2)],
  });
  const lifted = (day: string, assignmentId: number) => ({
    ...run,
    id: '22222222-2222-4222-8222-222222222222',
    day,
    exerciseName: 'Squat',
    category: 'Strength',
    distanceKm: null,
    workoutPlanAssignmentId: assignmentId,
  });
  const planDays = async (start: string, end: string) => {
    const calendar = await getTrainingCalendar('u', 'u', start, end);
    return calendar.planned.map((p) => [p.day, p.label, p.status]);
  };
  const setUp = (
    trainingDays: number[],
    nextId: number,
    rows: ReturnType<typeof lifted>[] = []
  ) => {
    mocks.getRunProgram.mockResolvedValue(null);
    mocks.getPlanTemplatesForCalendar.mockResolvedValue([plan(trainingDays)]);
    mocks.getActiveWorkoutPlanForDate.mockResolvedValue([
      { id: 7, next_assignments: [{ id: nextId }] },
    ]);
    mocks.getCalendarEntries.mockImplementation(
      async (_user: string, start: string, end: string) =>
        rows.filter((row) => row.day >= start && row.day <= end)
    );
  };

  it('lays the coming sessions onto the training days', async () => {
    setUp([1, 3, 5], 2);
    const days = await planDays('2026-10-12', '2026-10-19');
    expect(days.map(([day]) => day)).toEqual([
      '2026-10-14',
      '2026-10-16',
      '2026-10-19',
    ]);
    // Session 2 is due, then 1, then 2 again; a later range agrees.
    expect(days[0]![1]).toBe(days[2]![1]);
    expect(days[0]![1]).not.toBe(days[1]![1]);
    expect(await planDays('2026-10-19', '2026-10-19')).toEqual([days[2]]);
  });

  it('shows a session done today as done and moves on to the next training day', async () => {
    setUp([1, 3, 5], 2, [lifted('2026-10-14', 1)]);
    const days = await planDays('2026-10-14', '2026-10-16');
    expect(days.map(([day, , status]) => [day, status])).toEqual([
      ['2026-10-14', 'done'],
      ['2026-10-16', 'upcoming'],
    ]);
  });

  it('shows only the next session, today, when no training days are set', async () => {
    setUp([], 2);
    expect(
      (await planDays('2026-10-12', '2026-10-31')).map(([day]) => day)
    ).toEqual(['2026-10-14']);
    expect(await planDays('2026-10-19', '2026-10-25')).toEqual([]);
  });
});

describe('clashes on the calendar', () => {
  // Heavy legs on Friday 16 October, the only (long) run on Saturday 17.
  const heavyLegs = {
    id: 8,
    plan_name: 'Legs',
    schedule_type: 'weekly',
    training_days: [],
    start_day: '2026-10-01',
    end_day: null,
    assignments: [
      {
        id: 1,
        day_of_week: 5,
        session_index: null,
        session_name: null,
        name: 'Leg day',
        modality: null,
        is_preset: true,
        minutes: null,
        exercises: [
          {
            primary_muscles: ['quadriceps'],
            secondary_muscles: [],
            set_types: Array.from({ length: 6 }, () => 'normal'),
          },
        ],
      },
    ],
  };
  const longRunProgram = {
    program_id: 'fiveToTenK',
    enabled: true,
    next_index: 0,
    run_days: [6],
    start_date: '2026-10-09',
    end_date: null,
    last_done_date: null,
    completion_log: [],
    workouts: Array.from({ length: 10 }, () => ({
      plan: { steps: [{ seconds: 75 * 60 }] },
    })),
  };
  beforeEach(() => {
    mocks.getPlanTemplatesForCalendar.mockResolvedValue([heavyLegs]);
    mocks.getRunProgram.mockResolvedValue(longRunProgram);
  });
  const conflictsIn = async (start: string, end: string) =>
    (await getTrainingCalendar('u', 'u', start, end)).conflicts;

  it('reports a leg day before the long run, the same for any range', async () => {
    const [clash] = (await conflictsIn('2026-10-12', '2026-10-18'))!;
    expect(clash).toMatchObject({
      kind: 'legsBeforeLongRun',
      day: '2026-10-16',
      days: ['2026-10-16', '2026-10-17'],
    });
    // Either day alone still shows it, though the other is outside the range.
    expect(await conflictsIn('2026-10-16', '2026-10-16')).toEqual([clash]);
    expect(await conflictsIn('2026-10-17', '2026-10-17')).toEqual([clash]);
    expect(await conflictsIn('2026-10-13', '2026-10-15')).toEqual([]);
  });

  it('reports no running clash to someone who cannot read the run program', async () => {
    mocks.getRunProgram.mockResolvedValue(null);
    expect(await conflictsIn('2026-10-12', '2026-10-18')).toEqual([]);
  });
});
