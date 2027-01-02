import type { PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HealthMetricSamples } from '@workspace/shared';
import { getHealthMetricSamples } from '../models/genericHealthRepository.js';
import {
  getExistingExerciseEntryIds,
  getLinkedEntriesWithoutHeartRate,
  getLinkedEntryIdsWithClient,
  type LinkedEntryWithoutHeartRate,
} from '../models/workoutTelemetryRepository.js';
import exerciseEntryService from '../services/exerciseEntryService.js';
import {
  attachHeartRateToLinkedWorkouts,
  syncedWorkoutWindow,
} from '../services/linkedWorkoutHeartRate.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../db/poolManager.js');
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  getLinkedEntriesWithoutHeartRate: vi.fn(),
  getLinkedEntryIdsWithClient: vi.fn(),
  getExistingExerciseEntryIds: vi.fn(),
  getImportedSessionsWithoutHeartRate: vi.fn(),
}));
vi.mock('../models/genericHealthRepository.js', () => ({
  getHealthMetricSamples: vi.fn(),
}));
vi.mock('../services/exerciseEntryService.js', () => ({
  default: { attachWatchTelemetryToExerciseEntry: vi.fn() },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('Asia/Singapore'),
}));

const USER = 'user-1';
const SYNCED = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

/** A ride logged in a form, linked to a Google Health ride of 28 minutes. */
const ride = (
  overrides: Partial<LinkedEntryWithoutHeartRate> = {}
): LinkedEntryWithoutHeartRate => ({
  id: 'ride-1',
  source: 'sparky',
  synced_id: SYNCED,
  synced_source: 'Google Health',
  synced_entry_date: '2026-12-13',
  synced_entry_time: null,
  synced_record_timezone: null,
  synced_duration_minutes: 28,
  synced_elapsed_seconds: null,
  synced_raw_start: '2026-12-13T02:00:00Z',
  synced_raw_end: '2026-12-13T02:28:00Z',
  ...overrides,
});

const readings = (ex?: string): HealthMetricSamples[] =>
  [
    {
      metric: 'heart_rate',
      entry_date: '2026-12-13',
      source_provider: 'Google Health',
      // One reading a minute from 01:50 to 02:40.
      samples: Array.from({ length: 51 }, (_, minute) => ({
        t: new Date(
          Date.parse('2026-12-13T01:50:00Z') + minute * 60_000
        ).toISOString(),
        bpm: 120,
        ...(ex ? { ex } : {}),
      })),
    },
  ] as unknown as HealthMetricSamples[];

const attach = vi.mocked(
  exerciseEntryService.attachWatchTelemetryToExerciseEntry
);

describe('syncedWorkoutWindow', () => {
  const minutes = (entry: LinkedEntryWithoutHeartRate) => {
    const window = syncedWorkoutWindow(entry, 'Asia/Singapore');
    return (
      window && {
        start: new Date(window.startMs).toISOString(),
        length: (window.endMs - window.startMs) / 60_000,
      }
    );
  };

  it('uses the exact times of the raw record', () => {
    expect(minutes(ride())).toEqual({
      start: '2026-12-13T02:00:00.000Z',
      length: 28,
    });
  });

  it('uses the start and elapsed time without an end', () => {
    expect(
      minutes(ride({ synced_raw_end: null, synced_elapsed_seconds: '1800' }))
    ).toEqual({ start: '2026-12-13T02:00:00.000Z', length: 30 });
  });

  it("falls back to the entry's own start time in the person's zone", () => {
    expect(
      minutes(
        ride({
          synced_raw_start: null,
          synced_raw_end: null,
          synced_entry_time: '10:00:00',
        })
      )
    ).toEqual({ start: '2026-12-13T02:00:00.000Z', length: 28 });
  });

  it('is null without any time, or for a span no workout has', () => {
    expect(
      minutes(ride({ synced_raw_start: null, synced_raw_end: null }))
    ).toBeNull();
    expect(
      minutes(ride({ synced_raw_end: '2026-12-20T02:00:00Z' }))
    ).toBeNull();
  });
});

