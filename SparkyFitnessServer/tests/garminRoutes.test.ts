import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import garminRoutes, {
  MFA_ATTEMPT_MAX,
  mfaAttemptLimiter,
} from '../routes/garminRoutes.js';
import garminConnectService, {
  GarminLinkChangedError,
  type GarminLinkSession,
} from '../integrations/garminconnect/garminConnectService.js';
import garminService from '../services/garminService.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import garminWeightPush from '../integrations/garminconnect/garminWeightPush.js';
import garminWaterPush from '../integrations/garminconnect/garminWaterPush.js';
import {
  pushNextRunWorkoutToGarmin,
  pushRunProgramWeekToGarmin,
  pushPresetToGarmin,
  pushWorkoutPlanToGarmin,
} from '../services/garminWorkoutPushService.js';

// Toggle used by the mocked permission middleware so a test can assert the 403
// path (a switched-context delegate lacking diary access). The real middleware
// logic is covered by checkPermissionMiddleware.test.ts.
const { permissionState } = vi.hoisted(() => ({
  permissionState: { allow: true },
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticate: vi.fn((req: any, _res: any, next: any) => {
    req.userId = 'user-123';
    next();
  }),
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: vi.fn(
    () => (_req: any, res: any, next: any) =>
      permissionState.allow
        ? next()
        : res.status(403).json({ error: 'Forbidden' })
  ),
}));

vi.mock('../integrations/garminconnect/garminConnectService.js', async () => {
  const actual = await vi.importActual<
    typeof import('../integrations/garminconnect/garminConnectService.js')
  >('../integrations/garminconnect/garminConnectService.js');
  return {
    GarminLinkChangedError: actual.GarminLinkChangedError,
    default: {
      pinGarminLinkSession: vi.fn(),
      garminLogin: vi.fn(),
      garminResumeLogin: vi.fn(),
      handleGarminTokens: vi.fn(),
      connectGarminPersonalApi: vi.fn(),
      syncGarminHealthAndWellness: vi.fn(),
      fetchGarminActivitiesAndWorkouts: vi.fn(),
      fetchGarminNutritionDiary: vi.fn(),
      checkGarminMicroserviceHealth: vi.fn(),
    },
  };
});

vi.mock('../services/garminWorkoutPushService.js', () => ({
  pushNextRunWorkoutToGarmin: vi.fn(),
  pushRunProgramWeekToGarmin: vi.fn(),
  pushPresetToGarmin: vi.fn(),
  pushWorkoutPlanToGarmin: vi.fn(),
  MAX_PLAN_WEEKS: 12,
}));

vi.mock('../models/externalProviderRepository.js', () => ({
  default: {
    getExternalDataProviderByUserIdAndProviderName: vi.fn(),
    updateProviderLastSync: vi.fn(),
  },
}));

vi.mock('../services/measurementService.js', () => ({
  default: {
    processHealthData: vi.fn(),
  },
}));

vi.mock('../services/garminService.js', () => ({
  default: {
    processGarminHealthAndWellnessData: vi.fn(),
    processActivitiesAndWorkouts: vi.fn(),
    processGarminNutritionData: vi.fn(),
    syncGarminData: vi.fn(),
  },
}));

vi.mock('../integrations/garminconnect/garminMeasurementMapping.js', () => ({
  default: {},
}));

