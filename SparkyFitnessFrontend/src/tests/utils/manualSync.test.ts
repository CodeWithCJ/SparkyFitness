import {
  MANUAL_SYNC_PROVIDER_TYPES,
  canManuallySync,
  connectedManualSyncTypes,
  isManualSyncProviderType,
  manualSyncRequest,
  manualSyncStatusPath,
  manualSyncTargets,
  readManualSyncError,
  readManualSyncResponse,
  runManualSync,
  summarizeManualSync,
} from '@workspace/shared';

const row = (
  type: string,
  overrides: Partial<{ is_active: boolean; has_token: boolean }> = {}
) => ({
  id: `${type}-id`,
  provider_type: type,
  is_active: true,
  ...overrides,
});

describe('manualSyncRequest', () => {
  it.each([
    ['strava', '/integrations/strava/sync', false],
    ['fitbit', '/integrations/fitbit/sync', false],
    ['oura', '/integrations/oura/sync', false],
    ['dexcom', '/integrations/dexcom/sync', false],
    ['garmin', '/integrations/garmin/sync', false],
    ['garmin_personal', '/integrations/garmin/sync', false],
    ['googlehealth', '/integrations/googlehealth/sync', false],
    ['withings', '/withings/sync', false],
    ['polar', '/integrations/polar/sync', true],
    ['coros_mcp', '/integrations/coros/sync', true],
    ['hevy', '/integrations/hevy/sync', true],
    ['liftosaur', '/integrations/liftosaur/sync', true],
    ['intervals', '/integrations/intervals/sync', true],
    ['zeppbridge', '/integrations/zeppbridge/sync', true],
    ['huawei', '/integrations/huawei/sync', false],
  ] as const)('%s posts to %s', (type, path, withProviderId) => {
    const request = manualSyncRequest(type, 'row-1', {
      startDate: '2026-12-01',
      endDate: '2026-12-02',
    });
    expect(request.path).toBe(path);
    expect(request.method).toBe('POST');
    expect(request.body).toEqual({
      ...(withProviderId ? { providerId: 'row-1' } : {}),
      startDate: '2026-12-01',
      endDate: '2026-12-02',
    });
  });

  it('covers every syncable type', () => {
    expect(MANUAL_SYNC_PROVIDER_TYPES).toHaveLength(14);
  });

  it('adds the fullSync query only for Hevy and Liftosaur', () => {
    expect(manualSyncRequest('hevy', 'h', { fullSync: true }).path).toBe(
      '/integrations/hevy/sync?fullSync=true'
    );
    expect(manualSyncRequest('liftosaur', 'l', { fullSync: true }).path).toBe(
      '/integrations/liftosaur/sync?fullSync=true'
    );
    expect(manualSyncRequest('garmin', 'g', { fullSync: true }).path).toBe(
      '/integrations/garmin/sync'
    );
  });

  it('sends troubleshooting options except to Liftosaur and ZeppBridge', () => {
    const mock = { saveMockData: true };
    expect(manualSyncRequest('garmin', 'g', { mock }).body).toMatchObject(mock);
    expect(
      manualSyncRequest('liftosaur', 'l', { mock }).body
    ).not.toHaveProperty('saveMockData');
    expect(
      manualSyncRequest('zeppbridge', 'z', { mock }).body
    ).not.toHaveProperty('saveMockData');
  });
});

describe('which rows can sync', () => {
  it('needs an active row of a sync type with a token, unless the type needs none', () => {
    expect(canManuallySync(row('garmin'))).toBe(true);
    expect(canManuallySync(row('hevy'))).toBe(true);
    expect(canManuallySync(row('fitbit'))).toBe(false);
    expect(canManuallySync(row('fitbit', { has_token: true }))).toBe(true);
    expect(canManuallySync(row('googlehealth', { has_token: true }))).toBe(
      true
    );
    expect(canManuallySync(row('garmin', { is_active: false }))).toBe(false);
    expect(canManuallySync(row('openfoodfacts', { has_token: true }))).toBe(
      false
    );
  });

  it('filters targets, optionally to one type, in the given order', () => {
    const rows = [
      row('hevy'),
      row('fitbit'),
      row('strava', { has_token: true }),
      row('hevy'),
    ];
    expect(manualSyncTargets(rows).map((r) => r.provider_type)).toEqual([
      'hevy',
      'strava',
      'hevy',
    ]);
    expect(manualSyncTargets(rows, 'hevy')).toHaveLength(2);
  });

  it('lists each connected type once in the fixed order', () => {
    expect(
      connectedManualSyncTypes([
        row('hevy'),
        row('hevy'),
        row('strava', { has_token: true }),
        row('garmin'),
      ])
    ).toEqual(['strava', 'garmin', 'hevy']);
  });

  it('knows the types and the one with an async route', () => {
    expect(isManualSyncProviderType('garmin')).toBe(true);
    expect(isManualSyncProviderType('usda')).toBe(false);
    expect(manualSyncStatusPath('googlehealth')).toBe(
      '/integrations/googlehealth/status'
    );
    expect(manualSyncStatusPath('garmin')).toBeNull();
  });
});