describe('attachHeartRateToLinkedWorkouts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getLinkedEntriesWithoutHeartRate).mockResolvedValue([ride()]);
    vi.mocked(getExistingExerciseEntryIds).mockResolvedValue(new Set());
    vi.mocked(getHealthMetricSamples).mockResolvedValue(readings());
    attach.mockResolvedValue(true);
  });

  const link = () =>
    attachHeartRateToLinkedWorkouts(USER, { entryId: 'ride-1' }, 'actor-1');

  it('gives the logged workout the readings during the synced one', async () => {
    expect(await link()).toBe(1);
    expect(getLinkedEntriesWithoutHeartRate).toHaveBeenCalledWith(
      USER,
      'actor-1',
      { entryId: 'ride-1' }
    );
    expect(
      vi.mocked(getHealthMetricSamples).mock.calls[0]!.slice(0, 3)
    ).toEqual([USER, 'actor-1', 'heart_rate']);
    const call = attach.mock.calls[0]!;
    expect(call.slice(0, 3)).toEqual([USER, 'actor-1', 'ride-1']);
    expect(call[3]).toHaveLength(29);
    expect(call[3]![0]!.t).toBe('2026-12-13T02:00:00.000Z');
    expect(call[9]).toBe('Google Health');
    // The synced ride keeps a copy, or its own chart would lose the readings.
    expect(call[11]).toEqual({
      onlyIfSessionHasNoHeartRate: true,
      requireHeartRateSeries: true,
      alsoStoreSeriesFor: [{ exerciseEntryId: SYNCED, hrSamples: call[3] }],
      onlyIfConfirmed: expect.any(Function),
    });
  });

  it.each([
    ['still stands', [SYNCED], true],
    ['was cleared', [], false],
    ['was replaced', [OTHER], false],
    ['gained another entry', [SYNCED, OTHER], false],
  ])('checks under the lock whether the link %s', async (_, ids, expected) => {
    await link();
    const client = {} as PoolClient;
    vi.mocked(getLinkedEntryIdsWithClient).mockResolvedValue(new Set(ids));
    expect(await attach.mock.calls[0]![11]!.onlyIfConfirmed!(client)).toBe(
      expected
    );
    expect(getLinkedEntryIdsWithClient).toHaveBeenCalledWith(
      client,
      USER,
      'ride-1'
    );
  });

  it('uses readings tagged with the linked workout, not with another one', async () => {
    vi.mocked(getHealthMetricSamples).mockResolvedValue(readings(SYNCED));
    vi.mocked(getExistingExerciseEntryIds).mockResolvedValue(new Set([SYNCED]));
    expect(await link()).toBe(1);
    // It already has its own tagged readings.
    expect(attach.mock.calls[0]![11]).toMatchObject({ alsoStoreSeriesFor: [] });

    vi.mocked(getHealthMetricSamples).mockResolvedValue(readings(OTHER));
    vi.mocked(getExistingExerciseEntryIds).mockResolvedValue(new Set([OTHER]));
    expect(await link()).toBe(0);
  });

  it('writes nothing without readings', async () => {
    vi.mocked(getHealthMetricSamples).mockResolvedValue([]);
    expect(await link()).toBe(0);
    expect(attach).not.toHaveBeenCalled();
  });

  it('leaves out a workout that was not logged in SparkyFitness', async () => {
    vi.mocked(getLinkedEntriesWithoutHeartRate).mockResolvedValue([
      ride({ source: 'Hevy' }),
    ]);
    expect(await link()).toBe(0);
    expect(attach).not.toHaveBeenCalled();
  });

  it('never throws, so the link still succeeds', async () => {
    vi.mocked(getLinkedEntriesWithoutHeartRate).mockRejectedValue(
      new Error('down')
    );
    await expect(link()).resolves.toBe(0);
  });
});
