import { describe, expect, it } from 'vitest';
import {
  allDayActivityLoad,
  allDayHeartRateLoad,
  BRISK_WALK_STEPS_PER_MINUTE,
  LIGHT_WALK_STEPS_PER_MINUTE,
  STRAIN_ALL_DAY_MAX_SHARE,
  computeDayStrain,
  muscularLoad,
  percentMaxFloors,
  sessionLoad,
  sessionLoadParts,
  setEffortRpe,
  strainAnchor,
  strainScore,
  STRAIN_ANCHOR_FLOOR,
  STRAIN_DEFAULT_ANCHOR,
} from '@workspace/shared';

const floors = percentMaxFloors(190);

describe('muscularLoad', () => {
  it('uses the mean recorded effort: RIR wins over RPE, warm-ups are skipped', () => {
    const result = muscularLoad(
      [
        { set_type: 'warmup', reps: 10, rpe: 3 },
        { reps: 5, rir: 2 },
        { reps: 5, rpe: 9 },
      ],
      40
    );
    // efforts 8 and 9 -> 8.5; 8.5 x 40 min x 0.5
    expect(result?.effort).toBe(8.5);
    expect(result?.effortSource).toBe('recorded');
    expect(result?.workingSets).toBe(2);
    expect(result?.load).toBe(170);
  });

  it('assumes a hard set and says so when no effort was recorded', () => {
    const result = muscularLoad([{ reps: 8 }, { reps: 8 }], 30);
    expect(result?.effortSource).toBe('assumed');
    expect(result?.load).toBe(120);
  });

  it('is null without working sets or minutes', () => {
    expect(muscularLoad([], 30)).toBeNull();
    expect(muscularLoad([{ set_type: 'warmup', reps: 5 }], 30)).toBeNull();
    expect(muscularLoad([{ reps: 5 }], 0)).toBeNull();
    expect(muscularLoad(null, 30)).toBeNull();
  });

  it('reads effort from RIR 0 to 10 and RPE 1 to 10 only', () => {
    expect(setEffortRpe({ rir: 0 })).toBe(10);
    expect(setEffortRpe({ rpe: 7.5 })).toBe(7.5);
    expect(setEffortRpe({ rpe: 0 })).toBeNull();
    expect(setEffortRpe({})).toBeNull();
  });
});

describe('sessionLoad with a muscular part', () => {
  const base = { durationMinutes: 40, avgHeartRate: null, zoneSeconds: null };

  it('counts the sets instead of the flat minutes x 2 when there is no heart rate', () => {
    expect(sessionLoad({ ...base, muscularLoad: 170 }, floors)).toBe(170);
    expect(sessionLoad(base, floors)).toBe(80);
  });

  it('keeps the heart rate path when it says more than the sets', () => {
    // 40 min at 150 bpm is far above 20 points of lifting.
    const withHr = sessionLoad(
      { ...base, avgHeartRate: 150, muscularLoad: 20 },
      floors
    );
    expect(withHr).toBeGreaterThan(20);
    expect(
      sessionLoadParts({ ...base, avgHeartRate: 150, muscularLoad: 20 }, floors)
        .muscular
    ).toBe(0);
  });

  it('counts the sets when a quiet watch under-reads a lifting session', () => {
    // A leg day held in zone 1: 10 min of zone 1 is 10 points, 8 x 10 x 0.5 = 40.
    const parts = sessionLoadParts(
      {
        durationMinutes: 10,
        avgHeartRate: 100,
        zoneSeconds: [{ zoneIndex: 1, seconds: 600 }],
        muscularLoad: 40,
      },
      floors
    );
    expect(parts).toEqual({ load: 40, muscular: 40 });
  });
});

