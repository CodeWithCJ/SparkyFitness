import AsyncStorage from '@react-native-async-storage/async-storage';
import { AESEncryptionKey, AESSealedData, aesDecryptAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import WatchConnectivity from '../../modules/watch-connectivity';
import {
  deleteWatchTelemetryForConfig,
  deserializeWatchTelemetry,
  mergeWatchTelemetry,
  readWatchTelemetry,
  serializeWatchTelemetry,
  writeWatchTelemetry,
  __resetWatchTelemetryKeyForTests,
  type WatchTelemetrySessionState,
} from '../../src/utils/watchTelemetryPersistence';

jest.mock('../../modules/watch-connectivity', () => ({
  __esModule: true,
  default: {
    pendingHeartRateBatches: jest.fn(async () => []),
    ackHeartRateBatches: jest.fn(async () => undefined),
  },
}));

const OWNER = 'config-a';
const BUFFER_KEY = `sparky.watchTelemetryBuffer.${OWNER}`;

function create(entryDate: string | null): WatchTelemetrySessionState {
  return {
    samples: new Map(),
    energy: new Map(),
    durations: new Map(),
    durationFromTimeline: false,
    handledBatchClientIds: new Set(),
    hrSources: new Map(),
    entryDate,
    unposted: false,
    endedAt: null,
    attribution: null,
  };
}

function session(
  overrides: Partial<WatchTelemetrySessionState> = {}
): WatchTelemetrySessionState {
  return { ...create('2026-09-25'), ...overrides };
}

describe('watchTelemetryPersistence', () => {
  it('round-trips an unposted session and drops an empty posted one', () => {
    const sessions = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          samples: new Map([
            [
              'ex-1',
              [
                { t: '2026-09-25T15:00:00.000Z', bpm: 120 },
                { t: '2026-09-25T15:00:10.000Z', bpm: 130 },
              ],
            ],
          ]),
          energy: new Map([['ex-1', 12.5]]),
          handledBatchClientIds: new Set(['batch-1']),
          hrSources: new Map<string, 'watch' | 'headphones' | null>([
            ['ex-1', 'headphones'],
            ['ex-2', 'watch'],
            ['ex-3', null],
          ]),
          unposted: true,
          endedAt: 1000,
        }),
      ],
      ['session-empty', session({ entryDate: null })],
    ]);

    const restored = deserializeWatchTelemetry(
      serializeWatchTelemetry(sessions),
      create
    );

    expect([...restored.keys()]).toEqual(['session-1']);
    expect(restored.get('session-1')?.samples.get('ex-1')).toEqual([
      { t: '2026-09-25T15:00:00.000Z', bpm: 120 },
      { t: '2026-09-25T15:00:10.000Z', bpm: 130 },
    ]);
    expect(restored.get('session-1')?.energy.get('ex-1')).toBe(12.5);
    expect(
      restored.get('session-1')?.handledBatchClientIds.has('batch-1')
    ).toBe(true);
    expect(restored.get('session-1')?.unposted).toBe(true);
    expect([...(restored.get('session-1')?.hrSources ?? [])]).toEqual([
      ['ex-1', 'headphones'],
      ['ex-2', 'watch'],
      ['ex-3', null],
    ]);
  });

  it('fills an empty live session from storage and asks for a flush', () => {
    const live = new Map<string, WatchTelemetrySessionState>([
      ['session-1', create('2026-09-25')],
    ]);
    const saved = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          samples: new Map([
            [
              'ex-1',
              [
                { t: '2026-09-25T15:00:00.000Z', bpm: 120 },
                { t: '2026-09-25T15:00:10.000Z', bpm: 130 },
              ],
            ],
          ]),
          handledBatchClientIds: new Set(['batch-1']),
          hrSources: new Map(),
          unposted: true,
        }),
      ],
    ]);

    expect(mergeWatchTelemetry(live, saved, create)).toBe(true);
    expect(live.get('session-1')?.unposted).toBe(true);
    expect(live.get('session-1')?.samples.get('ex-1')).toHaveLength(2);
  });

  it('does not mark a session unposted again after a flush already cleared it', () => {
    const live = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          samples: new Map([
            [
              'ex-1',
              [
                { t: '2026-09-25T15:00:00.000Z', bpm: 120 },
                { t: '2026-09-25T15:00:10.000Z', bpm: 130 },
              ],
            ],
          ]),
          unposted: false,
        }),
      ],
    ]);
    const saved = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          samples: new Map([
            ['ex-1', [{ t: '2026-09-25T15:00:00.000Z', bpm: 120 }]],
          ]),
          unposted: true,
        }),
      ],
    ]);

    expect(mergeWatchTelemetry(live, saved, create)).toBe(false);
    expect(live.get('session-1')?.unposted).toBe(false);
  });

  it('re-arms a session when the saved buffer still has samples the live one does not', () => {
    const live = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          samples: new Map([
            ['ex-1', [{ t: '2026-09-25T15:00:00.000Z', bpm: 120 }]],
          ]),
          unposted: false,
        }),
      ],
    ]);
    const saved = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          samples: new Map([
            [
              'ex-1',
              [
                { t: '2026-09-25T15:00:00.000Z', bpm: 120 },
                { t: '2026-09-25T15:01:00.000Z', bpm: 140 },
              ],
            ],
          ]),
          unposted: true,
        }),
      ],
    ]);

    expect(mergeWatchTelemetry(live, saved, create)).toBe(true);
    expect(live.get('session-1')?.unposted).toBe(true);
    expect(live.get('session-1')?.samples.get('ex-1')).toHaveLength(2);
  });

  it('skips a corrupt session and still restores the valid one', () => {
    const raw = JSON.stringify({
      good: {
        samples: [['ex-1', [{ t: '2026-09-25T15:00:00.000Z', bpm: 120 }]]],
        unposted: true,
      },
      bad: { samples: { 'ex-1': [{ t: 'nope' }] } },
    });

    const restored = deserializeWatchTelemetry(raw, create);

    expect([...restored.keys()]).toEqual(['good']);
    expect(restored.get('good')?.samples.get('ex-1')).toHaveLength(1);
  });

  it('adds a live batch onto the saved energy instead of keeping the larger', () => {
    const live = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          energy: new Map([['ex-1', 4]]),
          handledBatchClientIds: new Set(['batch-new']),
          hrSources: new Map(),
        }),
      ],
    ]);
    const saved = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          energy: new Map([['ex-1', 9]]),
          handledBatchClientIds: new Set(['batch-old']),
          hrSources: new Map(),
          unposted: true,
        }),
      ],
    ]);

    mergeWatchTelemetry(live, saved, create);
    expect(live.get('session-1')?.energy.get('ex-1')).toBe(13);
  });

  it('does not add saved energy whose batches the live session already applied', () => {
    const live = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          energy: new Map([['ex-1', 4]]),
          handledBatchClientIds: new Set(['batch-shared']),
          hrSources: new Map(),
        }),
      ],
    ]);
    const saved = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({
          energy: new Map([['ex-1', 9]]),
          handledBatchClientIds: new Set(['batch-old', 'batch-shared']),
          hrSources: new Map(),
        }),
      ],
    ]);

    mergeWatchTelemetry(live, saved, create);
    expect(live.get('session-1')?.energy.get('ex-1')).toBe(9);
  });

  it('stores ciphertext and reads it back', async () => {
    await writeWatchTelemetry(
      new Map([
        [
          'session-1',
          session({
            unposted: true,
            energy: new Map([['ex-1', 4]]),
          }),
        ],
      ]),
      OWNER
    );

    const stored = await AsyncStorage.getItem(BUFFER_KEY);
    expect(stored?.startsWith('{')).toBe(false);
    const restored = await readWatchTelemetry(create, OWNER);
    expect(restored.get('session-1')?.energy.get('ex-1')).toBe(4);
    expect(restored.get('session-1')?.unposted).toBe(true);
  });

  it('still reads a buffer written before encryption', async () => {
    await AsyncStorage.setItem(
      BUFFER_KEY,
      serializeWatchTelemetry(
        new Map([
          [
            'session-1',
            session({
              samples: new Map([
                ['ex-1', [{ t: '2026-09-25T15:00:00.000Z', bpm: 120 }]],
              ]),
              unposted: true,
            }),
          ],
        ])
      )
    );

    const restored = await readWatchTelemetry(create, OWNER);
    expect(restored.get('session-1')?.samples.get('ex-1')).toHaveLength(1);
  });

  it('leaves the ciphertext in place when the key cannot be read', async () => {
    await AsyncStorage.setItem(BUFFER_KEY, 'sealed-not-plaintext');
    __resetWatchTelemetryKeyForTests();
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(
      new Error('locked')
    );

    await expect(readWatchTelemetry(create, OWNER)).rejects.toThrow('locked');
    expect(await AsyncStorage.getItem(BUFFER_KEY)).toBe('sealed-not-plaintext');
  });

  it('deletes a buffer under the shared key instead of giving it to a config', async () => {
    await AsyncStorage.clear();
    await AsyncStorage.setItem(
      'sparky.watchTelemetryBuffer',
      serializeWatchTelemetry(
        new Map([
          [
            'session-1',
            session({ energy: new Map([['ex-1', 5]]), unposted: true }),
          ],
        ])
      )
    );

    const restored = await readWatchTelemetry(create, OWNER);
    expect(restored.size).toBe(0);
    expect(
      await AsyncStorage.getItem('sparky.watchTelemetryBuffer')
    ).toBeNull();
    expect(await AsyncStorage.getItem(BUFFER_KEY)).toBeNull();
  });

  it('neither reads nor writes telemetry without a server config', async () => {
    await AsyncStorage.clear();
    await writeWatchTelemetry(
      new Map([
        [
          'session-1',
          session({ energy: new Map([['ex-1', 2]]), unposted: true }),
        ],
      ]),
      OWNER
    );

    expect((await readWatchTelemetry(create, null)).size).toBe(0);
    await expect(
      writeWatchTelemetry(
        new Map([['session-1', session({ unposted: true })]]),
        null
      )
    ).rejects.toThrow('no owning server config');
    const mine = await readWatchTelemetry(create, OWNER);
    expect(mine.get('session-1')?.energy.get('ex-1')).toBe(2);
  });

  it("forgets a deleted config's buffer and its queued batches", async () => {
    await AsyncStorage.clear();
    await writeWatchTelemetry(
      new Map([['session-1', session({ unposted: true })]]),
      OWNER
    );
    await writeWatchTelemetry(
      new Map([['session-2', session({ unposted: true })]]),
      'config-b'
    );
    const native = WatchConnectivity as unknown as {
      pendingHeartRateBatches: jest.Mock;
      ackHeartRateBatches: jest.Mock;
    };
    native.pendingHeartRateBatches.mockResolvedValueOnce([
      {
        clientId: 'hr-a',
        ownerId: OWNER,
        sessionId: 's',
        exerciseEntryId: 'e',
        samples: [],
      },
      {
        queueId: 'q-a',
        ownerId: OWNER,
        sessionId: 's',
        exerciseEntryId: 'e',
        samples: [],
      },
      {
        clientId: 'hr-b',
        ownerId: 'config-b',
        sessionId: 's',
        exerciseEntryId: 'e',
        samples: [],
      },
    ]);

    await deleteWatchTelemetryForConfig(OWNER);

    expect(await AsyncStorage.getItem(BUFFER_KEY)).toBeNull();
    expect(
      await AsyncStorage.getItem('sparky.watchTelemetryBuffer.config-b')
    ).not.toBeNull();
    expect(native.ackHeartRateBatches).toHaveBeenCalledWith(['hr-a', 'q-a']);
  });

  it('keeps one account buffer when another account writes', async () => {
    await AsyncStorage.clear();
    const saved = new Map<string, WatchTelemetrySessionState>([
      [
        'session-a',
        session({ energy: new Map([['ex-a', 3]]), unposted: true }),
      ],
    ]);
    await writeWatchTelemetry(saved, 'account-a');
    await writeWatchTelemetry(new Map(), 'account-b');

    const other = await readWatchTelemetry(session, 'account-b');
    const mine = await readWatchTelemetry(session, 'account-a');
    expect(other.size).toBe(0);
    expect(mine.get('session-a')?.energy.get('ex-a')).toBe(3);
  });

  it('lets the later snapshot win when an earlier write is still in flight', async () => {
    const written: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => {};
    const firstWriteStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const setItem = jest.spyOn(AsyncStorage, 'setItem');
    const prevSetItem = setItem.getMockImplementation();
    setItem.mockImplementation(async (_key, value) => {
      written.push(value);
      if (written.length === 1) {
        started();
        await gate;
      }
    });

    const older = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({ unposted: true, energy: new Map([['ex-1', 4]]) }),
      ],
    ]);
    const newer = new Map<string, WatchTelemetrySessionState>([
      [
        'session-1',
        session({ unposted: false, energy: new Map([['ex-1', 4]]) }),
      ],
    ]);

    try {
      const first = writeWatchTelemetry(older, OWNER);
      const second = writeWatchTelemetry(newer, OWNER);
      await firstWriteStarted;
      release();
      await first;
      await second;

      expect(written).toHaveLength(2);
      const plain = await openStored(written[1]);
      expect(written[1].includes('"unposted"')).toBe(false);
      expect(JSON.parse(plain)['session-1'].unposted).toBe(false);
    } finally {
      if (prevSetItem) setItem.mockImplementation(prevSetItem);
      else setItem.mockRestore();
    }
  });

  it('round-trips pendingChunkGroups and clears completed groups with chronological sample sort on merge', () => {
    const first = new Map<string, WatchTelemetrySessionState>([
      [
        'session-chunked',
        session({
          samples: new Map([
            [
              'ex-1',
              [
                { t: '2026-12-10T14:01:00.000Z', bpm: 120 },
                { t: '2026-12-10T14:01:10.000Z', bpm: 122 },
              ],
            ],
          ]),
          handledBatchClientIds: new Set(['grp-1_chunk_1']),
          verifiedEntryIds: new Set(['ex-1']),
          pendingChunkGroups: {
            'ex-1:grp-1': {
              exerciseEntryId: 'ex-1',
              count: 2,
              received: [1],
            },
          },
          unposted: true,
          endedAt: 1000,
        }),
      ],
    ]);

    const restored = deserializeWatchTelemetry(
      serializeWatchTelemetry(first),
      create
    );
    expect(restored.get('session-chunked')?.pendingChunkGroups).toEqual({
      'ex-1:grp-1': {
        exerciseEntryId: 'ex-1',
        count: 2,
        received: [1],
      },
    });

    const live = new Map<string, WatchTelemetrySessionState>([
      [
        'session-chunked',
        session({
          samples: new Map([
            [
              'ex-1',
              [
                { t: '2026-12-10T14:00:00.000Z', bpm: 105 },
                { t: '2026-12-10T14:00:10.000Z', bpm: 110 },
              ],
            ],
          ]),
          handledBatchClientIds: new Set(['grp-1_chunk_0']),
          verifiedEntryIds: new Set(['ex-1']),
          pendingChunkGroups: {
            'ex-1:grp-1': {
              exerciseEntryId: 'ex-1',
              count: 2,
              received: [0],
            },
          },
          unposted: true,
          endedAt: 1000,
        }),
      ],
    ]);

    expect(mergeWatchTelemetry(live, restored, create)).toBe(true);
    expect(live.get('session-chunked')?.pendingChunkGroups).toBeUndefined();
    expect(live.get('session-chunked')?.samples.get('ex-1')).toEqual([
      { t: '2026-12-10T14:00:00.000Z', bpm: 105 },
      { t: '2026-12-10T14:00:10.000Z', bpm: 110 },
      { t: '2026-12-10T14:01:00.000Z', bpm: 120 },
      { t: '2026-12-10T14:01:10.000Z', bpm: 122 },
    ]);

    // Round-trips armedAt, re-arms unposted/shouldFlush, and chronologically sorts out-of-order samples
    // when merge completes the last pending chunk group even without verifiedEntryIds or incoming.unposted
    const withArmed = new Map<string, WatchTelemetrySessionState>([
      [
        'session-armed',
        session({
          samples: new Map([
            ['ex-1', [{ t: '2026-12-10T14:00:00.000Z', bpm: 110 }]],
          ]),
          armedAt: 2_000_000,
          unposted: false,
          endedAt: 2_005_000,
          pendingChunkGroups: {
            'ex-1:grp-2': { exerciseEntryId: 'ex-1', count: 2, received: [0] },
          },
        }),
      ],
    ]);
    const restoredArmed = deserializeWatchTelemetry(
      serializeWatchTelemetry(withArmed),
      create
    );
    expect(restoredArmed.get('session-armed')?.armedAt).toBe(2_000_000);

    const liveArmed = new Map<string, WatchTelemetrySessionState>([
      [
        'session-armed',
        session({
          samples: new Map([
            ['ex-1', [{ t: '2026-12-10T14:01:00.000Z', bpm: 125 }]],
          ]),
          unposted: false,
          pendingChunkGroups: {
            'ex-1:grp-2': { exerciseEntryId: 'ex-1', count: 2, received: [1] },
          },
        }),
      ],
    ]);
    expect(mergeWatchTelemetry(liveArmed, restoredArmed, create)).toBe(true);
    expect(liveArmed.get('session-armed')?.unposted).toBe(true);
    expect(liveArmed.get('session-armed')?.armedAt).toBe(2_000_000);
    expect(liveArmed.get('session-armed')?.pendingChunkGroups).toBeUndefined();
    expect(liveArmed.get('session-armed')?.samples.get('ex-1')).toEqual([
      { t: '2026-12-10T14:00:00.000Z', bpm: 110 },
      { t: '2026-12-10T14:01:00.000Z', bpm: 125 },
    ]);
  });

  it('round-trips pendingChunkGroups firstSeenAt (taking earliest on merge), ownerId, and inFlightSessions unposted override', async () => {
    const saved = new Map<string, WatchTelemetrySessionState>([
      [
        'session-meta',
        session({
          samples: new Map([
            [
              'ex-1',
              [
                { t: '2026-12-10T14:00:00.000Z', bpm: 108 },
                { t: '2026-12-10T14:00:30.000Z', bpm: 112 },
              ],
            ],
          ]),
          ownerId: OWNER,
          verifiedEntryIds: new Set(['ex-1']),
          pendingChunkGroups: {
            'ex-1:grp-meta': {
              exerciseEntryId: 'ex-1',
              count: 3,
              received: [0],
              firstSeenAt: 100_000,
            },
          },
          unposted: false,
          endedAt: 105_000,
        }),
      ],
    ]);

    // When a session is in-flight, serializeWatchTelemetry and writeWatchTelemetry
    // must persist `unposted: true` even though in-memory `session.unposted` is false.
    const inFlightMap = new Map<string, number>([['session-meta', 1]]);
    const serializedInFlight = serializeWatchTelemetry(saved, inFlightMap);
    const restoredInFlight = deserializeWatchTelemetry(
      serializedInFlight,
      create
    );
    expect(restoredInFlight.get('session-meta')?.unposted).toBe(true);
    expect(restoredInFlight.get('session-meta')?.ownerId).toBe(OWNER);
    expect(restoredInFlight.get('session-meta')?.pendingChunkGroups).toEqual({
      'ex-1:grp-meta': {
        exerciseEntryId: 'ex-1',
        count: 3,
        received: [0],
        firstSeenAt: 100_000,
      },
    });

    await writeWatchTelemetry(saved, OWNER, inFlightMap);
    const readBackInFlight = await readWatchTelemetry(create, OWNER);
    expect(readBackInFlight.get('session-meta')?.unposted).toBe(true);
    expect(readBackInFlight.get('session-meta')?.ownerId).toBe(OWNER);

    // Once the in-flight POST settles, saving without it persists `unposted: false`.
    await writeWatchTelemetry(saved, OWNER, new Map());
    const readBackSettled = await readWatchTelemetry(create, OWNER);
    expect(readBackSettled.get('session-meta')?.unposted).toBe(false);

    // Merge preserves the earliest `firstSeenAt` and retains `ownerId`.
    const live = new Map<string, WatchTelemetrySessionState>([
      [
        'session-meta',
        session({
          pendingChunkGroups: {
            'ex-1:grp-meta': {
              exerciseEntryId: 'ex-1',
              count: 3,
              received: [1],
              firstSeenAt: 140_000,
            },
          },
          unposted: true,
        }),
      ],
    ]);
    expect(mergeWatchTelemetry(live, restoredInFlight, create)).toBe(true);
    expect(live.get('session-meta')?.ownerId).toBe(OWNER);
    expect(live.get('session-meta')?.pendingChunkGroups).toEqual({
      'ex-1:grp-meta': {
        exerciseEntryId: 'ex-1',
        count: 3,
        received: [0, 1],
        firstSeenAt: 100_000,
      },
    });

    // Legacy persisted detached sessions without `ownerId` are stamped on read.
    const legacy = new Map<string, WatchTelemetrySessionState>([
      [
        'session-legacy-detached',
        session({
          verifiedEntryIds: new Set(['ex-1']),
          unposted: true,
          endedAt: 200_000,
        }),
      ],
    ]);
    await writeWatchTelemetry(legacy, OWNER);
    const restoredLegacy = await readWatchTelemetry(create, OWNER);
    expect(restoredLegacy.get('session-legacy-detached')?.ownerId).toBe(OWNER);
  });

  it('persists, caps, restores, and merges releasedChunkGroups across restarts', async () => {
    const manyReleased = Array.from({ length: 70 }, (_, i) => `ex-1:grp-${i}`);
    const sessions = new Map<string, WatchTelemetrySessionState>([
      [
        'session-rel',
        session({
          samples: new Map([
            ['ex-1', [{ t: '2026-04-20T09:00:00Z', bpm: 130 }]],
          ]),
          releasedChunkGroups: manyReleased,
          unposted: false,
        }),
      ],
    ]);

    await writeWatchTelemetry(sessions, OWNER);
    const restored = await readWatchTelemetry(create, OWNER);
    const restoredReleased = restored.get('session-rel')?.releasedChunkGroups;
    expect(restoredReleased).toHaveLength(64);
    expect(restoredReleased?.[0]).toBe('ex-1:grp-6');
    expect(restoredReleased?.[63]).toBe('ex-1:grp-69');

    // Merging restored release markers clears a matching pending group created
    // by a late chunk that arrived before restore completed and triggers flush.
    const live = new Map<string, WatchTelemetrySessionState>([
      [
        'session-rel',
        session({
          pendingChunkGroups: {
            'ex-1:grp-69': {
              exerciseEntryId: 'ex-1',
              count: 2,
              received: [1],
              firstSeenAt: 500_000,
            },
            'ex-1:grp-active': {
              exerciseEntryId: 'ex-1',
              count: 2,
              received: [0],
              firstSeenAt: 500_000,
            },
          },
          unposted: false,
        }),
      ],
    ]);
    expect(mergeWatchTelemetry(live, restored, create)).toBe(true);
    expect(live.get('session-rel')?.releasedChunkGroups).toContain(
      'ex-1:grp-69'
    );
    expect(
      live.get('session-rel')?.pendingChunkGroups?.['ex-1:grp-69']
    ).toBeUndefined();
    expect(
      live.get('session-rel')?.pendingChunkGroups?.['ex-1:grp-active']
    ).toBeDefined();
    expect(live.get('session-rel')?.unposted).toBe(true);

    // A session carrying only releasedChunkGroups (no samples/energy/durations/pending)
    // still persists and restores its release markers cleanly.
    const markersOnly = new Map<string, WatchTelemetrySessionState>([
      [
        'session-markers-only',
        session({
          releasedChunkGroups: ['ex-1:grp-only'],
          unposted: false,
        }),
      ],
    ]);
    const rawMarkersOnly = serializeWatchTelemetry(markersOnly);
    const restoredMarkersOnly = deserializeWatchTelemetry(
      rawMarkersOnly,
      create
    );
    expect(
      restoredMarkersOnly.get('session-markers-only')?.releasedChunkGroups
    ).toEqual(['ex-1:grp-only']);
  });
});

async function openStored(stored: string): Promise<string> {
  const encoded = await SecureStore.getItemAsync('sparky.watchTelemetryKey');
  const key = await AESEncryptionKey.import(encoded ?? '', 'base64');
  const bytes = (await aesDecryptAsync(
    AESSealedData.fromCombined(stored),
    key
  )) as Uint8Array;
  return new TextDecoder().decode(bytes);
}
