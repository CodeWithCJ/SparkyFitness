import { describe, expect, it } from 'vitest';
import {
  recomputeSleepAggregatesFromStages,
  sleepStageMergeWindow,
  sumAsleepSeconds,
} from '../utils/sleepStageAggregates.js';

const stage = (stage_type: string, start: string, end: string) => ({
  stage_type,
  start_time: start,
  end_time: end,
  duration_in_seconds:
    (new Date(end).getTime() - new Date(start).getTime()) / 1000,
});

describe('asleep stage in sleep aggregates (#4126)', () => {
  it('counts asleep as time asleep, like deep, light and REM', () => {
    expect(
      sumAsleepSeconds([
        stage('asleep', '2026-01-01T22:00:00Z', '2026-01-02T02:00:00Z'),
        stage('deep', '2026-01-02T02:00:00Z', '2026-01-02T03:00:00Z'),
        stage('awake', '2026-01-02T03:00:00Z', '2026-01-02T03:30:00Z'),
        stage('unknown', '2026-01-02T03:30:00Z', '2026-01-02T04:00:00Z'),
        stage('in_bed', '2026-01-01T21:30:00Z', '2026-01-02T04:00:00Z'),
      ])
    ).toBe(5 * 3600);
  });

  it('never adds asleep to the deep, light or REM totals', () => {
    const totals = recomputeSleepAggregatesFromStages([
      stage('asleep', '2026-01-01T22:00:00Z', '2026-01-02T06:00:00Z'),
    ]);
    expect(totals).toEqual(
      expect.objectContaining({
        time_asleep_in_seconds: 8 * 3600,
        duration_in_seconds: 8 * 3600,
        deep_sleep_seconds: 0,
        light_sleep_seconds: 0,
        rem_sleep_seconds: 0,
        awake_sleep_seconds: 0,
      })
    );
  });

  it('lets an asleep stage set the re-sync window, as the light stage did before', () => {
    expect(
      sleepStageMergeWindow([
        stage('in_bed', '2026-01-01T21:00:00Z', '2026-01-02T07:00:00Z'),
        stage('asleep', '2026-01-01T22:00:00Z', '2026-01-02T06:00:00Z'),
      ])
    ).toEqual({
      start: new Date('2026-01-01T22:00:00Z'),
      end: new Date('2026-01-02T06:00:00Z'),
    });
  });
});
