import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, findInsights, todayInZone } from '@workspace/shared';
import habitRepository from '../models/habitRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import { loadMetricDays } from '../services/compareService.js';
import { getInsights } from '../services/insightsService.js';

vi.mock('../models/habitRepository.js', () => ({
  default: { getRoutineAnswers: vi.fn() },
}));
vi.mock('../models/preferenceRepository.js', () => ({
  default: { getFeatureChoices: vi.fn() },
}));
vi.mock('../services/compareService.js', () => ({ loadMetricDays: vi.fn() }));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: { resolveZonesForUser: vi.fn().mockResolvedValue({ floors: [] }) },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('@workspace/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@workspace/shared')>();
  return {
    ...actual,
    todayInZone: vi.fn(),
    findInsights: vi.fn(actual.findInsights),
  };
});

const USER = '00000000-0000-4000-a000-000000000001';
const TODAY = '2026-10-21';
const DAY = (back: number) => addDays(TODAY, -back);

const routine = (
  id: string,
  extra: Partial<{ name: string; first_answer_date: string }> = {}
) => ({
  id,
  name: id,
  display_name: null,
  is_routine: true,
  routine_group: null,
  notes: null,
  schedule_type: null,
  schedule_days_of_week: null,
  schedule_interval_days: null,
  schedule_start_date: null,
  reminder_times: null,
  first_answer_date: DAY(5),
  ...extra,
});

const answer = (category_id: string, back: number, value: string) => ({
  category_id,
  entry_date: DAY(back),
  value,
});

const things = () => vi.mocked(findInsights).mock.calls[0]![0].things;
const loadedKeys = () =>
  vi.mocked(loadMetricDays).mock.calls.map((call) => call[1]);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(todayInZone).mockReturnValue(TODAY);
  vi.mocked(loadMetricDays).mockResolvedValue({});
  vi.mocked(preferenceRepository.getFeatureChoices).mockResolvedValue(null);
  vi.mocked(habitRepository.getRoutineAnswers).mockResolvedValue({
    routines: [],
    answers: [],
  });
});

describe('getInsights', () => {
  it('loads each metric once', async () => {
    await getInsights(USER, 'web');
    expect(new Set(loadedKeys()).size).toBe(loadedKeys().length);
    expect(loadedKeys()).toHaveLength(14);
  });

  it('counts a "no" only for a day that was answered or logged', async () => {
    vi.mocked(habitRepository.getRoutineAnswers).mockResolvedValue({
      routines: [routine('stretch'), routine('walk')],
      answers: [
        answer('stretch', 5, 'true'),
        answer('stretch', 4, 'false'),
        // Day 3: only the other routine was logged.
        answer('walk', 3, 'true'),
        // Day 2: nothing logged at all.
        answer('stretch', 1, 'true'),
        // Before stretch's first answer: unknown, not a "no".
        answer('walk', 8, 'true'),
      ],
    });

    await getInsights(USER);

    const stretch = things().find(
      (t) => t.thing.kind === 'routine' && t.thing.id === 'stretch'
    );
    expect(stretch?.values).toEqual({
      [DAY(5)]: 1,
      [DAY(4)]: 0,
      [DAY(3)]: 0,
      [DAY(1)]: 1,
    });
  });

  it('leaves out routines and meditation while their features are off', async () => {
    vi.mocked(preferenceRepository.getFeatureChoices).mockResolvedValue({
      web: { routines: false, mindfulness: false },
    });

    await getInsights(USER, 'web');

    expect(habitRepository.getRoutineAnswers).not.toHaveBeenCalled();
    expect(loadedKeys()).not.toContain('meditated');
  });

  it('includes a feature still on in the other app when no platform is named', async () => {
    vi.mocked(preferenceRepository.getFeatureChoices).mockResolvedValue({
      web: { mindfulness: false },
    });

    await getInsights(USER);

    expect(loadedKeys()).toContain('meditated');
  });
});
