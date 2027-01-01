import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  MAX_ENRICHED_SESSION_KEYS,
  _resetEnrichedSessionCacheForTests,
  clearEnrichedSessions,
  enrichedSessionOrder,
  hasAnyEnrichedSessions,
  hasEnrichedSession,
  hasHeartRateTelemetry,
  markEnrichedSessions,
  sessionTelemetryKey,
  shouldCacheEnrichedSession,
} from '../../../src/services/shared/enrichedSessionCache';
const profileA = 'wb:destination-a:';
const profileB = 'wb:destination-b:';
const keyFor = (scope: string) => `@SparkyFitness/enrichedSessions.v3:${scope}`;
const v1KeyFor = (scope: string) => `@SparkyFitness/enrichedSessions:${scope}`;

describe('enrichedSessionCache', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    _resetEnrichedSessionCacheForTests();
  });

  describe('sessionTelemetryKey', () => {
    it('folds the change marker in, so an edited record is re-collected', () => {
      expect(sessionTelemetryKey('rec-1', '2026-08-01T00:00:00Z')).not.toBe(
        sessionTelemetryKey('rec-1', '2026-08-02T00:00:00Z')
      );
    });

    it('is null without a stable identity', () => {
      expect(sessionTelemetryKey(undefined, 'marker')).toBeNull();
      expect(sessionTelemetryKey('', 'marker')).toBeNull();
    });
  });

  describe('per-server scoping', () => {
    it("does not let one server's keys suppress collection for another", async () => {
      await markEnrichedSessions(profileA, ['rec-1:m']);
      expect(await hasEnrichedSession(profileA, 'rec-1:m')).toBe(true);

      // The user switches to a second server. That server has never received
      // this session's telemetry, so it must be collected again — otherwise it
      // only ever gets the summary, with no window that re-covers it.
      expect(await hasEnrichedSession(profileB, 'rec-1:m')).toBe(false);

      // Switching back still sees the original server's entry.
      expect(await hasEnrichedSession(profileA, 'rec-1:m')).toBe(true);
    });

    it('writes under the verified destination key', async () => {
      await markEnrichedSessions(profileA, ['rec-1:m']);
      expect(await AsyncStorage.getItem(keyFor(profileA))).toContain('rec-1:m');
    });

    it('never reads the unscoped key this cache first shipped with', async () => {
      await AsyncStorage.setItem(
        '@SparkyFitness/enrichedSessions',
        JSON.stringify(['legacy:m'])
      );

      // A legacy entry means "some server has it", which is exactly the
      // ambiguity scoping removes — re-collecting is the safe direction.
      expect(await hasEnrichedSession(profileA, 'legacy:m')).toBe(false);
      expect(
        await AsyncStorage.getItem('@SparkyFitness/enrichedSessions')
      ).toBeNull();
    });

    it('never reads v1 entries, so a session cached before the heart-rate gate is re-collected (#2300)', async () => {
      // v1 entries mean "some telemetry was found", which is what left workouts
      // stranded without their heart rate. They must not suppress collection.
      await AsyncStorage.setItem(
        v1KeyFor('server-a'),
        JSON.stringify(['rec-1:m'])
      );

      expect(await hasEnrichedSession(profileA, 'rec-1:m')).toBe(false);
    });

    it('sweeps the v1 per-server keys so they do not linger', async () => {
      await AsyncStorage.setItem(
        v1KeyFor('server-a'),
        JSON.stringify(['rec-1:m'])
      );
      await AsyncStorage.setItem(
        v1KeyFor('server-b'),
        JSON.stringify(['rec-2:m'])
      );

      await hasEnrichedSession(profileA, 'anything');

      expect(await AsyncStorage.getItem(v1KeyFor('server-a'))).toBeNull();
      expect(await AsyncStorage.getItem(v1KeyFor('server-b'))).toBeNull();
    });

    it('leaves unrelated app keys alone while sweeping', async () => {
      await AsyncStorage.setItem('@SparkyFitness/app-preferences', '{"a":1}');

      await hasEnrichedSession(profileA, 'anything');

      expect(await AsyncStorage.getItem('@SparkyFitness/app-preferences')).toBe(
        '{"a":1}'
      );
    });

    it('discards v2 connection receipts without assigning them to the next login', async () => {
      const legacy = '@SparkyFitness/enrichedSessions.v2:server-a';
      await AsyncStorage.setItem(legacy, JSON.stringify(['old:m']));
      expect(await hasEnrichedSession(profileA, 'old:m')).toBe(false);
      expect(await AsyncStorage.getItem(legacy)).toBeNull();
    });

    it('never reuses or stores receipts for an unverified run', async () => {
      await markEnrichedSessions(profileA, ['rec:m']);
      await markEnrichedSessions(undefined, ['unverified:m']);
      expect(await hasEnrichedSession(undefined, 'rec:m')).toBe(false);
      expect(await hasAnyEnrichedSessions(undefined)).toBe(false);
      expect((await enrichedSessionOrder(undefined)).size).toBe(0);
      expect(await AsyncStorage.getAllKeys()).toEqual([keyFor(profileA)]);
    });

    it('keeps queued uploads and forced refresh ordering with the initiating profile after restart', async () => {
      await Promise.all([
        markEnrichedSessions(profileA, ['a:m']),
        markEnrichedSessions(profileB, ['b:m']),
        markEnrichedSessions(profileA, ['a2:m']),
      ]);
      _resetEnrichedSessionCacheForTests();
      expect([...(await enrichedSessionOrder(profileB)).keys()]).toEqual([
        'b:m',
      ]);
      expect([...(await enrichedSessionOrder(profileA)).keys()]).toEqual([
        'a:m',
        'a2:m',
      ]);
    });

    it('returns the correct snapshot when two profile reads finish out of order', async () => {
      await AsyncStorage.setItem(keyFor(profileB), JSON.stringify(['b:m']));
      let resolve!: (raw: string | null) => void;
      const delayed = new Promise<string | null>((done) => {
        resolve = done;
      });
      jest.mocked(AsyncStorage.getItem).mockImplementationOnce(() => delayed);
      const a = hasEnrichedSession(profileA, 'a:m');
      expect(await hasEnrichedSession(profileB, 'b:m')).toBe(true);
      resolve(JSON.stringify(['a:m']));
      expect(await a).toBe(true);
      expect(await hasEnrichedSession(profileB, 'a:m')).toBe(false);
    });
  });

  describe('concurrent commits', () => {
    it("does not lose a run's keys to an overlapping run", async () => {
      // Foreground and background runs are not mutually exclusive. Both read
      // the cache, then both write — an unserialised merge computes from a
      // stale base and discards the other run's keys.
      await Promise.all([
        markEnrichedSessions(profileA, ['run-a:m']),
        markEnrichedSessions(profileA, ['run-b:m']),
      ]);

      expect(await hasEnrichedSession(profileA, 'run-a:m')).toBe(true);
      expect(await hasEnrichedSession(profileA, 'run-b:m')).toBe(true);

      _resetEnrichedSessionCacheForTests();
      expect(await hasEnrichedSession(profileA, 'run-a:m')).toBe(true);
      expect(await hasEnrichedSession(profileA, 'run-b:m')).toBe(true);
    });

    it('keeps committing after one commit fails', async () => {
      jest
        .mocked(AsyncStorage.setItem)
        .mockRejectedValueOnce(new Error('disk full'));

      await markEnrichedSessions(profileA, ['run-a:m']);
      await markEnrichedSessions(profileA, ['run-b:m']);

      expect(await hasEnrichedSession(profileA, 'run-b:m')).toBe(true);
    });
  });

  describe('eviction', () => {
    it('keeps the most recently confirmed keys', async () => {
      const keys = Array.from(
        { length: MAX_ENRICHED_SESSION_KEYS + 10 },
        (_, i) => `rec-${i}:m`
      );
      await markEnrichedSessions(profileA, keys);

      expect(await hasEnrichedSession(profileA, 'rec-0:m')).toBe(false);
      expect(
        await hasEnrichedSession(
          profileA,
          `rec-${MAX_ENRICHED_SESSION_KEYS + 9}:m`
        )
      ).toBe(true);
    });

    it('re-adding an existing key moves it to the newest end', async () => {
      await markEnrichedSessions(profileA, ['keep:m']);
      await markEnrichedSessions(
        profileA,
        Array.from(
          { length: MAX_ENRICHED_SESSION_KEYS - 1 },
          (_, i) => `rec-${i}:m`
        )
      );
      await markEnrichedSessions(profileA, ['keep:m']);
      await markEnrichedSessions(profileA, ['newest:m']);

      expect(await hasEnrichedSession(profileA, 'keep:m')).toBe(true);
    });
  });

  it('clearEnrichedSessions drops the active scope', async () => {
    await markEnrichedSessions(profileA, ['rec-1:m']);
    await clearEnrichedSessions(profileA);

    expect(await hasEnrichedSession(profileA, 'rec-1:m')).toBe(false);
    expect(await AsyncStorage.getItem(keyFor(profileA))).toBeNull();
  });

  describe('hasHeartRateTelemetry', () => {
    it('is true for an hr series or a device-reported average', () => {
      expect(
        hasHeartRateTelemetry({ hr_samples: [{ t: 't', bpm: 120 }] })
      ).toBe(true);
      expect(
        hasHeartRateTelemetry({ telemetry: { avg_heart_rate: 118 } })
      ).toBe(true);
    });

    it('is false for non-HR telemetry, which is the #2300 case', () => {
      // A Google Fit walk yields Speed and StepsCadence from its own summary
      // long before the ring's heart rate lands. Treating that as "collected"
      // is what locked the session out for good.
      expect(
        hasHeartRateTelemetry({
          telemetry: { avg_speed_mps: 1.4, avg_cadence: 108 },
          gps_points: [{ t: 't', lat: 1, lon: 2 }],
        })
      ).toBe(false);
    });

    it('is false for an empty bundle or none at all', () => {
      expect(hasHeartRateTelemetry({})).toBe(false);
      expect(hasHeartRateTelemetry({ hr_samples: [] })).toBe(false);
      expect(hasHeartRateTelemetry(null)).toBe(false);
      expect(hasHeartRateTelemetry(undefined)).toBe(false);
    });
  });

  describe('shouldCacheEnrichedSession', () => {
    const baseNow = Date.parse('2026-09-17T12:00:00Z');
    const withHr = { hr_samples: [{ t: 't', bpm: 120 }] };
    const noHr = {};

    it('caches a session that carries heart rate, regardless of age', () => {
      expect(
        shouldCacheEnrichedSession(withHr, '2026-09-17T11:30:00Z', baseNow)
      ).toBe(true);
      expect(
        shouldCacheEnrichedSession(withHr, '2026-09-10T12:00:00Z', baseNow)
      ).toBe(true);
    });

    it('does not cache a recent session that has telemetry but no heart rate (#2300)', () => {
      // The regression the grace window exists for: speed/cadence present,
      // HR still to arrive from the wearable.
      expect(
        shouldCacheEnrichedSession(
          { telemetry: { avg_speed_mps: 1.4, avg_cadence: 108 } },
          '2026-09-17T11:00:00Z',
          baseNow
        )
      ).toBe(false);
    });

    it('does not cache a session without heart rate inside the 24h grace window', () => {
      // 1 hour ago
      expect(
        shouldCacheEnrichedSession(noHr, '2026-09-17T11:00:00Z', baseNow)
      ).toBe(false);

      // 23 hours ago
      expect(
        shouldCacheEnrichedSession(noHr, '2026-09-16T13:00:00Z', baseNow)
      ).toBe(false);

      // Date instance
      expect(
        shouldCacheEnrichedSession(
          noHr,
          new Date('2026-09-17T10:00:00Z'),
          baseNow
        )
      ).toBe(false);
    });

    it('caches a session without heart rate once it is older than the grace window', () => {
      // Exactly 24 hours ago
      expect(
        shouldCacheEnrichedSession(noHr, '2026-09-16T12:00:00Z', baseNow)
      ).toBe(true);

      // 48 hours ago
      expect(
        shouldCacheEnrichedSession(noHr, '2026-09-15T12:00:00Z', baseNow)
      ).toBe(true);
    });

    it('caches as a safe fallback when the session end time is missing or invalid', () => {
      expect(shouldCacheEnrichedSession(noHr, null, baseNow)).toBe(true);
      expect(shouldCacheEnrichedSession(noHr, undefined, baseNow)).toBe(true);
      expect(shouldCacheEnrichedSession(noHr, 'invalid-date', baseNow)).toBe(
        true
      );
    });
  });
});

