import { beforeEach, describe, expect, it, vi } from 'vitest';
import measurementService from '../services/measurementService.js';
import sleepRepository from '../models/sleepRepository.js';
import userRepository from '../models/userRepository.js';
import exerciseEntryDb from '../models/exerciseEntry.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
vi.mock('../models/measurementRepository');
vi.mock('../models/userRepository');
vi.mock('../models/exerciseRepository');
vi.mock('../models/exerciseEntry');
vi.mock('../models/sleepRepository');
vi.mock('../db/clientScope.js', () => ({
  withTransaction: (_scope: unknown, run: (db: object) => unknown) => run({}),
}));
vi.mock('../models/waterContainerRepository');
vi.mock('../models/activityDetailsRepository');
vi.mock('../utils/timezoneLoader', () => ({
  loadUserTimezone: vi.fn(),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));
describe('asleep, stage unspecified (#4126)', () => {
  const userId = 'user-asleep';
  const actingUserId = 'user-asleep';
  type StageEvent = {
    stage_type: string;
    start_time: string;
    end_time: string;
    duration_in_seconds: number;
  };
  beforeEach(() => {
    vi.clearAllMocks();
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    loadUserTimezone.mockResolvedValue('UTC');
    userRepository.getUserProfile = vi.fn().mockResolvedValue(null);
    sleepRepository.deleteSleepEntriesByEntrySourceAndDate = vi
      .fn()
      .mockResolvedValue(undefined);
    sleepRepository.upsertSleepEntry = vi
      .fn()
      .mockResolvedValue({ id: 'sleep-entry-1' });
    // Mock returns the exact stage objects we were asked to upsert, so the recompute
    // step in processSleepEntry sees a consistent merged set.
    const upsertedStages: StageEvent[] = [];
    sleepRepository.mergeSleepStageEvents = vi
      .fn()
      .mockImplementation(
        async (
          _uid: string,
          _eid: string,
          stages: StageEvent[],
          _aid: string
        ) => {
          upsertedStages.length = 0;
          for (const stage of stages) {
            upsertedStages.push(stage);
          }
          return stages.map((stage, index) => ({
            id: `sleep-stage-${index + 1}`,
            ...stage,
          }));
        }
      );
    sleepRepository.upsertSleepStageEvent = vi
      .fn()
      .mockResolvedValue(undefined);
    sleepRepository.getSleepStageEventsByEntryId = vi
      .fn()
      .mockImplementation(async () => upsertedStages);
    sleepRepository.updateSleepEntryAggregates = vi
      .fn()
      .mockImplementation(
        async (
          _uid: string,
          _eid: string,
          _aid: string,
          agg: Record<string, unknown>
        ) => ({
          id: 'sleep-entry-1',
          ...agg,
        })
      );
    exerciseEntryDb.deleteExerciseEntriesByEntrySourceAndDate = vi
      .fn()
      .mockResolvedValue(undefined);
  });
  const lastAggregates = () => {
    const calls =
      // @ts-expect-error TS(2339): mocked repository function
      sleepRepository.updateSleepEntryAggregates.mock.calls;
    return calls[calls.length - 1][3];
  };

  it('stores a session sent without stages as one asleep stage, counted as time asleep (issue reproduction)', async () => {
    await measurementService.processHealthData(
      [
        {
          type: 'SleepSession',
          source: 'test-generic',
          timestamp: '2026-01-01T22:00:00Z',
          bedtime: '2026-01-01T22:00:00Z',
          wake_time: '2026-01-02T06:00:00Z',
          duration_in_seconds: 28800,
        },
      ],
      userId,
      actingUserId
    );

    expect(
      // @ts-expect-error TS(2339): mocked repository function
      sleepRepository.mergeSleepStageEvents.mock.calls[0][2]
    ).toEqual([
      expect.objectContaining({
        stage_type: 'asleep',
        duration_in_seconds: 28800,
      }),
    ]);
    expect(lastAggregates()).toEqual(
      expect.objectContaining({
        time_asleep_in_seconds: 28800,
        light_sleep_seconds: 0,
        deep_sleep_seconds: 0,
        rem_sleep_seconds: 0,
      })
    );
  });

  it('keeps asleep stages a phone sends, counting them asleep but not as light', async () => {
    await measurementService.processHealthData(
      [
        {
          type: 'SleepSession',
          source: 'Health Connect',
          timestamp: '2026-01-01T22:00:00Z',
          bedtime: '2026-01-01T22:00:00Z',
          wake_time: '2026-01-02T06:00:00Z',
          duration_in_seconds: 28800,
          stage_events: [
            {
              stage_type: 'asleep',
              start_time: '2026-01-01T22:00:00Z',
              end_time: '2026-01-02T05:30:00Z',
              duration_in_seconds: 27000,
            },
            {
              stage_type: 'awake',
              start_time: '2026-01-02T05:30:00Z',
              end_time: '2026-01-02T06:00:00Z',
              duration_in_seconds: 1800,
            },
          ],
        },
      ],
      userId,
      actingUserId
    );

    expect(
      // @ts-expect-error TS(2339): mocked repository function
      sleepRepository.mergeSleepStageEvents.mock.calls[0][2].map(
        (s: StageEvent) => s.stage_type
      )
    ).toEqual(['asleep', 'awake']);
    expect(lastAggregates()).toEqual(
      expect.objectContaining({
        time_asleep_in_seconds: 27000,
        light_sleep_seconds: 0,
        awake_sleep_seconds: 1800,
      })
    );
  });

  it('still drops a stage type it does not know', async () => {
    await measurementService.processHealthData(
      [
        {
          type: 'SleepSession',
          source: 'Health Connect',
          timestamp: '2026-01-01T22:00:00Z',
          bedtime: '2026-01-01T22:00:00Z',
          wake_time: '2026-01-02T06:00:00Z',
          duration_in_seconds: 28800,
          stage_events: [
            {
              stage_type: 'deep',
              start_time: '2026-01-01T22:00:00Z',
              end_time: '2026-01-01T23:00:00Z',
              duration_in_seconds: 3600,
            },
            {
              stage_type: 'dozing',
              start_time: '2026-01-01T23:00:00Z',
              end_time: '2026-01-02T00:00:00Z',
              duration_in_seconds: 3600,
            },
          ],
        },
      ],
      userId,
      actingUserId
    );
    expect(
      // @ts-expect-error TS(2339): mocked repository function
      sleepRepository.mergeSleepStageEvents.mock.calls[0][2].map(
        (s: StageEvent) => s.stage_type
      )
    ).toEqual(['deep']);
  });
});
