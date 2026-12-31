import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IntervalPlan, RunProgramResponse } from '@workspace/shared';
import reportRepository from '../models/reportRepository.js';
import { getRunProgram } from '../models/runProgramRepository.js';
import { getRunAhead } from '../services/runAheadService.js';

vi.mock('../models/runProgramRepository.js', () => ({
  getRunProgram: vi.fn(),
}));
vi.mock('../models/reportRepository.js', () => ({
  default: { getEntryDays: vi.fn() },
}));
vi.mock('../utils/firstDayOfWeek.js', () => ({
  loadFirstDayOfWeek: vi.fn(async () => 1),
}));

// 2026-10-12 is a Monday; the program runs Tue, Thu and Sat.
const ENTRY = '00000000-0000-4000-b000-000000000001';
const plan = (minutes: number, effort?: 'tempo'): IntervalPlan =>
  ({
    style: 'continuous',
    steps: [
      { kind: 'work', seconds: minutes * 60, ...(effort ? { effort } : {}) },
    ],
  }) as unknown as IntervalPlan;
const program = (overrides: Partial<RunProgramResponse> = {}) =>
  vi.mocked(getRunProgram).mockResolvedValue({
    program_id: 'fiveToTenK',
    enabled: true,
    next_index: 0,
    workouts: [plan(30), plan(30, 'tempo'), plan(75)].map((p) => ({ plan: p })),
    run_days: [2, 4, 6],
    start_date: '2026-10-12',
    end_date: null,
    last_done_date: null,
    completion_log: [],
    ...overrides,
  } as unknown as RunProgramResponse);
const done = (n: number) => ({ index: n, entry_id: ENTRY });

describe('getRunAhead', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(reportRepository.getEntryDays).mockResolvedValue(new Map());
    program();
  });

  it.each([
    ['2026-10-12', null],
    ['2026-10-13', { kind: 'hard', days_ahead: 2 }],
    ['2026-10-14', null],
  ])('on %s, with the program not started, gives %j', async (today, run) => {
    expect(await getRunAhead('owner-1', today)).toEqual(run);
  });

  it('finds the long run tomorrow and today', async () => {
    vi.mocked(reportRepository.getEntryDays).mockResolvedValue(
      new Map([[ENTRY, '2026-10-15']])
    );
    program({
      next_index: 2,
      last_done_date: '2026-10-15',
      completion_log: [done(1)] as RunProgramResponse['completion_log'],
    });
    expect(await getRunAhead('owner-1', '2026-10-16')).toEqual({
      kind: 'long',
      days_ahead: 1,
    });
    expect(await getRunAhead('owner-1', '2026-10-17')).toEqual({
      kind: 'long',
      days_ahead: 0,
    });
  });

  it('says nothing once the long run is done', async () => {
    vi.mocked(reportRepository.getEntryDays).mockResolvedValue(
      new Map([[ENTRY, '2026-10-17']])
    );
    program({
      next_index: 3,
      last_done_date: '2026-10-17',
      completion_log: [done(2)] as RunProgramResponse['completion_log'],
    });
    expect(await getRunAhead('owner-1', '2026-10-17')).toBeNull();
  });

  it('says nothing when the program has no run days', async () => {
    program({ run_days: [], next_index: 2 });
    expect(await getRunAhead('owner-1', '2026-10-13')).toBeNull();
  });

  it('says nothing without a program, or with it switched off', async () => {
    program({ enabled: false });
    expect(await getRunAhead('owner-1', '2026-10-13')).toBeNull();
    vi.mocked(getRunProgram).mockResolvedValue(null);
    expect(await getRunAhead('owner-1', '2026-10-13')).toBeNull();
  });
});
