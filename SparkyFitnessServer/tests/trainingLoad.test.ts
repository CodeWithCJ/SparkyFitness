import { describe, expect, it } from 'vitest';
import {
  ACTIVE_WALKING_DAY_LOAD,
  allDayActivityLoad,
  computeFitnessFatigue,
  computeTrainingLoad,
  CURVE_DAYS,
  dayWalkingLoad,
  percentMaxFloors,
  sessionLoad,
} from '@workspace/shared';

const TODAY = '2026-10-13';
const run = (day: string, minutes: number, hr: number | null = null) => ({
  day,
  durationMinutes: minutes,
  avgHeartRate: hr,
});

const FLOORS_190 = percentMaxFloors(190);

describe('sessionLoad', () => {
  it('weights minutes by how hard the heart worked', () => {
    expect(
      sessionLoad({ durationMinutes: 30, avgHeartRate: 100 }, FLOORS_190)
    ).toBe(30);
    expect(
      sessionLoad({ durationMinutes: 30, avgHeartRate: 150 }, FLOORS_190)
    ).toBe(90);
    expect(
      sessionLoad({ durationMinutes: 30, avgHeartRate: 185 }, FLOORS_190)
    ).toBe(150);
  });

  it('weights recorded zone time before the average heart rate', () => {
    expect(
      sessionLoad(
        {
          durationMinutes: 60,
          avgHeartRate: 113.3,
          zoneSeconds: [
            { zoneIndex: 1, seconds: 3000 },
            { zoneIndex: 5, seconds: 600 },
          ],
        },
        FLOORS_190
      )
    ).toBe(100);
  });

  it('falls back to the average heart rate without recorded zones', () => {
    expect(
      sessionLoad(
        { durationMinutes: 60, avgHeartRate: 113.3, zoneSeconds: [] },
        FLOORS_190
      )
    ).toBe(60);
  });

  it('counts a session with no heart rate as moderate', () => {
    expect(
      sessionLoad({ durationMinutes: 30, avgHeartRate: null }, FLOORS_190)
    ).toBe(60);
  });

  it('caps a forgotten stop and ignores negative time', () => {
    expect(
      sessionLoad({ durationMinutes: 5000, avgHeartRate: null }, FLOORS_190)
    ).toBe(1200);
    expect(
      sessionLoad({ durationMinutes: -5, avgHeartRate: null }, FLOORS_190)
    ).toBe(0);
  });
});

describe('computeTrainingLoad', () => {
  it('says there is no data without sessions', () => {
    const load = computeTrainingLoad([], TODAY);
    expect(load.status).toBe('noData');
    expect(load.ratio).toBeNull();
    expect(load.weeks).toHaveLength(4);
  });

  it('is still learning in the first three weeks', () => {
    const load = computeTrainingLoad([run('2026-10-08', 30)], TODAY);
    expect(load.status).toBe('learning');
  });

  it('calls an even month steady', () => {
    const sessions = [
      run('2026-09-20', 30),
      run('2026-09-27', 30),
      run('2026-10-04', 30),
      run('2026-10-11', 30),
    ];
    const load = computeTrainingLoad(sessions, TODAY);
    expect(load.weeks.map((w) => w.load)).toEqual([60, 60, 60, 60]);
    expect(load.ratio).toBe(1);
    expect(load.status).toBe('steady');
  });

  it('flags a spike and advises rest after back-to-back days', () => {
    const sessions = [
      run('2026-09-20', 30),
      run('2026-10-12', 90),
      run('2026-10-13', 90),
    ];
    const load = computeTrainingLoad(sessions, TODAY);
    expect(load.acute).toBe(360);
    expect(load.status).toBe('spike');
    expect(load.recovery).toBe('takeRest');
    expect(load.restDays).toBe(0);
  });

  it('calls a quiet week low and ready after a couple of rest days', () => {
    const sessions = [
      run('2026-09-16', 60),
      run('2026-09-23', 60),
      run('2026-09-30', 60),
      run('2026-10-05', 20),
    ];
    const load = computeTrainingLoad(sessions, TODAY);
    expect(load.status).toBe('low');
    expect(load.restDays).toBe(8);
    expect(load.recovery).toBe('ready');
  });

  it('ignores sessions outside the four weeks and in the future', () => {
    const load = computeTrainingLoad(
      [run('2026-08-01', 60), run('2026-10-20', 60)],
      TODAY
    );
    expect(load.status).toBe('noData');
  });
});