// Gates whether the manual sync offers to re-send workout details: with an
// empty cache nothing is being skipped, so a forced run and a normal one do
// identical work and the choice would be noise.
describe('hasAnyEnrichedSessions', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    _resetEnrichedSessionCacheForTests();
  });

  it('is false before anything has been collected', async () => {
    expect(await hasAnyEnrichedSessions(profileA)).toBe(false);
  });

  it('is true once a session is recorded', async () => {
    await markEnrichedSessions(profileA, ['rec-1:m']);
    expect(await hasAnyEnrichedSessions(profileA)).toBe(true);
  });

  it('is false again after the cache is cleared', async () => {
    await markEnrichedSessions(profileA, ['rec-1:m']);
    await clearEnrichedSessions(profileA);
    expect(await hasAnyEnrichedSessions(profileA)).toBe(false);
  });

  it('is scoped per server, like the rest of the cache', async () => {
    await markEnrichedSessions(profileA, ['rec-1:m']);
    expect(await hasAnyEnrichedSessions(profileA)).toBe(true);

    _resetEnrichedSessionCacheForTests();
    expect(await hasAnyEnrichedSessions(profileB)).toBe(false);
  });
});

// A forced run bypasses the cache, so the budget alone bounds it. Newest-first
// would re-read the same few every run and never reach the rest of the range;
// ordering by collection recency is what makes successive runs progress.
describe('enrichedSessionOrder', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    _resetEnrichedSessionCacheForTests();
  });

  it('is empty before anything has been collected', async () => {
    expect((await enrichedSessionOrder(profileA)).size).toBe(0);
  });

  it('ranks least recently collected first', async () => {
    await markEnrichedSessions(profileA, ['a:1', 'b:1', 'c:1']);
    const order = await enrichedSessionOrder(profileA);
    expect(order.get('a:1')).toBeLessThan(order.get('b:1') as number);
    expect(order.get('b:1')).toBeLessThan(order.get('c:1') as number);
  });

  it('moves a re-collected session to the back, so the next run skips past it', async () => {
    await markEnrichedSessions(profileA, ['a:1', 'b:1', 'c:1']);
    // A forced run re-reads the oldest, "a", and re-commits it.
    await markEnrichedSessions(profileA, ['a:1']);
    const order = await enrichedSessionOrder(profileA);
    // "b" is now the least recently collected, so the next forced run takes it
    // rather than "a" again.
    expect(order.get('b:1')).toBe(0);
    expect(order.get('a:1')).toBe(2);
  });

  it('leaves a never-collected session outranking every cached one', async () => {
    await markEnrichedSessions(profileA, ['a:1']);
    const order = await enrichedSessionOrder(profileA);
    // Absent from the map: callers rank it -1, ahead of position 0.
    expect(order.has('never-seen:1')).toBe(false);
    expect(order.get('a:1')).toBe(0);
  });
});
