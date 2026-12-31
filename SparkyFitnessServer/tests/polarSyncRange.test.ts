import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): no types for supertest
import request from 'supertest';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';

// Which days a Polar sync asks for. Only the HTTP client, the database and the
// processors are stubbed, so the requests are the ones Polar would receive.

const { processor, client, denied } = vi.hoisted(() => ({
  /** Permissions the request's user does not have. */
  denied: new Set<string>(),
  processor: {
    processPolarActivity: vi.fn(),
    processPolarContinuousHeartRate: vi.fn(),
    processPolarSpO2: vi.fn(),
    processPolarBodyTemperature: vi.fn(),
    processPolarSkinTemperature: vi.fn(),
    resolvePolarActivityDate: vi.fn(() => null),
    resolvePolarActivitySteps: vi.fn(() => null),
  },
  client: { query: vi.fn(), release: vi.fn() },
}));

vi.mock('axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/diagnosticLogger.js', () => ({
  logRawResponse: vi.fn(),
  loadRawBundle: vi.fn(),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('Europe/Amsterdam'),
}));
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(async () => client),
  getSystemClient: vi.fn(async () => client),
}));
vi.mock('../security/encryption.js', () => ({
  encrypt: vi.fn(),
  decrypt: vi.fn().mockResolvedValue('token'),
  ENCRYPTION_KEY: 'test',
}));
vi.mock('../integrations/polar/polarDataProcessor.js', () => ({
  default: processor,
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  default: {
    authenticate: (req: Request, _res: Response, next: NextFunction) => {
      req.userId = req.get('x-user') ?? 'user-1';
      next();
    },
  },
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default:
    (permission: string) =>
    (_req: Request, res: Response, next: NextFunction) =>
      denied.has(permission) ? res.sendStatus(403) : next(),
}));
vi.mock('../models/globalSettingsRepository.js', () => ({
  isMockDataEnabled: vi.fn().mockResolvedValue(false),
}));
vi.mock('../services/providerSyncClaim.js', async (importActual) => ({
  ...(await importActual<typeof import('../services/providerSyncClaim.js')>()),
  startProviderSync: vi.fn().mockResolvedValue(null),
}));

const { default: axios } = await import('axios');
const { default: polarService } = await import('../services/polarService.js');
const { splitPolarRange } =
  await import('../integrations/polar/polarService.js');
const { loadRawBundle } = await import('../utils/diagnosticLogger.js');
const { startProviderSync } = await import('../services/providerSyncClaim.js');
const { default: polarRoutes } = await import('../routes/polarRoutes.js');

/** The from/to of every request sent to one endpoint. */
const requested = (endpoint: string) =>
  vi
    .mocked(axios.get)
    .mock.calls.map(([url]) => new URL(url))
    .filter((url) => url.pathname === `/v3/users/${endpoint}`)
    .map(({ searchParams }) => [
      searchParams.get('from'),
      searchParams.get('to'),
    ]);

const sync = (type: string, start?: string, end?: string) =>
  polarService.syncPolarData('user-1', type, 'provider-1', start, end);

