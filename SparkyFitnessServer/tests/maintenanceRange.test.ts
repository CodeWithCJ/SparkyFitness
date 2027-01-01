import { describe, expect, it } from 'vitest';
import {
  addDays,
  assessMaintenanceRange,
  isBodyFatSteadyOrDown,
  isMaintenanceDismissed,
  isMaintenanceGoal,
  maintenanceCard,
  monthsInMaintenanceRange,
  suggestedMaintenanceRange,
  MAINTENANCE_RANGE_FRACTION,
  type MaintenanceCardInput,
  type MaintenanceRange,
} from '@workspace/shared';

const TODAY = '2026-11-30';
const LB = 0.45359237;
// 180 lb, 3% either side.
const RANGE: MaintenanceRange = { lowKg: 174.6 * LB, highKg: 185.4 * LB };
const HEIGHT_CM = 175;

/** One weigh-in a day for `days` days ending today, `lbAt(daysAgo)` pounds. */
const daily = (days: number, lbAt: (daysAgo: number) => number) =>
  Array.from({ length: days }, (_, i) => {
    const ago = days - 1 - i;
    return { date: addDays(TODAY, -ago), weight: lbAt(ago) * LB };
  });

const input = (
  overrides: Partial<MaintenanceCardInput> = {}
): MaintenanceCardInput => ({
  today: TODAY,
  maintaining: true,
  excluded: false,
  range: RANGE,
  declined: false,
  assessment: { position: 'above', trendKg: 187 * LB, insideSince: null },
  currentKg: 187 * LB,
  heightCm: HEIGHT_CM,
  goalKg: null,
  bodyFatSteadyOrDown: false,
  dismissal: null,
  ...overrides,
});

describe('maintenance range', () => {
  it('offers 3% either side, rounded to whole units', () => {
    expect(180 * (1 - MAINTENANCE_RANGE_FRACTION)).toBeCloseTo(174.6);
    expect(180 * (1 + MAINTENANCE_RANGE_FRACTION)).toBeCloseTo(185.4);
    expect(suggestedMaintenanceRange(180)).toEqual({ low: 175, high: 185 });
  });

  it('says nothing about one heavy weigh-in', () => {
    const samples = daily(30, (ago) => (ago === 0 ? 188 : 181));
    expect(assessMaintenanceRange(samples, RANGE, TODAY).position).toBe('in');
  });

  it('needs the trend outside for 7 days in a row', () => {
    // A step up 12 days ago: the 7-day average is above from 6 days after it.
    const stepAt = (ago: number) => (ago <= 11 ? 187 : 181);
    const sevenDays = daily(30, stepAt);
    const sixDays = sevenDays
      .slice(0, -1)
      .map((s) => ({ ...s, date: addDays(s.date, 1) }));
    expect(assessMaintenanceRange(sixDays, RANGE, TODAY).position).toBe('in');
    expect(assessMaintenanceRange(sevenDays, RANGE, TODAY).position).toBe(
      'above'
    );
  });

  it('says nothing with too few weigh-ins', () => {
    const samples = [13, 7, 0].map((ago) => ({
      date: addDays(TODAY, -ago),
      weight: 200 * LB,
    }));
    expect(assessMaintenanceRange(samples, RANGE, TODAY).position).toBe(
      'too_few'
    );
  });

  it('reads below the range too', () => {
    expect(
      assessMaintenanceRange(
        daily(20, () => 170),
        RANGE,
        TODAY
      ).position
    ).toBe('below');
  });

  it('counts whole months in range on the first of a month only', () => {
    const assessment = assessMaintenanceRange(
      daily(20, () => 180),
      RANGE,
      TODAY
    );
    const long = { ...assessment, insideSince: '2026-07-01' };
    expect(monthsInMaintenanceRange(long, '2026-06-15', '2026-11-01')).toBe(4);
    expect(monthsInMaintenanceRange(long, '2026-06-15', '2026-11-02')).toBe(
      null
    );
    expect(monthsInMaintenanceRange(long, '2026-10-20', '2026-11-01')).toBe(
      null
    );
  });

  it('counts maintain and a zero rate as maintenance, not recomp', () => {
    expect(isMaintenanceGoal({ goal_mode: 'maintain' })).toBe(true);
    expect(
      isMaintenanceGoal({
        goal_mode: 'weekly',
        goal_mode_weekly_change_kg: 0,
      })
    ).toBe(true);
    expect(isMaintenanceGoal({ goal_mode: 'recomp' })).toBe(false);
    expect(isMaintenanceGoal({ goal_mode: 'cut' })).toBe(false);
  });
});

describe('maintenance card', () => {
  it('shows above, and stays hidden after "Not now" until 1.5% more', () => {
    expect(maintenanceCard(input())).toBe('above');
    const trendKg = 186 * LB;
    const dismissal = { on: addDays(TODAY, -5), trendKg };
    const at = (kg: number) =>
      isMaintenanceDismissed('above', kg, RANGE, dismissal, TODAY);
    expect(at(trendKg * 1.01)).toBe(true);
    expect(at(trendKg * 1.015)).toBe(false);
    expect(
      isMaintenanceDismissed(
        'above',
        trendKg,
        RANGE,
        { on: addDays(TODAY, -30), trendKg },
        TODAY
      )
    ).toBe(false);
  });

  it('never nudges an underweight person to lose, but keeps the lower side', () => {
    const light = { heightCm: 200 };
    expect(
      maintenanceCard(
        input({
          ...light,
          range: { lowKg: 65, highKg: 70 },
          assessment: { position: 'above', trendKg: 72, insideSince: null },
        })
      )
    ).toBe('none');
    expect(maintenanceCard(input({ goalKg: 50, heightCm: HEIGHT_CM }))).toBe(
      'none'
    );
    expect(
      maintenanceCard(
        input({
          ...light,
          range: { lowKg: 65, highKg: 70 },
          assessment: { position: 'below', trendKg: 62, insideSince: null },
        })
      )
    ).toBe('below');
  });

  it('stays quiet when not maintaining, excluded or muscle is the likely cause', () => {
    expect(maintenanceCard(input({ maintaining: false }))).toBe('none');
    expect(maintenanceCard(input({ excluded: true }))).toBe('none');
    expect(maintenanceCard(input({ bodyFatSteadyOrDown: true }))).toBe('none');
  });

  it('asks once for a range', () => {
    expect(maintenanceCard(input({ range: null }))).toBe('ask');
    expect(maintenanceCard(input({ range: null, declined: true }))).toBe(
      'none'
    );
    expect(maintenanceCard(input({ range: null, currentKg: null }))).toBe(
      'none'
    );
  });

  it('reads body fat as steady only with readings on both sides', () => {
    const reading = (ago: number, percent: number) => ({
      date: addDays(TODAY, -ago),
      percent,
    });
    const earlier = [reading(40, 20), reading(30, 20)];
    expect(
      isBodyFatSteadyOrDown(
        [...earlier, reading(5, 19.8), reading(1, 20.1)],
        TODAY
      )
    ).toBe(true);
    expect(
      isBodyFatSteadyOrDown([...earlier, reading(5, 22), reading(1, 22)], TODAY)
    ).toBe(false);
    expect(isBodyFatSteadyOrDown([reading(1, 20)], TODAY)).toBe(false);
  });
});
