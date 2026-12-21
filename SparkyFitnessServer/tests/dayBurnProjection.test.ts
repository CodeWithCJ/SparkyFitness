import { describe, expect, it } from 'vitest';
import {
  deviceRestingSoFar,
  projectDayBurn,
  splitActivity,
  type DayBurnInputs,
} from '../services/dayBurnProjection.js';

// 'not_much' is BMR × 1.2, so the activity level alone expects 400 kcal of
// everyday activity on top of a 2000 kcal BMR.
const day = (overrides: Partial<DayBurnInputs> = {}): DayBurnInputs => ({
  bmr: 2000,
  activityLevel: 'not_much',
  activityCalories: 0,
  workoutCalories: 0,
  deviceTotalDayFraction: 0.5,
  dayFraction: 0.5,
  ...overrides,
});

describe('projectDayBurn for a day in progress', () => {
  it('counts a morning workout once instead of stretching it over the day', () => {
    const burn = projectDayBurn(
      day({ activityCalories: 500, workoutCalories: 500, dayFraction: 0.3 })
    );

    expect(burn.burn).toBe(2000 + 500 + 400);
    expect(burn.fromDevice).toBe(false);
    expect(burn.dayInProgress).toEqual({
      resting: 2000,
      restingSource: 'bmr',
      workouts: 500,
      activity: 0,
      usualActivity: 400,
      usualActivitySource: 'activity_level',
    });
  });

  it('expects the usual everyday activity from the start of the day', () => {
    expect(projectDayBurn(day({ dayFraction: 0.1 })).burn).toBe(2400);
  });

  it("uses the person's own usual activity when it's known", () => {
    const burn = projectDayBurn(day({ usualActivityCalories: 650 }));

    expect(burn.burn).toBe(2650);
    expect(burn.dayInProgress?.usualActivitySource).toBe('history');
  });

  it('counts everyday activity once it passes the usual amount', () => {
    const burn = projectDayBurn(
      day({
        activityCalories: 1300,
        workoutCalories: 500,
      })
    );

    expect(burn.burn).toBe(2000 + 500 + 800);
    expect(burn.dayInProgress).toMatchObject({ workouts: 500, activity: 800 });
  });

  it("scales the device's resting burn to the whole day", () => {
    const burn = projectDayBurn(
      day({
        activityCalories: 300,
        deviceTotalCalories: 1400,
        deviceRestingCalories: 1100,
      })
    );

    expect(burn.burn).toBe(2200 + 400);
    expect(burn.fromDevice).toBe(true);
    expect(burn.dayInProgress).toMatchObject({
      resting: 2200,
      restingSource: 'device',
    });
  });

  it('uses BMR when the total arrives without its own resting part', () => {
    // Health Connect: active calories sync separately, so the total's resting
    // part is unknown and the later activity must not be taken off it.
    const burn = projectDayBurn(
      day({
        activityCalories: 500,
        deviceTotalCalories: 1600,
      })
    );

    expect(burn.dayInProgress).toMatchObject({
      resting: 2000,
      restingSource: 'bmr',
    });
    expect(burn.burn).toBe(2500);
    expect(burn.fromDevice).toBe(false);
  });

  it('scales by the time the device total was captured, not the time viewed', () => {
    const burn = projectDayBurn(
      day({
        deviceTotalCalories: 1100,
        deviceRestingCalories: 1050,
        activityCalories: 50,
        deviceTotalDayFraction: 0.5,
        dayFraction: 0.8,
      })
    );

    expect(burn.dayInProgress?.resting).toBe(2100);
  });

  it('keeps a fractional total and its resting part together', () => {
    // 1200.4 by noon with no activity is all resting.
    const burn = projectDayBurn(
      day({ deviceTotalCalories: 1200.4, deviceRestingCalories: 1200.4 })
    );

    expect(burn.dayInProgress?.resting).toBe(2401);
    expect(burn.burn).toBe(2801);
  });

  it("keeps the device's resting part when logged activity passes its total", () => {
    // A workout logged by hand that the device never counted: its total
    // can't be the floor, but its resting burn is still right.
    const burn = projectDayBurn(
      day({
        deviceTotalCalories: 1000,
        deviceRestingCalories: 900,
        activityCalories: 1200,
        workoutCalories: 1200,
      })
    );

    expect(burn.dayInProgress).toMatchObject({
      resting: 1800,
      restingSource: 'device',
    });
    expect(burn.dayInProgress?.deviceSoFar).toBeUndefined();
    expect(burn.burn).toBe(1800 + 1200 + 400);
    expect(burn.fromDevice).toBe(true);
  });

  it('falls back to BMR when the scaled resting burn is implausible', () => {
    const burn = projectDayBurn(
      day({
        deviceTotalCalories: 400,
        deviceRestingCalories: 400,
        deviceTotalDayFraction: 0.5,
      })
    );

    expect(burn.dayInProgress).toMatchObject({
      resting: 2000,
      restingSource: 'bmr',
    });
    expect(burn.fromDevice).toBe(false);
  });

  it('never ends below what the device has already counted', () => {
    const burn = projectDayBurn(day({ deviceTotalCalories: 2600 }));

    expect(burn.burn).toBe(2600);
    expect(burn.fromDevice).toBe(true);
    expect(burn.dayInProgress?.deviceSoFar).toBe(2600);
  });

  it.each([
    ['the device total was captured too early', 0.04, 1500, 0],
    ['the total is below the activity it should include', 0.5, 400, 500],
    ['the total implies an impossible day', 0.5, 15_000, 0],
  ])('ignores the device when %s', (_reason, fraction, total, active) => {
    const burn = projectDayBurn(
      day({
        deviceTotalCalories: total,
        deviceRestingCalories: total - active,
        activityCalories: active,
        deviceTotalDayFraction: fraction,
      })
    );

    expect(burn.fromDevice).toBe(false);
    expect(burn.dayInProgress?.deviceSoFar).toBeUndefined();
  });
});

describe('projectDayBurn for a finished day', () => {
  it('checks the rounded total against the minimum, as before', () => {
    expect(
      projectDayBurn(day({ dayFraction: 1, deviceTotalCalories: 999.6 }))
    ).toEqual({ burn: 1000, fromDevice: true });
  });

  it('uses the device total', () => {
    expect(
      projectDayBurn(day({ dayFraction: 1, deviceTotalCalories: 2300 }))
    ).toEqual({ burn: 2300, fromDevice: true });
  });

  it('uses BMR plus activity without a usable device total', () => {
    expect(
      projectDayBurn(
        day({ dayFraction: 1, activityCalories: 500, deviceTotalCalories: 500 })
      )
    ).toEqual({ burn: 2500, fromDevice: false });
  });
});

describe('splitActivity', () => {
  it('keeps workouts within the activity total', () => {
    expect(splitActivity(300, 500)).toEqual({ workouts: 300, everyday: 0 });
    expect(splitActivity(900, 500)).toEqual({ workouts: 500, everyday: 400 });
  });
});

describe('deviceRestingSoFar', () => {
  it("takes the device's own resting figure", () => {
    expect(deviceRestingSoFar(1500, 1100)).toBe(1100);
  });

  it('gives nothing when the device only reports a total', () => {
    expect(deviceRestingSoFar(1500, null)).toBeNull();
    expect(deviceRestingSoFar(1500, 0)).toBeNull();
  });

  it('ignores a resting figure above its total', () => {
    expect(deviceRestingSoFar(1500, 1600)).toBeNull();
  });
});