describe('computeTrainingLoad with walking', () => {
  const steadyMonth = [
    run('2026-09-20', 30),
    run('2026-09-27', 30),
    run('2026-10-04', 30),
    run('2026-10-11', 30),
  ];

  it('adds each day of walking to its week and says how much of this week was walking', () => {
    const load = computeTrainingLoad(steadyMonth, TODAY, FLOORS_190, [
      { day: '2026-09-21', load: 40 },
      { day: '2026-10-12', load: 220 },
      { day: '2026-10-13', load: 130 },
    ]);
    expect(load.weeks.map((w) => w.load)).toEqual([100, 60, 60, 410]);
    expect(load.acute).toBe(410);
    expect(load.acuteWalking).toBe(350);
    // A big walking week reads well above the usual, with no workout added.
    expect(load.status).toBe('spike');
    expect(load.recovery).toBe('takeRest');
  });

  it('counts a walking-only history, with no workout logged', () => {
    const walking = Array.from({ length: 28 }, (_, i) => ({
      day: `2026-09-${String(16 + i).padStart(2, '0')}`,
      load: 50,
    })).filter((w) => w.day <= '2026-09-30');
    const october = Array.from({ length: 13 }, (_, i) => ({
      day: `2026-10-${String(1 + i).padStart(2, '0')}`,
      load: 50,
    }));
    const load = computeTrainingLoad([], TODAY, FLOORS_190, [
      ...walking,
      ...october,
    ]);
    expect(load.status).toBe('steady');
    expect(load.acute).toBe(350);
  });

  it('keeps an ordinary day of moving about the house a rest day', () => {
    const load = computeTrainingLoad(steadyMonth, TODAY, FLOORS_190, [
      { day: '2026-10-13', load: ACTIVE_WALKING_DAY_LOAD - 1 },
    ]);
    expect(load.restDays).toBe(2);
    const active = computeTrainingLoad(steadyMonth, TODAY, FLOORS_190, [
      { day: '2026-10-13', load: ACTIVE_WALKING_DAY_LOAD },
    ]);
    expect(active.restDays).toBe(0);
  });

  it('ignores walking outside the window and loads that are not numbers', () => {
    const load = computeTrainingLoad(steadyMonth, TODAY, FLOORS_190, [
      { day: '2026-09-01', load: 500 },
      { day: '2026-10-14', load: 500 },
      { day: '2026-10-12', load: Number.NaN },
      { day: '2026-10-12', load: -5 },
    ]);
    expect(load.weeks.map((w) => w.load)).toEqual([60, 60, 60, 60]);
    expect(load.acuteWalking).toBe(0);
  });
});

describe('computeFitnessFatigue with walking', () => {
  it('adds walking to the day it was walked', () => {
    const curve = computeFitnessFatigue(
      [run('2026-10-12', 30)],
      TODAY,
      FLOORS_190,
      CURVE_DAYS,
      [
        { day: '2026-10-12', load: 100 },
        { day: '2026-10-13', load: 80 },
      ]
    );
    const byDay = new Map(curve.points.map((p) => [p.day, p.load]));
    expect(byDay.get('2026-10-12')).toBe(160);
    expect(byDay.get('2026-10-13')).toBe(80);
    expect(curve.status).toBe('learning');
  });

  it('has a curve from walking alone', () => {
    const curve = computeFitnessFatigue([], TODAY, FLOORS_190, CURVE_DAYS, [
      { day: '2026-10-13', load: 80 },
    ]);
    expect(curve.status).not.toBe('noData');
    expect(curve.today?.load).toBe(80);
  });
});

describe('dayWalkingLoad', () => {
  const at = (minute: number) =>
    new Date(Date.UTC(2026, 9, 13, 12, minute)).toISOString();
  const brisk = Array.from({ length: 30 }, (_, minute) => ({
    t: at(minute),
    steps: 110,
    seconds: 60,
  }));

  it('is the walking part of the all-day load, with no heart rate', () => {
    expect(dayWalkingLoad(brisk)).toBe(
      allDayActivityLoad([], brisk, []).walkingLoad
    );
    expect(dayWalkingLoad(brisk)).toBeGreaterThan(0);
  });

  it('leaves out the minutes inside a logged workout', () => {
    const workout = {
      startMs: Date.parse(at(0)),
      endMs: Date.parse(at(30)),
    };
    expect(dayWalkingLoad(brisk, [workout])).toBe(0);
  });

  it('counts slower walking a little and sitting not at all', () => {
    const slow = [{ t: at(0), steps: 900, seconds: 900 }];
    const sitting = [{ t: at(0), steps: 300, seconds: 900 }];
    expect(dayWalkingLoad(slow)).toBeGreaterThan(0);
    expect(dayWalkingLoad(slow)).toBeLessThan(dayWalkingLoad(brisk));
    expect(dayWalkingLoad(sitting)).toBe(0);
  });
});
