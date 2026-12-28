import { watchTrainingSummary } from '../../src/utils/watchTraining';
import type { DailyWatchMetricsRow } from '../../src/services/api/measurementsApi';

const TODAY = '2026-12-09';
const row = (
  entry_date: string,
  fields: Partial<DailyWatchMetricsRow> = {}
): DailyWatchMetricsRow => ({
  entry_date,
  source_provider: 'garmin',
  recovery_time_hours: null,
  endurance_score: null,
  hill_score: null,
  exercise_minutes: null,
  ...fields,
});

describe('watchTrainingSummary', () => {
  it('is null when no row has any of the figures', () => {
    expect(watchTrainingSummary([], TODAY)).toBeNull();
    expect(
      watchTrainingSummary([row(TODAY), row('2026-12-08')], TODAY)
    ).toBeNull();
  });

  it("takes recovery time from today's sync only, as it counts down", () => {
    expect(
      watchTrainingSummary(
        [row('2026-12-08', { recovery_time_hours: 30 })],
        TODAY
      )?.recoveryHours ?? null
    ).toBeNull();
    expect(
      watchTrainingSummary([row(TODAY, { recovery_time_hours: 0 })], TODAY)
        ?.recoveryHours
    ).toBe(0);
  });

  it('gives the latest score and its change over the window', () => {
    const summary = watchTrainingSummary(
      [
        row('2026-11-12', { endurance_score: 6000, hill_score: 60 }),
        row('2026-12-01', { endurance_score: 6050 }),
        row('2026-12-09', { endurance_score: 6120, hill_score: 58 }),
      ],
      TODAY
    );
    expect(summary?.enduranceScore).toEqual({
      value: 6120,
      day: '2026-12-09',
      change: 120,
    });
    expect(summary?.hillScore).toEqual({
      value: 58,
      day: '2026-12-09',
      change: -2,
    });
  });

  it('has no change with a single reading', () => {
    const summary = watchTrainingSummary(
      [row('2026-12-05', { hill_score: 61 })],
      TODAY
    );
    expect(summary?.hillScore?.change).toBeNull();
    expect(summary?.enduranceScore).toBeNull();
  });

  it('adds up intensity minutes over the last seven days', () => {
    const summary = watchTrainingSummary(
      [
        row('2026-12-02', { exercise_minutes: 100 }),
        row('2026-12-03', { exercise_minutes: 20 }),
        row('2026-12-07', { exercise_minutes: 45 }),
        row('2026-12-09', { exercise_minutes: 30 }),
      ],
      TODAY
    );
    // 2 December is eight days back, outside the week.
    expect(summary?.intensityMinutes).toBe(95);
    expect(summary?.intensityDays).toBe(3);
  });

  it('keeps one reading a day when two sources have a row', () => {
    const summary = watchTrainingSummary(
      [
        row(TODAY, { exercise_minutes: 30 }),
        row(TODAY, { source_provider: 'other', exercise_minutes: 30 }),
      ],
      TODAY
    );
    expect(summary?.intensityMinutes).toBe(30);
  });
});