beforeEach(() => {
  vi.clearAllMocks();
  denied.clear();
  // Only Date: supertest needs real timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  // Already the 28th in Amsterdam, still the 27th in UTC.
  vi.setSystemTime(new Date('2026-12-27T23:30:00Z'));
  client.query.mockResolvedValue({ rows: [{ external_user_id: 'polar-1' }] });
  vi.mocked(axios.get).mockResolvedValue({ data: {} });
  vi.mocked(axios.post).mockResolvedValue({ data: {}, status: 204 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('syncPolarData ranges', () => {
  it('asks for the last 3 days of heart rate when scheduled', async () => {
    await sync('scheduled');

    expect(requested('continuous-heart-rate')).toEqual([
      ['2026-12-25', '2026-12-28'],
    ]);
    expect(requested('activities')).toEqual([['2026-11-30', '2026-12-28']]);
  });

  it('asks for the last 7 days of heart rate when manual', async () => {
    await sync('manual');

    expect(requested('continuous-heart-rate')).toEqual([
      ['2026-12-21', '2026-12-28'],
    ]);
    expect(requested('activities')).toEqual([['2026-11-30', '2026-12-28']]);
  });

  it('uses the given dates for heart rate and activity, in parts', async () => {
    await sync('manual', '2026-06-01', '2026-07-10');

    const parts = [
      ['2026-06-01', '2026-06-29'],
      ['2026-06-30', '2026-07-10'],
    ];
    expect(requested('continuous-heart-rate')).toEqual(parts);
    expect(requested('activities')).toEqual(parts);
  });

  it('runs a start date without an end to today', async () => {
    await sync('manual', '2026-12-10');

    expect(requested('continuous-heart-rate')).toEqual([
      ['2026-12-10', '2026-12-28'],
    ]);
  });

  it('starts no earlier than Polar keeps data', async () => {
    const result = await sync('manual', '2025-12-01', '2026-01-10');

    expect(requested('continuous-heart-rate')).toEqual([
      ['2025-12-29', '2026-01-10'],
    ]);
    expect(requested('activities')).toEqual([['2025-12-29', '2026-01-10']]);
    expect(result).toMatchObject({
      warnings: [expect.stringContaining('days before 2025-12-29')],
    });
  });

  it('does not warn about the day the last 365 days are too long', async () => {
    const result = await sync('manual', '2025-12-28', '2026-12-28');

    expect(requested('activities')[0][0]).toBe('2025-12-29');
    expect(result).toMatchObject({ warnings: [] });
  });

  it('says so when the whole range is older than Polar keeps data', async () => {
    const result = await sync('manual', '2025-12-10', '2025-12-20');

    expect(requested('continuous-heart-rate')).toEqual([]);
    expect(requested('activities')).toEqual([]);
    expect(result).toMatchObject({
      warnings: [expect.stringContaining('Choose dates from 2025-12-29')],
    });
  });

  it('does not warn about days without data', async () => {
    vi.mocked(axios.get).mockResolvedValue({
      data: { heart_rates: [], activities: [] },
    });

    expect(await sync('manual')).toMatchObject({ warnings: [] });
  });

  it('keeps the other parts when one fails', async () => {
    const day = { heart_rates: [{ date: '2026-07-01' }] };
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (!url.includes('/continuous-heart-rate')) return { data: {} };
      if (url.includes('from=2026-06-01')) throw new Error('timeout');
      return { data: day };
    });

    const result = await sync('manual', '2026-06-01', '2026-07-10');

    expect(processor.processPolarContinuousHeartRate.mock.calls).toEqual([
      ['user-1', 'user-1', day],
    ]);
    expect(result).toMatchObject({
      warnings: [
        expect.stringContaining('heart rate from 2026-06-01 to 2026-06-29'),
      ],
    });
  });

  it('names the daily activity dates that failed', async () => {
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (url.includes('/activities?from=2026-06-30')) throw new Error('503');
      return { data: {} };
    });

    const result = await sync('manual', '2026-06-01', '2026-07-10');

    expect(result).toMatchObject({
      warnings: [
        expect.stringContaining('daily activity from 2026-06-30 to 2026-07-10'),
      ],
    });
  });

  it('treats empty dates as left out', async () => {
    await sync('manual', '2026-12-20', '');
    await sync('manual', '', '');

    expect(requested('continuous-heart-rate')).toEqual([
      ['2026-12-20', '2026-12-28'],
      ['2026-12-21', '2026-12-28'],
    ]);
    expect(requested('activities')).toEqual([
      ['2026-12-20', '2026-12-28'],
      ['2026-11-30', '2026-12-28'],
    ]);
  });

  it('syncs the week up to an end date sent alone', async () => {
    await sync('manual', undefined, '2026-06-20');

    const week = [['2026-06-13', '2026-06-20']];
    expect(requested('continuous-heart-rate')).toEqual(week);
    expect(requested('activities')).toEqual(week);
  });

  it('replays every captured heart rate part', async () => {
    vi.mocked(loadRawBundle).mockReturnValue({
      responses: {
        raw_continuous_heart_rate: { data: 'older bundle' },
        'raw_continuous_heart_rate_2026-06-01': { data: 'part' },
      },
    } as never);

    await polarService.syncPolarData(
      'user-1',
      'manual',
      'provider-1',
      null,
      null,
      'local'
    );

    expect(
      processor.processPolarContinuousHeartRate.mock.calls.map((c) => c[2])
    ).toEqual(['older bundle', 'part']);
  });
});

describe('splitPolarRange', () => {
  it('covers a year without gaps, overlaps or a part Polar rejects', () => {
    const parts = splitPolarRange('2025-12-29', '2026-12-28');
    const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
    const DAY = 24 * 60 * 60 * 1000;

    expect(parts[0].from).toBe('2025-12-29');
    expect(parts.at(-1)?.to).toBe('2026-12-28');
    parts.forEach(({ from, to }, i) => {
      expect((ms(to) - ms(from)) / DAY).toBeLessThanOrEqual(28);
      if (i > 0) expect(ms(from) - ms(parts[i - 1].to)).toBe(DAY);
    });
  });

  it('is empty when the end is before the start', () => {
    expect(splitPolarRange('2026-02-02', '2026-02-01')).toEqual([]);
  });
});

describe('POST /polar/sync', () => {
  const app = express().use(express.json()).use('/polar', polarRoutes);

  it.each([
    { startDate: 'yesterday' },
    { startDate: '2026-12-20', endDate: '2026-12-10' },
    { startDate: '2025-01-01', endDate: '2026-12-10' },
  ])('refuses the range %o', async (body) => {
    const res = await request(app).post('/polar/sync').send(body);

    expect(res.statusCode).toBe(400);
    expect(startProviderSync).not.toHaveBeenCalled();
  });

  it.each(['diary', 'checkin'])('needs the %s permission', async (missing) => {
    denied.add(missing);

    const res = await request(app)
      .post('/polar/sync')
      .set('x-user', `without-${missing}`)
      .send({});

    expect(res.statusCode).toBe(403);
    expect(startProviderSync).not.toHaveBeenCalled();
  });

  it('allows 5 syncs in 10 minutes per user', async () => {
    const post = (user: string) =>
      request(app).post('/polar/sync').set('x-user', user).send({});
    for (let i = 0; i < 5; i++) {
      expect((await post('busy')).statusCode).not.toBe(429);
    }

    const refused = await post('busy');
    expect(refused.statusCode).toBe(429);
    expect(refused.headers['retry-after']).toBe('600');
    expect(startProviderSync).toHaveBeenCalledTimes(5);
    expect((await post('other')).statusCode).not.toBe(429);

    vi.setSystemTime(Date.now() + 10 * 60_000);
    expect((await post('busy')).statusCode).not.toBe(429);
  });

  it('answers with the dates that failed', async () => {
    const warnings = ['Polar heart rate from A to B could not be synced.'];
    vi.mocked(startProviderSync).mockResolvedValueOnce({
      running: Promise.resolve({ success: true, warnings }),
    } as never);

    const res = await request(app).post('/polar/sync').send({});

    expect(res.statusCode).toBe(200);
    expect(res.body.warnings).toEqual(warnings);
  });
});
