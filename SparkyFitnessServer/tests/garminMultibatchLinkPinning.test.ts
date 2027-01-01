import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import externalProviderRepository from '../models/externalProviderRepository.js';
import { getRunProgram } from '../models/runProgramRepository.js';
import { getWorkoutPlanTemplateById } from '../models/workoutPlanTemplateRepository.js';
import { getWorkoutPresetById } from '../models/workoutPresetRepository.js';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('../models/trainingBreakRepository.js', () => ({
  listTrainingBreaks: async () => [],
}));
vi.mock('axios', () => ({
  default: {
    create: () => ({ post }),
    isAxiosError: (err: unknown) =>
      Boolean(err && typeof err === 'object' && 'isAxiosError' in err),
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'test-key',
  encrypt: vi.fn(async (plain: string) => ({
    encryptedText: `enc:${plain}`,
    iv: 'iv',
    tag: 'tag',
  })),
  decrypt: vi.fn(),
}));
vi.mock('../models/externalProviderRepository.js', () => ({
  default: {
    getExternalDataProviderByUserIdAndProviderTypes: vi.fn(),
    getExternalDataProvidersByUserId: vi.fn(),
    pinOwnGarminProviderSnapshot: vi.fn(),
    replaceGarminTokensIfUnchanged: vi.fn(),
    updateExternalDataProvider: vi.fn(),
    upsertGarminConnectProvider: vi.fn(),
    createExternalDataProvider: vi.fn(),
  },
}));
vi.mock('../models/garminPersonalApiRepository.js', () => ({
  getGarminConnection: vi.fn(),
  refreshPersonalApiToken: vi.fn(),
  saveGarminPersonalApiConnection: vi.fn(),
  clearGarminPersonalApiCredentials: vi.fn(),
}));
vi.mock('../models/garminWaterPushRepository.js', () => ({
  setPushSetting: vi.fn().mockResolvedValue(false),
  clearPushes: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../models/runProgramRepository.js', () => ({
  getRunProgram: vi.fn(),
}));
vi.mock('../models/workoutPlanTemplateRepository.js', () => ({
  getActiveWorkoutPlanForDate: vi.fn(),
  getWorkoutPlanTemplateById: vi.fn(),
}));
vi.mock('../models/workoutPresetRepository.js', () => ({
  getWorkoutPresetById: vi.fn(),
}));

const { getGarminConnection } =
  await import('../models/garminPersonalApiRepository.js');
const { default: garminConnectService } =
  await import('../integrations/garminconnect/garminConnectService.js');
const { pushRunProgramWeekToGarmin, pushWorkoutPlanToGarmin } =
  await import('../services/garminWorkoutPushService.js');

interface StoredGarminRow {
  id: string;
  provider_name: string;
  user_id: string;
  external_user_id: string | null;
  garth_dump: string | null;
}

function makeTokens(guid: string | null, seq: number) {
  const claims: Record<string, unknown> = { exp: 1790000000 + seq };
  if (guid) claims.garmin_guid = guid;
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64');
  return {
    di_token: `h.${payload}.s${seq}`,
    di_refresh_token: `ref-${seq}`,
    di_client_id: 'client-1',
  };
}

function runResults(
  workouts: { date: string; name: string }[],
  offset = 0,
  newTokens?: ReturnType<typeof makeTokens>
) {
  return {
    data: {
      results: workouts.map((w, idx) => ({
        date: w.date,
        name: w.name,
        workout_id: offset + idx + 1,
        replaced: false,
      })),
      ...(newTokens ? { new_tokens: newTokens } : {}),
    },
  };
}

function strengthResults(
  workouts: { name: string; dates: string[] }[],
  offset = 0,
  newTokens?: ReturnType<typeof makeTokens>
) {
  return {
    data: {
      results: workouts.map((w, idx) => ({
        name: w.name,
        workout_id: offset + idx + 1,
        replaced: false,
        scheduled: w.dates,
        unmatched: [],
      })),
      ...(newTokens ? { new_tokens: newTokens } : {}),
    },
  };
}

describe('multi-batch Garmin workout push link pinning', () => {
  let activeRow: StoredGarminRow | null;
  let extraRows: StoredGarminRow[];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));

    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'guid-account-a',
      garth_dump: JSON.stringify(makeTokens('guid-account-a', 1)),
    };
    extraRows = [
      {
        id: 'prov-public-other',
        provider_name: 'garmin',
        user_id: 'other-user',
        external_user_id: 'guid-other',
        garth_dump: JSON.stringify(makeTokens('guid-other', 99)),
      },
    ];

    vi.mocked(
      externalProviderRepository.getExternalDataProvidersByUserId
    ).mockImplementation(
      async () => [...extraRows, ...(activeRow ? [activeRow] : [])] as never
    );
    vi.mocked(
      externalProviderRepository.getExternalDataProviderByUserIdAndProviderTypes
    ).mockImplementation(async () => activeRow as never);
    vi.mocked(getGarminConnection).mockImplementation(async () =>
      activeRow?.garth_dump
        ? {
            providerType: 'garmin',
            garthDump: activeRow.garth_dump,
            apiKey: null,
            accessToken: null,
            tokenExpiresAt: null,
          }
        : null
    );
    vi.mocked(
      externalProviderRepository.upsertGarminConnectProvider
    ).mockImplementation(async (updateData) => {
      const plain =
        (updateData.encrypted_garth_dump as string | undefined)?.replace(
          /^enc:/,
          ''
        ) ??
        activeRow?.garth_dump ??
        null;
      activeRow = {
        id: activeRow?.id ?? 'prov-1',
        provider_name: activeRow?.provider_name ?? 'garmin',
        user_id: updateData.user_id,
        external_user_id: updateData.external_user_id,
        garth_dump: plain,
      };
      return activeRow as never;
    });
    vi.mocked(
      externalProviderRepository.updateExternalDataProvider
    ).mockImplementation(async (_id, _userId, updateData) => {
      if (!activeRow) return null as never;
      const plain =
        (updateData.encrypted_garth_dump as string | undefined)?.replace(
          /^enc:/,
          ''
        ) ?? activeRow.garth_dump;
      activeRow = {
        ...activeRow,
        external_user_id: updateData.external_user_id,
        garth_dump: plain,
      };
      return activeRow as never;
    });
    vi.mocked(
      externalProviderRepository.pinOwnGarminProviderSnapshot
    ).mockImplementation(
      async (userId, generationId, shouldAssignGeneration) => {
        if (!activeRow?.garth_dump || activeRow.user_id !== userId) {
          return null;
        }
        const garthDump = activeRow.garth_dump;
        const current =
          typeof activeRow.external_user_id === 'string'
            ? activeRow.external_user_id
            : null;
        const synthetic = `garmin_user_${userId}`;
        const isAssignable =
          current === null || current === '' || current === synthetic;
        let nextExternalUserId = current;
        if (isAssignable && shouldAssignGeneration(current, garthDump)) {
          activeRow = {
            ...activeRow,
            external_user_id: generationId,
          };
          nextExternalUserId = generationId;
        }
        return {
          id: activeRow.id,
          user_id: activeRow.user_id,
          external_user_id: nextExternalUserId,
          garth_dump: garthDump,
        };
      }
    );
    vi.mocked(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).mockImplementation(async (userId, sentTokens, update, expectedLink) => {
      if (!activeRow?.garth_dump) return false;
      if (
        expectedLink?.providerId &&
        activeRow.id !== expectedLink.providerId
      ) {
        return false;
      }
      if (
        expectedLink?.externalUserId !== undefined &&
        activeRow.external_user_id !== expectedLink.externalUserId
      ) {
        return false;
      }
      if (activeRow.garth_dump !== sentTokens) return false;
      const plain = update.encrypted_garth_dump?.replace(/^enc:/, '') ?? '';
      const synthetic = `garmin_user_${userId}`;
      const isPerLinkSynthetic =
        typeof activeRow.external_user_id === 'string' &&
        activeRow.external_user_id.startsWith(`${synthetic}_`);
      const nextExternalUserId =
        isPerLinkSynthetic ||
        (update.external_user_id === synthetic &&
          activeRow.external_user_id &&
          activeRow.external_user_id !== synthetic)
          ? activeRow.external_user_id
          : update.external_user_id;
      activeRow = {
        ...activeRow,
        garth_dump: plain,
        external_user_id: nextExternalUserId,
      };
      return true;
    });

    vi.mocked(getRunProgram).mockResolvedValue({
      id: 'p1',
      program_id: 'custom:10k',
      name: '10K build',
      activity: 'run',
      enabled: true,
      next_index: 0,
      workouts: Array.from({ length: 20 }, (_, i) => ({
        week: Math.floor(i / 7),
        day: i % 7,
        plan: {
          style: 'fastEasy',
          steps: [{ kind: 'work', seconds: 600 }],
        },
      })),
      adjustment_log: [],
      effort_log: [],
      completion_log: [],
      run_days: [0, 1, 2, 3, 4, 5, 6],
      start_date: null,
      end_date: null,
      last_done_date: null,
      updated_at: '2026-12-01T00:00:00.000Z',
    });
    vi.mocked(getWorkoutPlanTemplateById).mockResolvedValue({
      id: 9,
      schedule_type: 'weekly',
      start_date: '2026-11-01',
      end_date: null,
      assignments: Array.from({ length: 25 }, (_, i) => ({
        id: i + 1,
        day_of_week: i < 20 ? 1 : 4,
        workout_preset_id: 100 + i,
      })),
    });
    vi.mocked(getWorkoutPresetById).mockImplementation(async (id) => ({
      name: `Preset ${id}`,
      user_id: 'user-1',
      exercises: [
        {
          exercise_name: 'Squat',
          sets: [{ reps: 5, weight: '100', duration: null, rest_time: 120 }],
        },
      ],
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pins at route entry, refuses missing garth_dump, and throws 409 on pre-batch-1 unlink', async () => {
    activeRow = { ...activeRow!, garth_dump: null };
    expect(
      await garminConnectService.pinGarminLinkSession('user-1')
    ).toBeNull();

    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'guid-account-a',
      garth_dump: JSON.stringify(makeTokens('guid-account-a', 1)),
    };
    const session = await garminConnectService.pinGarminLinkSession('user-1');
    expect(session?.pinned?.providerId).toBe('prov-1');

    activeRow = null;
    await expect(
      pushRunProgramWeekToGarmin('user-1', 'user-1', false, 'program', session!)
    ).rejects.toMatchObject({
      name: 'GarminLinkChangedError',
      reason: 'link_removed',
      statusCode: 409,
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('completes all run-program and strength-plan batches across normal token refreshes', async () => {
    const refreshed = makeTokens('guid-account-a', 2);
    const refreshedRaw = JSON.stringify(refreshed);
    const sentTokens: string[] = [];

    post.mockImplementation(
      async (
        _url,
        body: { tokens: string; workouts: { date: string; name: string }[] }
      ) => {
        sentTokens.push(body.tokens);
        return runResults(
          body.workouts,
          sentTokens.length * 100,
          sentTokens.length === 1 ? refreshed : undefined
        );
      }
    );

    const runResult = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(2);
    expect(sentTokens[1]).toBe(refreshedRaw);
    expect(runResult.status === 'pushed' && runResult.workouts).toHaveLength(
      20
    );
    expect(runResult.status === 'pushed' && runResult.partial).toBeUndefined();

    post.mockReset();
    const refreshed3 = makeTokens('guid-account-a', 3);
    const strengthTokens: string[] = [];
    post.mockImplementation(
      async (
        _url,
        body: { tokens: string; workouts: { name: string; dates: string[] }[] }
      ) => {
        strengthTokens.push(body.tokens);
        return strengthResults(
          body.workouts,
          strengthTokens.length * 100,
          strengthTokens.length === 1 ? refreshed3 : undefined
        );
      }
    );

    const planResult = await pushWorkoutPlanToGarmin('user-1', 9, 4);
    expect(post).toHaveBeenCalledTimes(2);
    expect(strengthTokens[1]).toBe(JSON.stringify(refreshed3));
    expect(planResult.status === 'pushed' && planResult.workouts).toHaveLength(
      25
    );
    expect(
      planResult.status === 'pushed' && planResult.partial
    ).toBeUndefined();
  });

  it('stops remaining batches and reports batch 1 when unlinked mid-send (run & strength)', async () => {
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        activeRow = null;
        return runResults(body.workouts);
      }
    );
    const runResult = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(runResult).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_removed',
      remainingWorkouts: 6,
    });
    expect(runResult.status === 'pushed' && runResult.workouts).toHaveLength(
      14
    );

    post.mockReset();
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'guid-account-a',
      garth_dump: JSON.stringify(makeTokens('guid-account-a', 1)),
    };
    post.mockImplementation(
      async (_url, body: { workouts: { name: string; dates: string[] }[] }) => {
        activeRow = null;
        return strengthResults(body.workouts);
      }
    );
    const planResult = await pushWorkoutPlanToGarmin('user-1', 9, 4);
    expect(post).toHaveBeenCalledTimes(1);
    expect(planResult).toMatchObject({
      status: 'pushed',
      from: '2026-12-07',
      to: '2026-12-28',
      partial: true,
      stoppedReason: 'link_removed',
      remainingWorkouts: 5,
    });
    expect(planResult.status === 'pushed' && planResult.workouts).toHaveLength(
      20
    );
  });

  it('stops before batch 2 and never writes to account B on in-place or new-row replacement', async () => {
    const accountBTokens = JSON.stringify(makeTokens('guid-account-b', 1));
    post.mockImplementation(
      async (
        _url,
        body: { tokens: string; workouts: { date: string; name: string }[] }
      ) => {
        expect(body.tokens).not.toBe(accountBTokens);
        activeRow = {
          id: 'prov-1',
          provider_name: 'garmin',
          user_id: 'user-1',
          external_user_id: 'guid-account-b',
          garth_dump: accountBTokens,
        };
        return runResults(body.workouts, 0, makeTokens('guid-account-a', 2));
      }
    );

    const runResult = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(activeRow?.external_user_id).toBe('guid-account-b');
    expect(activeRow?.garth_dump).toBe(accountBTokens);
    expect(runResult).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 6,
    });

    // Unlink + relink (same Garmin GUID, new provider row id) on strength plan.
    post.mockReset();
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'guid-account-a',
      garth_dump: JSON.stringify(makeTokens('guid-account-a', 1)),
    };
    post.mockImplementation(
      async (_url, body: { workouts: { name: string; dates: string[] }[] }) => {
        activeRow = {
          id: 'prov-2',
          provider_name: 'garmin',
          user_id: 'user-1',
          external_user_id: 'guid-account-a',
          garth_dump: JSON.stringify(makeTokens('guid-account-a', 5)),
        };
        return strengthResults(body.workouts);
      }
    );
    const planResult = await pushWorkoutPlanToGarmin('user-1', 9, 4);
    expect(post).toHaveBeenCalledTimes(1);
    expect(planResult).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 5,
    });
  });

  it('preserves batch 1, refuses to persist or repin, and stops batch 2 when refresh returns a conflicting verified garmin_guid', async () => {
    const originalTokens = activeRow!.garth_dump;
    const conflictingTokens = makeTokens('guid-account-b', 2);
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) =>
        runResults(body.workouts, 0, conflictingTokens)
    );

    const session = await garminConnectService.pinGarminLinkSession('user-1');
    const result = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program',
      session!
    );

    expect(post).toHaveBeenCalledTimes(1);
    expect(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).not.toHaveBeenCalled();
    expect(activeRow?.external_user_id).toBe('guid-account-a');
    expect(activeRow?.garth_dump).toBe(originalTokens);
    expect(session?.pinned?.externalUserId).toBe('guid-account-a');
    expect(result).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 6,
    });
    expect(result.status === 'pushed' && result.workouts).toHaveLength(14);
  });

  it('allows concurrent same-account sync refresh on a synthetic row and stops on handleGarminTokens relink', async () => {
    // 1. Synthetic row where a concurrent sync refreshes tokens & upgrades to verified GUID
    //    (causing CAS saved === false on batch 1) -> batch 2 still succeeds.
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1',
      garth_dump: JSON.stringify(makeTokens(null, 1)),
    };
    let batch = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        batch += 1;
        if (batch === 1) {
          // Concurrent sync already saved refreshed tokens with the verified GUID
          // while preserving the link's per-link synthetic generation id.
          activeRow = {
            ...activeRow!,
            garth_dump: JSON.stringify(makeTokens('guid-account-a', 2)),
          };
          return runResults(body.workouts, 0, makeTokens('guid-account-a', 3));
        }
        return runResults(body.workouts, 100);
      }
    );

    const upgraded = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(2);
    expect(upgraded.status === 'pushed' && upgraded.workouts).toHaveLength(20);
    expect(upgraded.status === 'pushed' && upgraded.partial).toBeUndefined();

    // 2. Synthetic row where a concurrent same-account sync rotates synthetic tokens
    //    (still no GUID) -> batch 2 still succeeds without a false positive.
    post.mockReset();
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1',
      garth_dump: JSON.stringify(makeTokens(null, 10)),
    };
    batch = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        batch += 1;
        if (batch === 1) {
          activeRow = {
            ...activeRow!,
            garth_dump: JSON.stringify(makeTokens(null, 11)),
          };
        }
        return runResults(body.workouts, batch * 100);
      }
    );
    const concurrentSynthetic = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(2);
    expect(
      concurrentSynthetic.status === 'pushed' && concurrentSynthetic.workouts
    ).toHaveLength(20);

    // 3. Explicit in-place relink via handleGarminTokens without garmin_guid gets a
    //    distinct synthetic link id -> batch 2 stops with link_changed.
    post.mockReset();
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1_initial',
      garth_dump: JSON.stringify(makeTokens(null, 20)),
    };
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        await garminConnectService.handleGarminTokens(
          'user-1',
          makeTokens(null, 21)
        );
        return runResults(body.workouts);
      }
    );
    const relinked = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(relinked).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 6,
    });
  });

  it('revalidates the pinned link before retrying after a transient failure', async () => {
    vi.useRealTimers();
    const setTimeoutSpy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((cb: () => void) => {
        cb();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout);

    try {
      let calls = 0;
      post.mockImplementation(
        async (_url, body: { workouts: { date: string; name: string }[] }) => {
          calls += 1;
          if (calls === 1) {
            return runResults(body.workouts);
          }
          // Batch 2 first attempt fails transiently; user unlinks before retry.
          activeRow = null;
          throw Object.assign(new Error('socket reset'), {
            isAxiosError: true,
            code: 'ECONNRESET',
          });
        }
      );

      const result = await pushRunProgramWeekToGarmin(
        'user-1',
        'user-1',
        false,
        'program'
      );
      // Batch 1 (call 1) + Batch 2 initial attempt (call 2); retry was blocked by revalidation.
      expect(post).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({
        status: 'pushed',
        partial: true,
        stoppedReason: 'link_removed',
        remainingWorkouts: 6,
      });
    } finally {
      setTimeoutSpy.mockRestore();
    }
  });

  it('does not discard accepted batch results if persisting refreshed tokens fails', async () => {
    vi.mocked(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).mockRejectedValueOnce(new Error('db blip'));

    let calls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        calls += 1;
        return runResults(
          body.workouts,
          calls * 100,
          calls === 1 ? makeTokens('guid-account-a', 2) : undefined
        );
      }
    );

    const result = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(2);
    expect(result.status === 'pushed' && result.workouts).toHaveLength(20);
  });

  it('keeps synthetic pin when refreshed GUID persistence fails or CAS skips without advancing the stored row', async () => {
    // 1. Persistence throws on a synthetic row receiving GUID A -> row stays
    //    synthetic, pin stays synthetic, and batch 2 completes without false link_changed.
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1',
      garth_dump: JSON.stringify(makeTokens(null, 1)),
    };
    vi.mocked(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).mockRejectedValueOnce(new Error('db write failed'));

    let calls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        calls += 1;
        return runResults(
          body.workouts,
          calls * 100,
          calls === 1 ? makeTokens('guid-account-a', 2) : undefined
        );
      }
    );

    const afterThrow = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(2);
    expect(afterThrow.status === 'pushed' && afterThrow.workouts).toHaveLength(
      20
    );
    expect(
      afterThrow.status === 'pushed' && afterThrow.partial
    ).toBeUndefined();

    // 2. CAS returns saved === false while stored row remains synthetic (another
    //    sync rotated synthetic tokens without a GUID) -> pin stays synthetic and
    //    batch 2 still completes on a strength plan.
    post.mockReset();
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1',
      garth_dump: JSON.stringify(makeTokens(null, 10)),
    };
    calls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { name: string; dates: string[] }[] }) => {
        calls += 1;
        if (calls === 1) {
          activeRow = {
            ...activeRow!,
            garth_dump: JSON.stringify(makeTokens(null, 11)),
          };
          return strengthResults(
            body.workouts,
            calls * 100,
            makeTokens('guid-account-a', 12)
          );
        }
        return strengthResults(body.workouts, calls * 100);
      }
    );

    const afterSkip = await pushWorkoutPlanToGarmin('user-1', 9, 4);
    expect(post).toHaveBeenCalledTimes(2);
    expect(afterSkip.status === 'pushed' && afterSkip.workouts).toHaveLength(
      25
    );
    expect(afterSkip.status === 'pushed' && afterSkip.partial).toBeUndefined();
  });

  it('allows concurrent same-account refresh GUID upgrade when batch 1 returns no tokens, while stopping explicit relinks', async () => {
    const initialTokens = JSON.stringify(makeTokens(null, 1));
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1_orig',
      garth_dump: initialTokens,
    };

    let runCalls = 0;
    post.mockImplementation(
      async (
        url: string,
        body: { workouts?: { date: string; name: string }[] }
      ) => {
        if (url.endsWith('/data/health_and_wellness')) {
          return {
            data: { data: {}, new_tokens: makeTokens('guid-account-a', 2) },
          };
        }
        runCalls += 1;
        if (runCalls === 1) {
          // Concurrent same-account sync refreshes tokens and upgrades the row
          // to a verified GUID while batch 1 returns no new_tokens.
          await garminConnectService.fetchGarminHealthAndWellnessChunk(
            'user-1',
            '2026-12-07',
            '2026-12-07'
          );
        }
        return runResults(body.workouts ?? [], runCalls * 100);
      }
    );

    const upgraded = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(runCalls).toBe(2);
    expect(upgraded.status === 'pushed' && upgraded.workouts).toHaveLength(20);
    expect(upgraded.status === 'pushed' && upgraded.partial).toBeUndefined();

    // Control: explicit relink via handleGarminTokens (even to the SAME GUID A)
    // replaces the per-link synthetic generation id and stops batch 2 with link_changed.
    post.mockReset();
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1_orig',
      garth_dump: JSON.stringify(makeTokens(null, 20)),
    };
    runCalls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        runCalls += 1;
        if (runCalls === 1) {
          await garminConnectService.handleGarminTokens(
            'user-1',
            makeTokens('guid-account-a', 21)
          );
          // Even when batch 1 also returns GUID A, skipped-CAS reconciliation
          // must detect that the per-link generation id changed and stop batch 2.
          return runResults(
            body.workouts,
            100,
            makeTokens('guid-account-a', 22)
          );
        }
        return runResults(body.workouts, runCalls * 100);
      }
    );

    const relinked = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(relinked).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 6,
    });

    // Control 2 (conflicting GUID evidence on skipped CAS): batch 1 starts on
    // per-link synthetic S, concurrent refresh persists GUID B on S, and batch 1
    // returns GUID A -> reconciliation detects A !== B and stops batch 2.
    post.mockReset();
    const sTokens = JSON.stringify(makeTokens(null, 30));
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1_conflict',
      garth_dump: sTokens,
    };
    runCalls = 0;
    post.mockImplementation(
      async (
        url: string,
        body: { workouts?: { date: string; name: string }[] }
      ) => {
        if (url.endsWith('/data/health_and_wellness')) {
          return {
            data: { data: {}, new_tokens: makeTokens('guid-account-b', 31) },
          };
        }
        runCalls += 1;
        if (runCalls === 1) {
          await garminConnectService.fetchGarminHealthAndWellnessChunk(
            'user-1',
            '2026-12-07',
            '2026-12-07'
          );
          return runResults(
            body.workouts ?? [],
            100,
            makeTokens('guid-account-a', 32)
          );
        }
        return runResults(body.workouts ?? [], 200);
      }
    );

    const conflictResult = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(runCalls).toBe(1);
    expect(conflictResult).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 6,
    });
  });

  it('rejects explicit same-GUID relink after a per-link synthetic row learned that GUID', async () => {
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1_orig',
      garth_dump: JSON.stringify(makeTokens('guid-account-a', 1)),
    };

    let runCalls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        runCalls += 1;
        if (runCalls === 1) {
          // Explicit login to the same GUID replaces stored synthetic id S with guid-account-a.
          await garminConnectService.handleGarminTokens(
            'user-1',
            makeTokens('guid-account-a', 2)
          );
        }
        return runResults(body.workouts, runCalls * 100);
      }
    );

    const result = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(runCalls).toBe(1);
    expect(result).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 6,
    });
  });

  it('promotes generic or null unverified pins at pin time so concurrent GUID refreshes continue', async () => {
    for (const initialExternalUserId of ['garmin_user_user-1', null]) {
      post.mockReset();
      activeRow = {
        id: 'prov-1',
        provider_name: 'garmin',
        user_id: 'user-1',
        external_user_id: initialExternalUserId,
        garth_dump: JSON.stringify(makeTokens(null, 1)),
      };

      let runCalls = 0;
      post.mockImplementation(
        async (
          url: string,
          body: { workouts?: { date: string; name: string }[] }
        ) => {
          if (url.endsWith('/data/health_and_wellness')) {
            return {
              data: { data: {}, new_tokens: makeTokens('guid-account-a', 2) },
            };
          }
          runCalls += 1;
          if (runCalls === 1) {
            await garminConnectService.fetchGarminHealthAndWellnessChunk(
              'user-1',
              '2026-12-07',
              '2026-12-07'
            );
          }
          return runResults(body.workouts ?? [], runCalls * 100);
        }
      );

      const session = await garminConnectService.pinGarminLinkSession('user-1');
      expect(session?.pinned?.storedExternalUserId).toMatch(
        /^garmin_user_user-1_/
      );
      const result = await pushRunProgramWeekToGarmin(
        'user-1',
        'user-1',
        false,
        'program',
        session!
      );
      expect(runCalls).toBe(2);
      expect(result.status === 'pushed' && result.workouts).toHaveLength(20);
      expect(result.status === 'pushed' && result.partial).toBeUndefined();
      expect(activeRow?.external_user_id).toBe(
        session?.pinned?.storedExternalUserId
      );
    }
  });

  it('keeps a verified per-link synthetic pin when a same-link refresh omits garmin_guid', async () => {
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1_orig',
      garth_dump: JSON.stringify(makeTokens('guid-account-a', 1)),
    };

    let runCalls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        runCalls += 1;
        // Batch 1 refreshes tokens without garmin_guid while row preserves S.
        return runResults(
          body.workouts,
          runCalls * 100,
          runCalls === 1 ? makeTokens(null, 2) : undefined
        );
      }
    );

    const session = await garminConnectService.pinGarminLinkSession('user-1');
    expect(session?.pinned).toMatchObject({
      externalUserId: 'guid-account-a',
      storedExternalUserId: 'garmin_user_user-1_orig',
      hasVerifiedExternalUserId: true,
    });
    const result = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program',
      session!
    );
    expect(runCalls).toBe(2);
    expect(result.status === 'pushed' && result.workouts).toHaveLength(20);
    expect(result.status === 'pushed' && result.partial).toBeUndefined();
    expect(activeRow?.external_user_id).toBe('garmin_user_user-1_orig');

    // Control: after an unverified refresh on S, a conflicting verified GUID B
    // in the next refresh is still rejected and aborts remaining batches.
    post.mockReset();
    vi.mocked(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).mockClear();
    runCalls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        runCalls += 1;
        return runResults(
          body.workouts,
          runCalls * 100,
          runCalls === 1 ? makeTokens('guid-account-b', 3) : undefined
        );
      }
    );
    const conflictAfterOmittedGuid = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program',
      session!
    );
    expect(runCalls).toBe(1);
    expect(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).not.toHaveBeenCalled();
    expect(conflictAfterOmittedGuid).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 6,
    });
  });

  it('pins and promotes atomically under one lock and rejects relinks before batch 1 on run and strength sends', async () => {
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1',
      garth_dump: JSON.stringify(makeTokens(null, 1)),
    };

    const session = await garminConnectService.pinGarminLinkSession('user-1');
    expect(
      externalProviderRepository.pinOwnGarminProviderSnapshot
    ).toHaveBeenCalledTimes(1);
    expect(
      externalProviderRepository.getExternalDataProvidersByUserId
    ).not.toHaveBeenCalled();
    expect(session?.pinned?.storedExternalUserId).toMatch(
      /^garmin_user_user-1_/
    );

    // Explicit relink to account B after entry pin must abort both run-week and
    // strength-plan sends with HTTP 409 before Batch 1 is sent.
    await garminConnectService.handleGarminTokens(
      'user-1',
      makeTokens('guid-account-b', 2)
    );
    await expect(
      pushRunProgramWeekToGarmin('user-1', 'user-1', false, 'program', session!)
    ).rejects.toMatchObject({
      name: 'GarminLinkChangedError',
      reason: 'link_changed',
      statusCode: 409,
    });
    await expect(
      pushWorkoutPlanToGarmin('user-1', 9, 4, session!)
    ).rejects.toMatchObject({
      name: 'GarminLinkChangedError',
      reason: 'link_changed',
      statusCode: 409,
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('remembers observed verified GUID when batch 1 save throws so a later conflicting GUID still fails closed', async () => {
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1_obs',
      garth_dump: JSON.stringify(makeTokens(null, 1)),
    };
    vi.mocked(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).mockRejectedValueOnce(new Error('db write failed'));

    // Batch 1 observes GUID A (save throws), then batch 2 receives conflicting GUID B.
    let calls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        calls += 1;
        return runResults(
          body.workouts,
          calls * 100,
          calls === 1
            ? makeTokens('guid-account-a', 2)
            : makeTokens('guid-account-b', 3)
        );
      }
    );
    const session = await garminConnectService.pinGarminLinkSession('user-1');
    const twoBatchRun = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program',
      session!
    );
    expect(calls).toBe(2);
    expect(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).toHaveBeenCalledTimes(1);
    expect(
      twoBatchRun.status === 'pushed' && twoBatchRun.workouts
    ).toHaveLength(20);
    // Subsequent batch on the same session must stop due to observed GUID mismatch.
    await expect(
      pushRunProgramWeekToGarmin('user-1', 'user-1', false, 'program', session!)
    ).rejects.toMatchObject({
      name: 'GarminLinkChangedError',
      reason: 'link_changed',
      statusCode: 409,
    });

    // Also verify resolvePinnedGarminSnapshot rejects a concurrent refresh to GUID B
    // after batch 1 observed GUID A without promoting the DB row.
    post.mockReset();
    activeRow = {
      id: 'prov-1',
      provider_name: 'garmin',
      user_id: 'user-1',
      external_user_id: 'garmin_user_user-1_obs2',
      garth_dump: JSON.stringify(makeTokens(null, 10)),
    };
    vi.mocked(
      externalProviderRepository.replaceGarminTokensIfUnchanged
    ).mockRejectedValueOnce(new Error('db write failed'));
    calls = 0;
    post.mockImplementation(
      async (_url, body: { workouts: { date: string; name: string }[] }) => {
        calls += 1;
        if (calls === 1) {
          // Concurrent refresh later writes GUID B under the same per-link synthetic id.
          activeRow = {
            ...activeRow!,
            garth_dump: JSON.stringify(makeTokens('guid-account-b', 11)),
          };
          return runResults(
            body.workouts,
            100,
            makeTokens('guid-account-a', 12)
          );
        }
        return runResults(body.workouts, 200);
      }
    );
    const conflictOnNextSnapshot = await pushRunProgramWeekToGarmin(
      'user-1',
      'user-1',
      false,
      'program'
    );
    expect(calls).toBe(1);
    expect(conflictOnNextSnapshot).toMatchObject({
      status: 'pushed',
      partial: true,
      stoppedReason: 'link_changed',
      remainingWorkouts: 6,
    });
  });
});