describe('allDayHeartRateLoad', () => {
  const at = (minute: number, bpm: number) => ({
    t: new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString(),
    bpm,
  });

  it('counts only zone 2 and above', () => {
    // zone 1 (about 100 bpm at max 190) for 10 minutes, then zone 3 for 10
    const samples = [
      at(0, 100),
      at(5, 100),
      at(10, 125),
      at(15, 125),
      at(20, 60),
    ];
    const load = allDayHeartRateLoad(samples, floors);
    expect(load).toBeGreaterThan(0);
    expect(
      allDayHeartRateLoad([at(0, 100), at(5, 100), at(10, 60)], floors)
    ).toBe(0);
  });

  it('leaves out samples inside a workout window', () => {
    const samples = [at(0, 150), at(5, 150), at(10, 150), at(15, 60)];
    const start = Date.parse(samples[0]!.t) - 1;
    const end = Date.parse(samples[3]!.t) + 1;
    expect(
      allDayHeartRateLoad(samples, floors, [{ startMs: start, endMs: end }])
    ).toBe(0);
  });
});

describe('allDayActivityLoad', () => {
  const minute = (m: number) =>
    new Date(Date.UTC(2026, 0, 1, 10, m)).toISOString();
  const hr = (m: number, bpm: number) => ({ t: minute(m), bpm });
  const walk = (m: number, steps: number, seconds = 60) => ({
    t: minute(m),
    steps,
    seconds,
  });

  it('matches the heart rate load when there are no steps', () => {
    const samples = [hr(0, 100), hr(5, 125), hr(10, 125), hr(15, 60)];
    const { load, briskWalkingMinutes } = allDayActivityLoad(
      samples,
      [],
      floors
    );
    expect(load).toBeCloseTo(allDayHeartRateLoad(samples, floors), 5);
    expect(briskWalkingMinutes).toBe(0);
  });

  it('credits brisk walking minutes as zone 2 when heart rate stays in zone 1', () => {
    // 100 bpm is zone 1 at max 190; 30 minutes at 110 steps a minute.
    const heart = Array.from({ length: 31 }, (_, m) => hr(m, 100));
    const steps = Array.from({ length: 30 }, (_, m) => walk(m, 110));
    expect(allDayHeartRateLoad(heart, floors)).toBe(0);
    const result = allDayActivityLoad(heart, steps, floors);
    expect(result.briskWalkingMinutes).toBe(30);
    expect(result.load).toBeCloseTo(60, 5);
    expect(result.walkingLoad).toBeCloseTo(60, 5);
    expect(result.heartRateLoad).toBe(0);
  });

  it('counts slower walking like zone 1, one point per 100 steps', () => {
    const steps = Array.from({ length: 30 }, (_, m) =>
      walk(m, BRISK_WALK_STEPS_PER_MINUTE - 1)
    );
    const result = allDayActivityLoad([], steps, floors);
    expect(result.load).toBeCloseTo(30 * 0.99, 5);
    expect(result.walkingLoad).toBeCloseTo(30 * 0.99, 5);
    expect(result.briskWalkingMinutes).toBe(0);
    expect(result.lightWalkingMinutes).toBe(30);
  });

  it('ignores moving about below the light walking floor', () => {
    const steps = Array.from({ length: 30 }, (_, m) =>
      walk(m, LIGHT_WALK_STEPS_PER_MINUTE - 1)
    );
    expect(allDayActivityLoad([], steps, floors)).toEqual({
      load: 0,
      walkingLoad: 0,
      heartRateLoad: 0,
      briskWalkingMinutes: 0,
      lightWalkingMinutes: 0,
    });
  });

  it('splits a minute into walking and the heart rate above it', () => {
    // Zone 2 heart rate (125 bpm at max 190) for 10 minutes of slow walking.
    const heart = Array.from({ length: 11 }, (_, m) => hr(m, 125));
    const steps = Array.from({ length: 10 }, (_, m) => walk(m, 70));
    const result = allDayActivityLoad(heart, steps, floors);
    expect(result.load).toBeCloseTo(20, 5);
    expect(result.walkingLoad).toBeCloseTo(7, 5);
    expect(result.heartRateLoad).toBeCloseTo(13, 5);
  });

  it('never counts a minute twice: the larger of heart rate and walking wins', () => {
    // Zone 3 heart rate (140 bpm at max 190) during the same brisk walk.
    const heart = Array.from({ length: 11 }, (_, m) => hr(m, 140));
    const steps = Array.from({ length: 10 }, (_, m) => walk(m, 120));
    const both = allDayActivityLoad(heart, steps, floors);
    const heartOnly = allDayActivityLoad(heart, [], floors);
    expect(both.load).toBeCloseTo(heartOnly.load, 5);
    expect(both.load).toBeCloseTo(30, 5);
  });

  it('spreads a 15-minute block over its minutes', () => {
    const result = allDayActivityLoad([], [walk(0, 1650, 900)], floors);
    expect(result.briskWalkingMinutes).toBe(15);
    expect(result.load).toBeCloseTo(30, 5);
    const slow = allDayActivityLoad([], [walk(0, 1200, 900)], floors);
    // 80 steps a minute: light walking, 0.8 points a minute.
    expect(slow.lightWalkingMinutes).toBe(15);
    expect(slow.load).toBeCloseTo(12, 5);
    expect(slow.walkingLoad).toBeCloseTo(12, 5);
  });

  it('leaves out walking inside a workout window', () => {
    const steps = Array.from({ length: 10 }, (_, m) => walk(m, 130));
    const startMs = Date.parse(minute(0));
    const endMs = Date.parse(minute(5));
    const result = allDayActivityLoad([], steps, floors, [{ startMs, endMs }]);
    // The window is half-open: minutes 0 to 4 are inside, 5 to 9 count.
    expect(result.briskWalkingMinutes).toBe(5);
  });

  it('counts only the part of a block outside a workout that starts inside it', () => {
    const steps = [walk(0, 1950, 900)];
    const startMs = Date.parse(minute(5));
    const endMs = Date.parse(minute(10));
    const result = allDayActivityLoad([], steps, floors, [{ startMs, endMs }]);
    expect(result.briskWalkingMinutes).toBe(10);
  });

  it('clips a slice that a workout cuts partway', () => {
    const steps = [walk(0, 1950, 900)];
    const startMs = Date.parse(minute(0)) + 10_000;
    const endMs = Date.parse(minute(15)) - 20_000;
    const result = allDayActivityLoad([], steps, floors, [{ startMs, endMs }]);
    expect(result.walkingLoad).toBeCloseTo(1, 5);
  });

  it('keeps the light credit of a minute shared with brisk walking', () => {
    const steps = [
      { t: minute(0), steps: 60, seconds: 30 },
      {
        t: new Date(Date.parse(minute(0)) + 30_000).toISOString(),
        steps: 30,
        seconds: 30,
      },
    ];
    expect(allDayActivityLoad([], steps, floors).walkingLoad).toBeCloseTo(
      1.3,
      5
    );
  });

  it('keeps the cadence class of an interval split at exactly 40 a minute', () => {
    const third = 600 * (660 / 900);
    const result = allDayActivityLoad(
      [],
      [{ t: minute(0), steps: third, seconds: 660 }],
      floors
    );
    expect(result.lightWalkingMinutes).toBe(11);
  });

  it('totals light walking from duration, not from minutes touched', () => {
    const at30 = Array.from({ length: 15 }, (_, m) => ({
      t: new Date(Date.UTC(2026, 0, 1, 10, m, 30)).toISOString(),
      steps: 80,
      seconds: 60,
    }));
    expect(allDayActivityLoad([], at30, floors).lightWalkingMinutes).toBe(15);
  });
});