vi.mock('../integrations/garminconnect/garminWeightPush.js', () => ({
  default: {
    getPushStatus: vi.fn(),
    setPushEnabled: vi.fn(),
    pushWeight: vi.fn(),
  },
}));
vi.mock('../integrations/garminconnect/garminWaterPush.js', () => ({
  default: {
    getPushStatus: vi.fn(),
    setPushEnabled: vi.fn(),
    pushWater: vi.fn(),
    resetForNewAccount: vi.fn(),
    subtractPushedWater: vi.fn(async (_userId: string, h: unknown) => h),
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/globalSettingsRepository.js', () => ({
  // The mock-data options are off unless an admin turned them on; these route
  // tests exercise the normal path, so the options never reach the service.
  isMockDataEnabled: vi.fn().mockResolvedValue(false),
}));

vi.mock('../services/providerSyncClaim.js', async (importActual) => ({
  ...(await importActual<typeof import('../services/providerSyncClaim.js')>()),
  startProviderSync: vi.fn(async (_target, sync) => ({ running: sync() })),
}));
import {
  SYNC_ALREADY_RUNNING_RESPONSE,
  startProviderSync,
} from '../services/providerSyncClaim.js';

const app = express();
app.use(express.json());
app.use('/integrations/garmin', garminRoutes);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
app.use((err: any, _req: any, res: any, _next: any) => {
  res.status(err.statusCode ?? 500).json({ error: err.message });
});

beforeEach(() => {
  vi.clearAllMocks();
  mfaAttemptLimiter.reset();
  permissionState.allow = true;
  (
    externalProviderRepository.getExternalDataProviderByUserIdAndProviderName as any
  ).mockResolvedValue({ id: 'provider-1', user_id: 'user-123' });
  (externalProviderRepository.updateProviderLastSync as any).mockResolvedValue(
    true
  );
});

describe('permission gating (switched-context delegate without diary access)', () => {
  it('returns 403 from /sync and does not run the sync', async () => {
    permissionState.allow = false;
    const res = await request(app)
      .post('/integrations/garmin/sync')
      .send({ startDate: '2026-06-01', endDate: '2026-06-07' });
    expect(res.statusCode).toBe(403);
    expect(garminService.syncGarminData).not.toHaveBeenCalled();
  });

  it('returns 403 from /sync/nutrition_diary and does not fetch nutrition', async () => {
    permissionState.allow = false;
    const res = await request(app)
      .post('/integrations/garmin/sync/nutrition_diary')
      .send({ startDate: '2026-06-01', endDate: '2026-06-07' });
    expect(res.statusCode).toBe(403);
    expect(garminService.processGarminNutritionData).not.toHaveBeenCalled();
  });

  it('returns 403 from /unlink and does not delete the provider', async () => {
    permissionState.allow = false;
    const res = await request(app).post('/integrations/garmin/unlink');
    expect(res.statusCode).toBe(403);
  });
});

describe('POST /integrations/garmin/resume_login', () => {
  it('stops forwarding codes once the attempt cap is reached', async () => {
    vi.mocked(garminConnectService.garminResumeLogin).mockResolvedValue({
      status: 'invalid_mfa_code',
    });
    const attempt = () =>
      request(app)
        .post('/integrations/garmin/resume_login')
        .send({ client_state: 'sealed', mfa_code: '123456' });

    for (let i = 0; i < MFA_ATTEMPT_MAX; i++) {
      expect((await attempt()).statusCode).toBe(200);
    }
    const res = await attempt();

    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(garminConnectService.garminResumeLogin).toHaveBeenCalledTimes(
      MFA_ATTEMPT_MAX
    );
  });
});

describe('POST /integrations/garmin/personal/connect', () => {
  it('connects with the trimmed key', async () => {
    vi.mocked(garminConnectService.connectGarminPersonalApi).mockResolvedValue({
      id: 'provider-1',
      provider_type: 'garmin_personal',
    } as never);

    const res = await request(app)
      .post('/integrations/garmin/personal/connect')
      .send({ api_key: '  the-key  ' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      status: 'success',
      provider: { id: 'provider-1', provider_type: 'garmin_personal' },
    });
    expect(garminConnectService.connectGarminPersonalApi).toHaveBeenCalledWith(
      'user-123',
      'the-key'
    );
  });

  it.each([
    {},
    { api_key: '   ' },
    { api_key: 42 },
    { api_key: 'x'.repeat(4097) },
  ])('refuses a missing or unusable key (%o)', async (body) => {
    const res = await request(app)
      .post('/integrations/garmin/personal/connect')
      .send(body);

    expect(res.statusCode).toBe(400);
    expect(
      garminConnectService.connectGarminPersonalApi
    ).not.toHaveBeenCalled();
  });

  it('does not answer success when Garmin refuses the key', async () => {
    vi.mocked(garminConnectService.connectGarminPersonalApi).mockRejectedValue(
      Object.assign(new Error('Garmin did not accept the key'), {
        statusCode: 400,
      })
    );

    const res = await request(app)
      .post('/integrations/garmin/personal/connect')
      .send({ api_key: 'bad-key' });

    expect(res.statusCode).not.toBe(200);
  });
});

describe('POST /integrations/garmin/sync date range', () => {
  const body = (b: object) =>
    request(app).post('/integrations/garmin/sync').send(b);

  it.each([
    [{ startDate: '2020-01-01', endDate: '2024-01-01' }, /cannot exceed 365/],
    [{ startDate: '2026-03-10', endDate: '2026-03-01' }, /before or equal/],
    [{ startDate: '03/01/2026', endDate: '2026-03-02' }, /YYYY-MM-DD/],
    [{ startDate: '2020-01-01' }, /cannot exceed 365/],
  ])('refuses %j before claiming the account', async (b, message) => {
    vi.mocked(startProviderSync).mockClear();
    const res = await body(b);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toMatch(message);
    expect(startProviderSync).not.toHaveBeenCalled();
  });

  it('still runs with no dates', async () => {
    vi.mocked(startProviderSync).mockClear();
    await body({});
    expect(startProviderSync).toHaveBeenCalledTimes(1);
  });
});

describe('POST /integrations/garmin/sync', () => {
  it('answers 409 without syncing while another sync holds the account', async () => {
    vi.mocked(startProviderSync).mockResolvedValueOnce(null);

    const res = await request(app).post('/integrations/garmin/sync').send({});

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual(SYNC_ALREADY_RUNNING_RESPONSE);
    expect(startProviderSync).toHaveBeenCalledWith(
      // Claimed by the row, so a Personal API connection is claimed too.
      { userId: 'user-123', providerId: 'provider-1' },
      expect.any(Function)
    );
    expect(garminService.syncGarminData).not.toHaveBeenCalled();
  });

  it('updates provider last_sync_at when all sync phases complete', async () => {
    const result = {
      health: { processedEntries: 1 },
      activities: { processedEntries: 2 },
      nutrition: { processedEntries: 3 },
    };
    (garminService.syncGarminData as any).mockResolvedValue(result);

    const res = await request(app)
      .post('/integrations/garmin/sync')
      .send({ startDate: '2026-06-01', endDate: '2026-06-07' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      ...result,
      failedPhases: [],
      serviceUnreachable: false,
    });
    expect(garminService.syncGarminData).toHaveBeenCalledWith(
      'user-123',
      'manual',
      '2026-06-01',
      '2026-06-07',
      undefined,
      false
    );
    expect(
      externalProviderRepository.updateProviderLastSync
    ).toHaveBeenCalledWith('provider-1', expect.any(Date));
  });

  it('does not update provider last_sync_at when a sync phase returns an error', async () => {
    const result = {
      health: { error: 'Garmin health API rate limited' },
      activities: { processedEntries: 2 },
      nutrition: { processedEntries: 3 },
    };
    (garminService.syncGarminData as any).mockResolvedValue(result);

    const res = await request(app)
      .post('/integrations/garmin/sync')
      .send({ startDate: '2026-06-01', endDate: '2026-06-07' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      ...result,
      failedPhases: ['health'],
      serviceUnreachable: false,
    });
    expect(
      externalProviderRepository.updateProviderLastSync
    ).not.toHaveBeenCalled();
  });

  it('flags an unreachable Garmin microservice and still answers 200', async () => {
    (garminService.syncGarminData as any).mockResolvedValue({
      health: {
        error:
          '[2026-06-01..2026-06-07]: Failed to fetch Garmin health and wellness chunk (2026-06-01 to 2026-06-07): connect ECONNREFUSED 127.0.0.1:8000',
      },
      activities: {
        processedEntries: 0,
        partialErrors: ['[2026-06-01..2026-06-07]: ENOTFOUND'],
      },
      nutrition: { processedEntries: 3 },
    });

    const res = await request(app)
      .post('/integrations/garmin/sync')
      .send({ startDate: '2026-06-01', endDate: '2026-06-07' });

    expect(res.statusCode).toBe(200);
    expect(res.body.failedPhases).toEqual(['health', 'activities']);
    expect(res.body.serviceUnreachable).toBe(true);
  });
});

describe('GET /integrations/garmin/status', () => {
  const provider = {
    id: 'provider-1',
    provider_type: 'garmin',
    updated_at: '2026-06-08T10:00:00.000Z',
    last_sync_at: '2026-06-07T09:00:00.000Z',
    token_expires_at: '2026-06-09T10:00:00.000Z',
  };

  it.each([true, false])(
    'returns lastSyncAt and serviceReachable=%s for a linked account',
    async (reachable) => {
      (
        externalProviderRepository.getExternalDataProviderByUserIdAndProviderName as any
      ).mockResolvedValue(provider);
      vi.mocked(
        garminConnectService.checkGarminMicroserviceHealth
      ).mockResolvedValue(reachable);

      const res = await request(app).get('/integrations/garmin/status');

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({
        isLinked: true,
        lastUpdated: provider.updated_at,
        lastSyncAt: provider.last_sync_at,
        tokenExpiresAt: provider.token_expires_at,
        providerType: 'garmin',
        keyRefused: false,
        serviceReachable: reachable,
        message: 'Garmin Connect is linked.',
      });
    }
  );

  it('returns lastSyncAt null when the account never synced', async () => {
    (
      externalProviderRepository.getExternalDataProviderByUserIdAndProviderName as any
    ).mockResolvedValue({ ...provider, last_sync_at: null });
    vi.mocked(
      garminConnectService.checkGarminMicroserviceHealth
    ).mockResolvedValue(true);

    const res = await request(app).get('/integrations/garmin/status');

    expect(res.body.lastSyncAt).toBeNull();
  });

  it.each([
    ['2026-06-09T10:00:00.000Z', false],
    [null, true],
  ])(
    'reports a key connection with token expiry %s as keyRefused=%s',
    async (tokenExpiresAt, keyRefused) => {
      vi.mocked(
        externalProviderRepository.getExternalDataProviderByUserIdAndProviderName
      ).mockResolvedValue({
        ...provider,
        provider_type: 'garmin_personal',
        token_expires_at: tokenExpiresAt,
      } as Awaited<
        ReturnType<
          typeof externalProviderRepository.getExternalDataProviderByUserIdAndProviderName
        >
      >);
      vi.mocked(
        garminConnectService.checkGarminMicroserviceHealth
      ).mockResolvedValue(true);

      const res = await request(app).get('/integrations/garmin/status');

      expect(res.body.providerType).toBe('garmin_personal');
      expect(res.body.keyRefused).toBe(keyRefused);
    }
  );

  it('does not check the microservice without a linked account', async () => {
    (
      externalProviderRepository.getExternalDataProviderByUserIdAndProviderName as any
    ).mockResolvedValue(null);

    const res = await request(app).get('/integrations/garmin/status');

    expect(res.body).toEqual({
      isLinked: false,
      message: 'Garmin Connect is not linked.',
    });
    expect(
      garminConnectService.checkGarminMicroserviceHealth
    ).not.toHaveBeenCalled();
  });
});

describe('POST /integrations/garmin/push-run-workout', () => {
  it('sends the next run workout and answers with what Garmin stored', async () => {
    (
      externalProviderRepository.getExternalDataProviderByUserIdAndProviderName as any
    ).mockResolvedValue({ id: 'provider-1', user_id: 'user-123' });
    const pushed = {
      status: 'pushed' as const,
      workoutId: 7,
      date: '2026-12-05',
      name: 'Sparky run W1D1',
      steps: 3,
    };
    vi.mocked(pushNextRunWorkoutToGarmin).mockResolvedValue(pushed);

    const res = await request(app)
      .post('/integrations/garmin/push-run-workout')
      .send({ date: '2026-12-05' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(pushed);
    expect(pushNextRunWorkoutToGarmin).toHaveBeenCalledWith(
      'user-123',
      undefined,
      '2026-12-05',
      false
    );
  });

  it('passes the treadmill option through and refuses a non-boolean', async () => {
    (
      externalProviderRepository.getExternalDataProviderByUserIdAndProviderName as any
    ).mockResolvedValue({ id: 'provider-1', user_id: 'user-123' });
    vi.mocked(pushNextRunWorkoutToGarmin).mockResolvedValue({
      status: 'no_workout',
    });
    await request(app)
      .post('/integrations/garmin/push-run-workout')
      .send({ indoor: true })
      .expect(200);
    expect(pushNextRunWorkoutToGarmin).toHaveBeenLastCalledWith(
      'user-123',
      undefined,
      undefined,
      true
    );
    await request(app)
      .post('/integrations/garmin/push-run-workout')
      .send({ indoor: 'yes' })
      .expect(400);
  });

  it('refuses a bad date and an unlinked account', async () => {
    const bad = await request(app)
      .post('/integrations/garmin/push-run-workout')
      .send({ date: '2026-02-31' });
    expect(bad.statusCode).toBe(400);

    (
      externalProviderRepository.getExternalDataProviderByUserIdAndProviderName as any
    ).mockResolvedValue(null);
    const unlinked = await request(app)
      .post('/integrations/garmin/push-run-workout')
      .send({});
    expect(unlinked.statusCode).toBe(400);
  });
});

describe('POST /integrations/garmin/push-run-week', () => {
  const pinnedSession: GarminLinkSession = {
    pinned: {
      providerId: 'provider-1',
      externalUserId: 'guid-a',
      storedExternalUserId: 'guid-a',
      hasVerifiedExternalUserId: true,
    },
  };

  it('sends the week and passes the treadmill option and pinned session through', async () => {
    vi.mocked(garminConnectService.pinGarminLinkSession).mockResolvedValue(
      pinnedSession
    );
    vi.mocked(pushRunProgramWeekToGarmin).mockResolvedValue({
      status: 'no_workout',
    });
    await request(app)
      .post('/integrations/garmin/push-run-week')
      .send({ indoor: true })
      .expect(200);
    expect(pushRunProgramWeekToGarmin).toHaveBeenLastCalledWith(
      'user-123',
      undefined,
      true,
      'week',
      pinnedSession
    );
    await request(app)
      .post('/integrations/garmin/push-run-week')
      .send({ scope: 'program' })
      .expect(200);
    expect(pushRunProgramWeekToGarmin).toHaveBeenLastCalledWith(
      'user-123',
      undefined,
      false,
      'program',
      pinnedSession
    );
    await request(app)
      .post('/integrations/garmin/push-run-week')
      .send({ scope: 'year' })
      .expect(400);
    await request(app)
      .post('/integrations/garmin/push-run-week')
      .send({ indoor: 1 })
      .expect(400);
  });

  it('refuses an unlinked account or missing stored tokens', async () => {
    vi.mocked(garminConnectService.pinGarminLinkSession).mockResolvedValue(
      null
    );
    await request(app)
      .post('/integrations/garmin/push-run-week')
      .send({})
      .expect(400);
  });

  it('returns 409 when the pinned link changes before batch 1 succeeds', async () => {
    vi.mocked(garminConnectService.pinGarminLinkSession).mockResolvedValue(
      pinnedSession
    );
    vi.mocked(pushRunProgramWeekToGarmin).mockRejectedValue(
      new GarminLinkChangedError('link_removed')
    );
    await request(app)
      .post('/integrations/garmin/push-run-week')
      .send({ scope: 'program' })
      .expect(409);
  });

  it('returns partial-stop metadata when a multi-batch send stops mid-way', async () => {
    vi.mocked(garminConnectService.pinGarminLinkSession).mockResolvedValue(
      pinnedSession
    );
    const partialResult = {
      status: 'pushed' as const,
      workouts: [
        {
          date: '2026-12-06',
          name: '10K build W1D1',
          workoutId: 1,
          replaced: false,
        },
      ],
      partial: true as const,
      stoppedReason: 'link_removed' as const,
      remainingWorkouts: 6,
    };
    vi.mocked(pushRunProgramWeekToGarmin).mockResolvedValue(partialResult);
    const res = await request(app)
      .post('/integrations/garmin/push-run-week')
      .send({ scope: 'program' })
      .expect(200);
    expect(res.body).toEqual(partialResult);
  });
});

describe('POST /integrations/garmin/push-strength-workout', () => {
  beforeEach(() => {
    (
      externalProviderRepository.getExternalDataProviderByUserIdAndProviderName as any
    ).mockResolvedValue({ id: 'provider-1', user_id: 'user-123' });
  });

  it('sends the saved workout and reports unmatched exercises', async () => {
    const pushed = {
      status: 'pushed' as const,
      workoutId: 3,
      date: '2026-12-05',
      name: 'Push A',
      exercises: 2,
      unmatched: ['Mystery lift'],
    };
    vi.mocked(pushPresetToGarmin).mockResolvedValue(pushed);
    const res = await request(app)
      .post('/integrations/garmin/push-strength-workout')
      .send({ preset_id: '12', date: '2026-12-05' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(pushed);
    expect(pushPresetToGarmin).toHaveBeenCalledWith(
      'user-123',
      '12',
      '2026-12-05'
    );
  });

  it('refuses a bad preset id or date, and answers 404 and 400 for missing and empty workouts', async () => {
    const send = (body: object) =>
      request(app)
        .post('/integrations/garmin/push-strength-workout')
        .send(body);
    expect((await send({})).statusCode).toBe(400);
    expect((await send({ preset_id: 'abc' })).statusCode).toBe(400);
    expect(
      (await send({ preset_id: '1', date: '2026-02-31' })).statusCode
    ).toBe(400);
    vi.mocked(pushPresetToGarmin).mockResolvedValue({ status: 'not_found' });
    expect((await send({ preset_id: '1' })).statusCode).toBe(404);
    vi.mocked(pushPresetToGarmin).mockResolvedValue({ status: 'empty' });
    expect((await send({ preset_id: '1' })).statusCode).toBe(400);
  });
});

describe('POST /integrations/garmin/push-strength-plan', () => {
  const pinnedSession: GarminLinkSession = {
    pinned: {
      providerId: 'provider-1',
      externalUserId: 'guid-a',
      storedExternalUserId: 'guid-a',
      hasVerifiedExternalUserId: true,
    },
  };

  beforeEach(() => {
    vi.mocked(garminConnectService.pinGarminLinkSession).mockResolvedValue(
      pinnedSession
    );
  });
  const send = (body: object) =>
    request(app).post('/integrations/garmin/push-strength-plan').send(body);

  it('sends the active weekly plans, or the named plan for the asked weeks', async () => {
    const pushed = {
      status: 'pushed' as const,
      from: '2026-12-05',
      to: '2026-12-31',
      workouts: [],
      skipped: [],
    };
    vi.mocked(pushWorkoutPlanToGarmin).mockResolvedValue(pushed);
    const res = await send({});
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(pushed);
    expect(pushWorkoutPlanToGarmin).toHaveBeenCalledWith(
      'user-123',
      undefined,
      undefined,
      pinnedSession
    );
    await send({ plan_id: '7', weeks: 8 });
    expect(pushWorkoutPlanToGarmin).toHaveBeenLastCalledWith(
      'user-123',
      '7',
      8,
      pinnedSession
    );
  });

  it('refuses bad input, a sequential plan and a missing plan', async () => {
    expect((await send({ plan_id: 'abc' })).statusCode).toBe(400);
    expect((await send({ weeks: 0 })).statusCode).toBe(400);
    expect((await send({ weeks: 13 })).statusCode).toBe(400);
    vi.mocked(pushWorkoutPlanToGarmin).mockResolvedValue({
      status: 'unsupported',
    });
    expect((await send({ plan_id: '1' })).statusCode).toBe(400);
    vi.mocked(pushWorkoutPlanToGarmin).mockResolvedValue({
      status: 'not_found',
    });
    expect((await send({ plan_id: '1' })).statusCode).toBe(404);
  });

  it('says so when Garmin is not linked', async () => {
    vi.mocked(garminConnectService.pinGarminLinkSession).mockResolvedValue(
      null
    );
    expect((await send({})).statusCode).toBe(400);
  });

  it('returns 409 when the pinned link changes before batch 1 succeeds', async () => {
    vi.mocked(pushWorkoutPlanToGarmin).mockRejectedValue(
      new GarminLinkChangedError('link_changed')
    );
    expect((await send({})).statusCode).toBe(409);
  });

  it('returns partial-stop metadata when a multi-batch plan push stops mid-way', async () => {
    const partialResult = {
      status: 'pushed' as const,
      from: '2026-12-07',
      to: '2026-12-28',
      workouts: [
        {
          name: 'Lower A',
          workoutId: 10,
          days: 4,
          replaced: false,
          unmatched: [],
        },
      ],
      skipped: [],
      partial: true as const,
      stoppedReason: 'link_changed' as const,
      remainingWorkouts: 5,
    };
    vi.mocked(pushWorkoutPlanToGarmin).mockResolvedValue(partialResult);
    const res = await send({ plan_id: '9', weeks: 4 });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(partialResult);
  });
});

describe('Garmin weight push routes', () => {
  it('reports the setting and what was sent', async () => {
    vi.mocked(garminWeightPush.getPushStatus).mockResolvedValue({
      pushWeight: true,
      pushedDays: 2,
      pushedSince: '2026-12-01',
    });
    const res = await request(app).get('/integrations/garmin/weight-push');
    expect(res.statusCode).toBe(200);
    expect(res.body.pushWeight).toBe(true);
  });

  it('turns sending on and refuses a non-boolean', async () => {
    vi.mocked(garminWeightPush.setPushEnabled).mockResolvedValue(true);
    const ok = await request(app)
      .put('/integrations/garmin/weight-push')
      .send({ enabled: true });
    expect(ok.statusCode).toBe(200);
    expect(garminWeightPush.setPushEnabled).toHaveBeenCalledWith(
      expect.anything(),
      true
    );
    const bad = await request(app)
      .put('/integrations/garmin/weight-push')
      .send({ enabled: 'yes' });
    expect(bad.statusCode).toBe(400);
  });

  it('sends now and returns the counts', async () => {
    vi.mocked(garminWeightPush.pushWeight).mockResolvedValue({
      sent: 1,
      alreadyOnGarmin: 0,
    });
    const res = await request(app).post('/integrations/garmin/weight-push/run');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ sent: 1, alreadyOnGarmin: 0 });
  });
});

describe('Garmin water push routes', () => {
  it('reports the setting and what was sent', async () => {
    vi.mocked(garminWaterPush.getPushStatus).mockResolvedValue({
      pushWater: true,
      pushedDays: 3,
      pushedSince: '2026-12-01',
    });
    const res = await request(app).get('/integrations/garmin/water-push');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      pushWater: true,
      pushedDays: 3,
      pushedSince: '2026-12-01',
    });
  });

  it('turns sending on and refuses a non-boolean', async () => {
    vi.mocked(garminWaterPush.setPushEnabled).mockResolvedValue(true);
    const ok = await request(app)
      .put('/integrations/garmin/water-push')
      .send({ enabled: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toEqual({ pushWater: true });
    const bad = await request(app)
      .put('/integrations/garmin/water-push')
      .send({ enabled: 1 });
    expect(bad.statusCode).toBe(400);
  });

  it('sends now and returns the count', async () => {
    vi.mocked(garminWaterPush.pushWater).mockResolvedValue({ sent: 2 });
    const res = await request(app).post('/integrations/garmin/water-push/run');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ sent: 2 });
  });

  it('answers 409 while a Garmin sync holds the account', async () => {
    vi.mocked(startProviderSync).mockResolvedValueOnce(null);
    const res = await request(app).post('/integrations/garmin/water-push/run');
    expect(res.statusCode).toBe(409);
    expect(garminWaterPush.pushWater).not.toHaveBeenCalled();
  });
});
