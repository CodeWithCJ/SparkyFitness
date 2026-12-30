import { describe, expect, it } from 'vitest';
import {
  ageGradePercent,
  ageGradePercentFrom,
  ageOnDay,
  achievementRules,
  evaluateAchievementBadges,
  raceAgeGrade,
  raceBests,
  raceRecoveryWeeks,
  raceStandardOf,
  splitRaceLog,
  type Race,
} from '@workspace/shared';

const race = (over: Partial<Race>): Race => ({
  id: 'a',
  name: null,
  race_date: '2026-05-01',
  distance_km: 10,
  surface: 'road',
  goal_seconds: null,
  official_seconds: 2700,
  place: null,
  field_size: null,
  category: null,
  notes: null,
  exercise_entry_id: null,
  run: null,
  is_countdown: false,
  ...over,
});

describe('age grade', () => {
  it('grades a race from the log, and says nothing without a result', () => {
    const race = {
      race_date: '2025-06-01',
      distance_km: 10,
      official_seconds: 2640,
      surface: 'road' as const,
    };
    expect(raceAgeGrade(race, '2000-01-01', 'male')).toBe(60);
    expect(raceAgeGrade(race, null, 'male')).toBeNull();
    expect(
      raceAgeGrade({ ...race, official_seconds: null }, '2000-01-01', 'male')
    ).toBeNull();
  });

  it('is the age standard over the time', () => {
    expect(ageGradePercentFrom(900, 0.9, 1250)).toBe(80);
  });

  it('has the mile distances the tables list, not an estimate of them', () => {
    // Authors' standard for a woman of 35 over 10 miles: 2874.5 s.
    expect(
      ageGradePercent({
        sex: 'female',
        dateOfBirth: '1990-01-01',
        raceDate: '2025-06-01',
        distanceKm: 16.093,
        seconds: 28.745,
        surface: 'road',
      })
    ).toBe(10000);
  });

  it('uses the 2025 road tables', () => {
    // Open standards: men 10K 26:24, women marathon 2:09:56.
    const base = {
      dateOfBirth: '2000-01-01',
      raceDate: '2025-06-01',
      surface: 'road' as const,
    };
    expect(
      ageGradePercent({
        ...base,
        sex: 'male',
        distanceKm: 10,
        seconds: 2640,
      })
    ).toBe(60);
    expect(
      ageGradePercent({
        ...base,
        sex: 'female',
        distanceKm: 42.195,
        seconds: 12994,
      })
    ).toBe(60);
  });

  it('uses the age on race day', () => {
    expect(ageOnDay('1976-06-02', '2026-06-01')).toBe(49);
    expect(ageOnDay('1976-06-02', '2026-06-02')).toBe(50);
  });

  it('says nothing about trails, tracks or distances outside the tables', () => {
    const input = {
      sex: 'male' as const,
      dateOfBirth: '1990-01-01',
      raceDate: '2026-01-01',
      distanceKm: 10,
      seconds: 3000,
    };
    expect(ageGradePercent({ ...input, surface: 'trail' })).toBeNull();
    expect(ageGradePercent({ ...input, surface: 'track' })).toBeNull();
    const road = { ...input, surface: 'road' as const };
    expect(ageGradePercent({ ...road, distanceKm: 3 })).toBeNull();
    expect(ageGradePercent({ ...road, distanceKm: 50 })).toBeNull();
    expect(ageGradePercent({ ...road, distanceKm: 7 })).not.toBeNull();
  });
});

describe('race log', () => {
  it('counts a slightly long 10K as a 10K', () => {
    expect(raceStandardOf(10.14)).toBe('10k');
    expect(raceStandardOf(12)).toBeNull();
  });

  it('keeps the fastest official road or track time per distance', () => {
    const bests = raceBests([
      race({ id: 'slow' }),
      race({ id: 'fast', official_seconds: 2600 }),
      race({ id: 'trail', official_seconds: 2000, surface: 'trail' }),
      race({ id: 'none', official_seconds: null }),
    ]);
    expect(bests.map((best) => [best.distance, best.race.id])).toEqual([
      ['10k', 'fast'],
    ]);
  });

  it('splits coming races from past ones by year', () => {
    const log = splitRaceLog(
      [
        race({ id: 'later', race_date: '2027-02-01', official_seconds: null }),
        race({ id: 'today', race_date: '2026-12-30', official_seconds: null }),
        race({ id: 'done', race_date: '2026-03-01' }),
        race({ id: 'old', race_date: '2025-03-01', official_seconds: null }),
      ],
      '2026-12-30'
    );
    expect(log.coming.map((item) => item.id)).toEqual(['today', 'later']);
    expect(log.past.map((group) => group.year)).toEqual(['2026', '2025']);
  });

  it('suggests more easy weeks the longer the race', () => {
    expect([5, 10.14, 21.1, 42.2].map(raceRecoveryWeeks)).toEqual([1, 1, 2, 3]);
  });
});

describe('race badges', () => {
  it('counts finished races and marks the first half and marathon', () => {
    const { earned, progress } = evaluateAchievementBadges({
      facts: new Map(),
      quests: [],
      challengesFinished: [],
      racesFinished: [
        { day: '2026-04-01', distanceKm: 42.2 },
        { day: '2026-03-01', distanceKm: 21.1 },
      ],
      rules: achievementRules(),
    });
    expect(progress.races).toBe(2);
    expect(earned).toEqual([
      { badge: 'races', tier: 1, earnedOn: '2026-03-01' },
      { badge: 'first_half_marathon', tier: 1, earnedOn: '2026-03-01' },
      { badge: 'first_marathon', tier: 1, earnedOn: '2026-04-01' },
    ]);
  });
});