describe('strain score', () => {
  it('is 0 for no load and reaches 100 at the anchor, never above', () => {
    expect(strainScore(0, 200)).toBe(0);
    expect(strainScore(200, 200)).toBe(100);
    expect(strainScore(5000, 200)).toBe(100);
  });

  it('reads a day at half your hardest as moderate, not hard', () => {
    const half = strainScore(150, 300);
    expect(half).toBeGreaterThan(55);
    expect(half).toBeLessThan(75);
    expect(strainScore(75, 300)).toBeGreaterThan(30);
    expect(strainScore(75, 300)).toBeLessThan(55);
  });

  it('rises more slowly near the top', () => {
    const low = strainScore(100, 400) - strainScore(50, 400);
    const high = strainScore(400, 400) - strainScore(350, 400);
    expect(low).toBeGreaterThan(high);
  });

  it('anchors on the 95th percentile with a floor, and learns first', () => {
    expect(strainAnchor([100, 200]).learning).toBe(true);
    expect(strainAnchor([100, 200]).anchor).toBe(STRAIN_DEFAULT_ANCHOR);
    const light = Array.from({ length: 20 }, () => 20);
    expect(strainAnchor(light)).toEqual({
      anchor: STRAIN_ANCHOR_FLOOR,
      learning: false,
    });
    const days = Array.from({ length: 40 }, (_, i) => 100 + i * 10);
    expect(strainAnchor(days).anchor).toBeGreaterThan(450);
  });
});

