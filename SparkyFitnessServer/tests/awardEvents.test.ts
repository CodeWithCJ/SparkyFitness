import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import {
  AWARD_EVENTS_FORMAT,
  BUNDLED_AWARD_EVENTS,
  awardEventProgress,
  awardEventSchema,
  isAwardEventOpen,
  readAwardEvents,
  type AchievementDayFacts,
  type AwardEvent,
} from '@workspace/shared';
import achievementRepository from '../models/achievementRepository.js';
import * as settings from '../models/globalSettingsRepository.js';
import { refreshAwardEvents } from '../services/awardEventService.js';

vi.mock('axios');
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/globalSettingsRepository.js', () => ({
  isAchievementsEnabled: vi.fn(),
  isVersionCheckEnabled: vi.fn(),
}));
vi.mock('../models/achievementRepository.js', () => ({
  default: { saveEvents: vi.fn() },
}));

const event: AwardEvent = {
  id: '2030-spring',
  active: true,
  title: 'Spring',
  description: 'Move in spring.',
  starts: '2030-03-04',
  ends: '2030-03-17',
  goal: 'active_days',
  target: 10,
  icon: 'flower',
  color: 'green',
};
const valid = (over: Record<string, unknown>) =>
  awardEventSchema.safeParse({ ...event, ...over }).success;
const facts = (over: Partial<AchievementDayFacts>): AchievementDayFacts => ({
  active: false,
  workouts: 0,
  minutes: 0,
  distanceM: 0,
  steps: 0,
  logged: false,
  sleptEnough: false,
  stepGoalMet: false,
  waterMet: false,
  wellbeing: false,
  records: 0,
  sports: [],
  ...over,
});

describe('award event files', () => {
  it('accepts the events that ship with the release', () => {
    const raw = BUNDLED_AWARD_EVENTS as { events: unknown[] };
    expect(raw.events.length).toBeGreaterThan(0);
    expect(readAwardEvents(raw)).toHaveLength(raw.events.length);
  });

  it('leaves a rest day in every week of a longer event', () => {
    expect(valid({ target: 12 })).toBe(true);
    expect(valid({ target: 13 })).toBe(false);
    // A single week may ask for every day.
    expect(valid({ ends: '2030-03-10', target: 7 })).toBe(true);
    expect(valid({ ends: '2030-03-10', target: 8 })).toBe(false);
  });

  it('refuses goals, dates, sizes and text it should not carry', () => {
    for (const goal of ['weight_lost', 'calorie_deficit', 'fasting_hours'])
      expect(valid({ goal })).toBe(false);
    expect(valid({ ends: '2030-03-03' })).toBe(false);
    expect(valid({ ends: '2030-06-30' })).toBe(false);
    expect(valid({ goal: 'steps', target: 10_000_000 })).toBe(false);
    expect(valid({ title: '<b>Spring</b>' })).toBe(false);
    expect(valid({ title: 'x'.repeat(61) })).toBe(false);
    expect(valid({ id: 'Spring 2030' })).toBe(false);
    expect(valid({ xp: 500 })).toBe(false);
  });

  it('keeps the events it knows when one is from a newer version', () => {
    const list = (events: unknown[], format: number = AWARD_EVENTS_FORMAT) =>
      readAwardEvents({ format, events });
    expect(
      list([event, { ...event, id: 'later', goal: 'laps' }, event])
    ).toEqual([event]);
    expect(list([event], 2)).toBeNull();
    expect(readAwardEvents('<html>')).toBeNull();
  });
});

describe('award event progress', () => {
  it('counts only days inside the event and says when it was reached', () => {
    const days = new Map([
      ['2030-03-03', facts({ workouts: 5 })],
      ['2030-03-05', facts({ workouts: 1 })],
      ['2030-03-04', facts({ workouts: 1 })],
      ['2030-03-18', facts({ workouts: 5 })],
    ]);
    const workouts = { ...event, goal: 'workouts' as const };
    expect(awardEventProgress({ ...workouts, target: 2 }, days)).toEqual({
      progress: 2,
      completedOn: '2030-03-05',
    });
    expect(awardEventProgress({ ...workouts, target: 3 }, days)).toEqual({
      progress: 2,
      completedOn: null,
    });
  });

  it('stays open two days for late syncs, and never when called off', () => {
    expect(isAwardEventOpen(event, '2030-03-03')).toBe(false);
    expect(isAwardEventOpen(event, '2030-03-19')).toBe(true);
    expect(isAwardEventOpen(event, '2030-03-20')).toBe(false);
    expect(isAwardEventOpen({ ...event, active: false }, '2030-03-10')).toBe(
      false
    );
  });
});

describe('refreshAwardEvents', () => {
  const save = vi.mocked(achievementRepository.saveEvents);
  let now = Date.UTC(2030, 0, 1);
  beforeEach(() => {
    vi.clearAllMocks();
    now += 24 * 60 * 60 * 1000;
    vi.mocked(settings.isAchievementsEnabled).mockResolvedValue(true);
    vi.mocked(settings.isVersionCheckEnabled).mockResolvedValue(true);
    vi.mocked(axios.get).mockResolvedValue({
      data: { format: AWARD_EVENTS_FORMAT, events: [event] },
    });
  });

  it('saves the live list, then waits hours before asking again', async () => {
    await refreshAwardEvents(now);
    expect(save).toHaveBeenLastCalledWith([event], true);
    await refreshAwardEvents(now + 60 * 60 * 1000);
    expect(axios.get).toHaveBeenCalledTimes(1);
    await refreshAwardEvents(now + 7 * 60 * 60 * 1000);
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('makes no request while the admin has GitHub checks off', async () => {
    vi.mocked(settings.isVersionCheckEnabled).mockResolvedValue(false);
    await refreshAwardEvents(now);
    expect(axios.get).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.any(Array), false);
  });

  it('uses the shipped list when GitHub fails or answers nonsense', async () => {
    vi.mocked(axios.get).mockRejectedValueOnce(new Error('offline'));
    const bundled = readAwardEvents(BUNDLED_AWARD_EVENTS);
    expect(bundled?.length).toBeGreaterThan(0);
    await refreshAwardEvents(now);
    expect(save.mock.calls).toEqual([[bundled, false]]);
    save.mockClear();
    vi.mocked(axios.get).mockResolvedValueOnce({ data: '<html>' });
    await refreshAwardEvents(now + 2 * 60 * 60 * 1000);
    expect(save.mock.calls).toEqual([[bundled, false]]);
  });

  it('does nothing while Achievements is off', async () => {
    vi.mocked(settings.isAchievementsEnabled).mockResolvedValue(false);
    await refreshAwardEvents(now);
    expect(save).not.toHaveBeenCalled();
  });
});