describe('reading an answer', () => {
  it('reads a partial Garmin sync', () => {
    expect(
      readManualSyncResponse('garmin', {
        failedPhases: ['nutrition'],
        serviceUnreachable: false,
      })
    ).toEqual({
      status: 'partial',
      kind: 'garmin',
      failedPhases: ['nutrition'],
      serviceUnreachable: false,
    });
    expect(
      readManualSyncResponse('garmin', {
        failedPhases: [],
        serviceUnreachable: true,
      })
    ).toMatchObject({ status: 'partial', serviceUnreachable: true });
    expect(
      readManualSyncResponse('garmin', {
        failedPhases: [],
        serviceUnreachable: false,
      })
    ).toEqual({ status: 'ok' });
  });

  it('reads a partial Garmin Personal API sync the same way', () => {
    expect(
      readManualSyncResponse('garmin_personal', {
        failedPhases: ['activities'],
        serviceUnreachable: false,
      })
    ).toMatchObject({ status: 'partial', kind: 'garmin' });
    expect(canManuallySync(row('garmin_personal'))).toBe(true);
  });

  it('reads ZeppBridge counts', () => {
    expect(
      readManualSyncResponse('zeppbridge', {
        failed: 2,
        workoutDetailsFailed: 0,
      })
    ).toMatchObject({ status: 'partial', kind: 'zeppbridge' });
    expect(
      readManualSyncResponse('zeppbridge', {
        failed: 0,
        workoutDetailsFailed: 1,
      })
    ).toMatchObject({ status: 'partial' });
    expect(readManualSyncResponse('zeppbridge', { failed: 0 })).toEqual({
      status: 'ok',
    });
  });

  it('treats any other 2xx answer as ok', () => {
    expect(readManualSyncResponse('hevy', undefined)).toEqual({ status: 'ok' });
  });

  it('reads 409 SYNC_ALREADY_RUNNING as busy and any other error as failed', () => {
    expect(readManualSyncError(409, 'SYNC_ALREADY_RUNNING')).toEqual({
      status: 'busy',
    });
    expect(readManualSyncError(409, 'OTHER')).toEqual({
      status: 'failed',
      httpStatus: 409,
    });
    expect(readManualSyncError(undefined)).toEqual({ status: 'failed' });
  });
});

describe('runManualSync', () => {
  const errorOf = (e: unknown) =>
    e instanceof Error && 'status' in e
      ? { status: (e as Error & { status: number }).status }
      : {};

  it('continues after a throw and never throws itself', async () => {
    const post = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 }))
      .mockResolvedValueOnce({});
    const results = await runManualSync(
      [row('hevy'), row('intervals')],
      post,
      errorOf
    );
    expect(post).toHaveBeenCalledTimes(2);
    expect(results.map((r) => r.outcome.status)).toEqual(['failed', 'ok']);
    expect(summarizeManualSync(results)).toMatchObject({ ok: 1 });
  });

  it('runs the targets in order, one at a time', async () => {
    const order: string[] = [];
    let running = 0;
    const post = jest.fn(async (request: { path: string }) => {
      running++;
      expect(running).toBe(1);
      order.push(request.path);
      running--;
      return {};
    });
    await runManualSync([row('hevy'), row('garmin')], post, errorOf);
    expect(order).toEqual([
      '/integrations/hevy/sync',
      '/integrations/garmin/sync',
    ]);
  });

  it('summarises ok, partial, busy and failed results', () => {
    const summary = summarizeManualSync([
      { providerId: 'a', type: 'hevy', outcome: { status: 'ok' } },
      {
        providerId: 'b',
        type: 'garmin',
        outcome: {
          status: 'partial',
          kind: 'garmin',
          failedPhases: [],
          serviceUnreachable: true,
        },
      },
      { providerId: 'c', type: 'oura', outcome: { status: 'busy' } },
      { providerId: 'd', type: 'fitbit', outcome: { status: 'failed' } },
    ]);
    expect(summary.ok).toBe(1);
    expect(summary.partial).toHaveLength(1);
    expect(summary.busy).toHaveLength(1);
    expect(summary.failed).toHaveLength(1);
  });
});