describe('computeDayStrain', () => {
  const history = Array.from({ length: 30 }, () => 200);

  it('is noData without any data and not zero', () => {
    const result = computeDayStrain({
      workoutLoad: 0,
      muscularLoad: 0,
      allDayLoad: 0,
      history,
      hasData: false,
    });
    expect(result.score).toBeNull();
    expect(result.status).toBe('noData');
  });

  it('splits cardio, muscular and all-day load for the breakdown', () => {
    const result = computeDayStrain({
      workoutLoad: 150,
      muscularLoad: 100,
      allDayLoad: 30,
      history,
      hasData: true,
      effortAssumed: true,
    });
    expect(result.components).toEqual({
      cardio: 50,
      muscular: 100,
      allDay: 30,
    });
    expect(result.raw).toBe(180);
    expect(result.status).toBe('ok');
    expect(result.effortAssumed).toBe(true);
    expect(result.score).toBeGreaterThan(80);
  });

  it('caps heart rate beyond walking, never walking itself', () => {
    // Anchor 200: heart rate beyond walking adds at most 30.
    const walking = computeDayStrain({
      workoutLoad: 0,
      muscularLoad: 0,
      allDayLoad: 0,
      walkingLoad: 120,
      lightWalkingMinutes: 120,
      history,
      hasData: true,
    });
    expect(walking.components.allDay).toBe(120);
    expect(walking.lightWalkingMinutes).toBe(120);
    expect(walking.score).toBeGreaterThan(70);
    const both = computeDayStrain({
      workoutLoad: 0,
      muscularLoad: 0,
      allDayLoad: 80,
      walkingLoad: 50,
      history,
      hasData: true,
    });
    expect(both.components.allDay).toBe(200 * STRAIN_ALL_DAY_MAX_SHARE + 50);
  });

  it('marks a short history as learning', () => {
    const result = computeDayStrain({
      workoutLoad: 100,
      muscularLoad: 0,
      allDayLoad: 0,
      history: [100],
      hasData: true,
    });
    expect(result.status).toBe('learning');
  });
});

describe('caps and parts', () => {
  it('counts a forgotten-stop lifting entry as at most 600 minutes', () => {
    const sets = [{ reps: 5, rpe: 8 }];
    expect(muscularLoad(sets, 720)?.load).toBe(muscularLoad(sets, 600)?.load);
  });

  it('lets all-day heart rate add at most 15% of your anchor', () => {
    const history = Array.from({ length: 30 }, () => 200);
    const capped = computeDayStrain({
      workoutLoad: 0,
      muscularLoad: 0,
      allDayLoad: 500,
      history,
      hasData: true,
    });
    expect(capped.components.allDay).toBe(30);
    expect(capped.score).toBeLessThan(35);
    const small = computeDayStrain({
      workoutLoad: 0,
      muscularLoad: 0,
      allDayLoad: 20,
      history,
      hasData: true,
    });
    expect(small.components.allDay).toBe(20);
  });

  it('says how much of a session came from lifting sets', () => {
    const base = { durationMinutes: 40, avgHeartRate: null, zoneSeconds: null };
    expect(sessionLoadParts({ ...base, muscularLoad: 170 }, floors)).toEqual({
      load: 170,
      muscular: 170,
    });
    expect(sessionLoadParts(base, floors)).toEqual({ load: 80, muscular: 0 });
    const hrWins = sessionLoadParts(
      { ...base, avgHeartRate: 150, muscularLoad: 20 },
      floors
    );
    expect(hrWins.muscular).toBe(0);
    const setsWin = sessionLoadParts(
      { ...base, avgHeartRate: 150, muscularLoad: 170 },
      floors
    );
    expect(setsWin).toEqual({ load: 170, muscular: 170 });
  });
});
