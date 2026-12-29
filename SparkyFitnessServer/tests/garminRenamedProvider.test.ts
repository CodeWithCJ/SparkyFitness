import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';

const { post, get } = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
}));

vi.mock('axios', () => ({
  default: {
    create: () => ({ post }),
    get,
    isAxiosError: (err: unknown) =>
      Boolean(err && typeof err === 'object' && 'isAxiosError' in err),
  },
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../models/globalSettingsRepository.js', () => ({
  isMockDataEnabled: vi.fn().mockResolvedValue(false),
}));
vi.mock('../security/encryption.js', () => ({
  ENCRYPTION_KEY: 'test-key',
  encrypt: vi.fn(async (plain: string) => ({
    encryptedText: `enc:${plain}`,
    iv: 'iv',
    tag: 'tag',
  })),
  decrypt: vi.fn(async (cipher: string) => cipher.replace(/^enc:/, '')),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticate: vi.fn((req: any, _res: any, next: any) => {
    req.userId = 'user-123';
    req.authenticatedUserId = 'user-123';
    req.originalUserId = 'user-123';
    next();
  }),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: vi.fn(() => (_req: any, _res: any, next: any) => next()),
}));
vi.mock('../services/providerSyncClaim.js', async (importActual) => ({
  ...(await importActual<typeof import('../services/providerSyncClaim.js')>()),
  startProviderSync: vi.fn(async (_target, sync) => ({ running: sync() })),
}));
vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

import { getClient, getSystemClient } from '../db/poolManager.js';
import { startProviderSync } from '../services/providerSyncClaim.js';
import garminRoutes from '../routes/garminRoutes.js';
import garminConnectService from '../integrations/garminconnect/garminConnectService.js';

interface FakeProviderRow {
  id: string;
  user_id: string;
  provider_name: string;
  provider_type: string;
  is_active: boolean;
  is_public: boolean;
  base_url: string | null;
  sync_frequency: string;
  sort_order: number | null;
  encrypted_app_id: string | null;
  app_id_iv: string | null;
  app_id_tag: string | null;
  encrypted_app_key: string | null;
  app_key_iv: string | null;
  app_key_tag: string | null;
  encrypted_access_token: string | null;
  access_token_iv: string | null;
  access_token_tag: string | null;
  encrypted_garth_dump: string | null;
  garth_dump_iv: string | null;
  garth_dump_tag: string | null;
  token_expires_at: Date | null;
  external_user_id: string | null;
  last_sync_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function makeGarminTokens(guid: string, exp = 1890000000) {
  const payload = Buffer.from(
    JSON.stringify({ exp, garmin_guid: guid })
  ).toString('base64');
  return {
    di_token: `hdr.${payload}.sig`,
    di_refresh_token: `refresh-${guid}-${exp}`,
    di_client_id: 'garmin-client',
  };
}

const app = express();
app.use(express.json());
app.use('/integrations/garmin', garminRoutes);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
app.use((err: any, _req: any, res: any, _next: any) => {
  res.status(err.statusCode ?? 500).json({ error: err.message });
});

describe('Garmin provider renamed from "garmin" to "Garmin Connect" (#4712)', () => {
  let rows: FakeProviderRow[];

  beforeEach(() => {
    vi.clearAllMocks();
    const initialTokens = JSON.stringify(
      makeGarminTokens('guid-1', 1890000000)
    );
    rows = [
      {
        id: 'prov-garmin-1',
        user_id: 'user-123',
        provider_name: 'Garmin Connect',
        provider_type: 'garmin',
        is_active: true,
        is_public: false,
        base_url: 'https://connect.garmin.com',
        sync_frequency: 'daily',
        sort_order: 1,
        encrypted_app_id: null,
        app_id_iv: null,
        app_key_iv: null,
        app_id_tag: null,
        encrypted_app_key: null,
        app_key_tag: null,
        encrypted_access_token: null,
        access_token_iv: null,
        access_token_tag: null,
        encrypted_garth_dump: `enc:${initialTokens}`,
        garth_dump_iv: 'iv',
        garth_dump_tag: 'tag',
        token_expires_at: new Date(1890000000 * 1000),
        external_user_id: 'guid-1',
        last_sync_at: new Date('2026-12-28T08:00:00.000Z'),
        created_at: new Date('2026-12-01T00:00:00.000Z'),
        updated_at: new Date('2026-12-28T08:00:00.000Z'),
      },
    ];

    const query = vi.fn(async (rawSql: string, params: unknown[] = []) => {
      const sql = rawSql.replace(/\s+/g, ' ').trim();
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      if (
        sql.includes('INSERT INTO user_preferences') ||
        sql.includes('DELETE FROM garmin_water_pushes')
      ) {
        return { rows: [{ garmin_push_water: false }], rowCount: 1 };
      }
      if (sql.includes('FROM external_data_providers')) {
        // Legacy by-name lookup: WHERE edp.provider_name = $1 AND ( edp.user_id = $2 ...
        if (sql.includes('WHERE edp.provider_name = $1')) {
          const name = String(params[0]);
          const uid = String(params[1]);
          const found = rows.filter(
            (r) => r.provider_name === name && r.user_id === uid
          );
          return { rows: found, rowCount: found.length };
        }
        // Hardcoded provider_name = 'garmin' SQL checks
        if (sql.includes("provider_name = 'garmin'")) {
          const uid = String(params[0]);
          const found = rows.filter(
            (r) => r.user_id === uid && r.provider_name === 'garmin'
          );
          return { rows: found, rowCount: found.length };
        }
        // Lookup by user_id and provider_type = ANY($2::text[])
        if (sql.includes('user_id = $1') && sql.includes('ANY($2::text[])')) {
          const uid = String(params[0]);
          const types = params[1] as string[];
          const activeOnly = sql.includes('is_active = TRUE');
          const found = rows.filter(
            (r) =>
              r.user_id === uid &&
              types.includes(r.provider_type) &&
              (!activeOnly || r.is_active)
          );
          return { rows: found, rowCount: found.length };
        }
        // Lookup by user_id and provider_type IN ('garmin', 'garmin_personal')
        if (
          sql.includes('user_id = $1') &&
          sql.includes("provider_type IN ('garmin', 'garmin_personal')")
        ) {
          const uid = String(params[0]);
          const idFilter = sql.includes('AND id = $2')
            ? String(params[1])
            : null;
          const found = rows.filter(
            (r) =>
              r.user_id === uid &&
              ['garmin', 'garmin_personal'].includes(r.provider_type) &&
              (!idFilter || r.id === idFilter)
          );
          return { rows: found, rowCount: found.length };
        }
        // getExternalDataProvidersByUserId: WHERE edp.user_id = $1 AND edp.provider_type <> $2
        if (
          sql.includes('WHERE edp.user_id = $1') &&
          sql.includes('AND edp.provider_type <> $2')
        ) {
          const uid = String(params[0]);
          const excluded = String(params[1]);
          const found = rows.filter(
            (r) => r.user_id === uid && r.provider_type !== excluded
          );
          return { rows: found, rowCount: found.length };
        }
      }
      if (sql.startsWith('UPDATE external_data_providers')) {
        if (sql.includes('SET last_sync_at = $1')) {
          const lastSyncAt = params[0] as Date;
          const id = String(params[1]);
          const row = rows.find((r) => r.id === id);
          if (row) {
            row.last_sync_at = lastSyncAt;
            row.updated_at = new Date();
            return { rows: [{ id: row.id }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('SET encrypted_garth_dump = $1, garth_dump_iv = $2')) {
          const id = String(params[5]);
          const row = rows.find((r) => r.id === id);
          if (row) {
            row.encrypted_garth_dump = params[0] as string;
            row.garth_dump_iv = params[1] as string;
            row.garth_dump_tag = params[2] as string;
            row.token_expires_at = params[3] as Date | null;
            row.external_user_id = params[4] as string | null;
            row.updated_at = new Date();
            return { rows: [row], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('WHERE id = $17 AND user_id = $22')) {
          const id = String(params[16]);
          const uid = String(params[21]);
          const row = rows.find((r) => r.id === id && r.user_id === uid);
          if (!row) return { rows: [], rowCount: 0 };
          const isDefined = (v: unknown) => v !== null && v !== undefined;
          if (isDefined(params[0])) row.provider_name = String(params[0]);
          if (isDefined(params[1])) row.provider_type = String(params[1]);
          if (isDefined(params[2])) row.is_active = Boolean(params[2]);
          if (isDefined(params[11]))
            row.encrypted_garth_dump = String(params[11]);
          if (isDefined(params[12])) row.garth_dump_iv = String(params[12]);
          if (isDefined(params[13])) row.garth_dump_tag = String(params[13]);
          if (isDefined(params[14])) row.token_expires_at = params[14] as Date;
          if (isDefined(params[15])) row.external_user_id = String(params[15]);
          row.updated_at = new Date();
          return { rows: [{ ...row }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.startsWith('INSERT INTO external_data_providers')) {
        const created: FakeProviderRow = {
          id: `prov-new-${rows.length + 1}`,
          provider_name: String(params[0]),
          provider_type: String(params[1]),
          user_id: String(params[2]),
          is_active: Boolean(params[3]),
          base_url: (params[4] as string | null) ?? null,
          is_public: Boolean(params[5]),
          encrypted_app_id: (params[6] as string | null) ?? null,
          app_id_iv: (params[7] as string | null) ?? null,
          app_id_tag: (params[8] as string | null) ?? null,
          encrypted_app_key: (params[9] as string | null) ?? null,
          app_key_iv: (params[10] as string | null) ?? null,
          app_key_tag: (params[11] as string | null) ?? null,
          encrypted_access_token: null,
          access_token_iv: null,
          access_token_tag: null,
          token_expires_at: (params[12] as Date | null) ?? null,
          external_user_id: (params[13] as string | null) ?? null,
          encrypted_garth_dump: (params[14] as string | null) ?? null,
          garth_dump_iv: (params[15] as string | null) ?? null,
          garth_dump_tag: (params[16] as string | null) ?? null,
          sync_frequency: String(params[17] ?? 'manual'),
          sort_order: null,
          last_sync_at: null,
          created_at: new Date(),
          updated_at: new Date(),
        };
        rows.push(created);
        return { rows: [created], rowCount: 1 };
      }
      if (sql.startsWith('DELETE FROM external_data_providers')) {
        const id = String(params[0]);
        const uid = String(params[1]);
        const idx = rows.findIndex((r) => r.id === id && r.user_id === uid);
        if (idx >= 0) {
          const [deleted] = rows.splice(idx, 1);
          return { rows: [{ id: deleted.id }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });

    const fakeClient = { query, release: vi.fn() };
    vi.mocked(getClient).mockResolvedValue(fakeClient as never);
    vi.mocked(getSystemClient).mockResolvedValue(fakeClient as never);
    get.mockResolvedValue({ status: 200 });
  });

  it('reports isLinked=true and lastSyncAt on GET /status for a renamed Garmin provider', async () => {
    const res = await request(app).get('/integrations/garmin/status');

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      isLinked: true,
      lastSyncAt: '2026-12-28T08:00:00.000Z',
      providerType: 'garmin',
      keyRefused: false,
      serviceReachable: true,
      message: 'Garmin Connect is linked.',
    });
  });

  it('syncs, saves refreshed tokens, and updates last_sync_at on POST /sync for a renamed Garmin provider', async () => {
    const refreshed = makeGarminTokens('guid-1', 1900000000);
    post.mockImplementation(async (url: string) => {
      if (url.includes('/data/health_and_wellness')) {
        return { data: { data: {}, new_tokens: refreshed } };
      }
      if (url.includes('/data/activities_and_workouts')) {
        return { data: { activities: [], workouts: [] } };
      }
      if (url.includes('/data/nutrition_diary')) {
        return { data: { nutrition_data: [] } };
      }
      return { data: {} };
    });

    const res = await request(app)
      .post('/integrations/garmin/sync')
      .send({ startDate: '2026-12-28', endDate: '2026-12-28' });

    expect(res.statusCode).toBe(200);
    expect(res.body.failedPhases).toEqual([]);
    expect(startProviderSync).toHaveBeenCalledWith(
      { userId: 'user-123', providerId: 'prov-garmin-1' },
      expect.any(Function)
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].encrypted_garth_dump).toBe(
      `enc:${JSON.stringify(refreshed)}`
    );
    expect(rows[0].last_sync_at!.getTime()).toBeGreaterThan(
      new Date('2026-12-28T08:00:00.000Z').getTime()
    );
  });

  it('updates the existing renamed Garmin row on re-sign-in without creating a duplicate or clobbering its name', async () => {
    const nextTokens = makeGarminTokens('guid-1', 1910000000);

    const saved = await garminConnectService.handleGarminTokens(
      'user-123',
      nextTokens
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('prov-garmin-1');
    expect(rows[0].provider_name).toBe('Garmin Connect');
    expect(rows[0].encrypted_garth_dump).toBe(
      `enc:${JSON.stringify(nextTokens)}`
    );
    expect(saved.id).toBe('prov-garmin-1');
    expect(saved.provider_name).toBe('Garmin Connect');
  });

  it('unlinks the renamed Garmin row cleanly on POST /unlink', async () => {
    const res = await request(app).post('/integrations/garmin/unlink');

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      success: true,
      message: 'Garmin Connect account unlinked successfully.',
    });
    expect(rows).toHaveLength(0);
  });

  it('pins link sessions and reads decrypted tokens for outbound pushes on a renamed Garmin row', async () => {
    post.mockResolvedValue({ data: { course_id: 9876 } });

    const pinned = await garminConnectService.pinGarminLinkSession('user-123');
    expect(pinned?.pinned).toMatchObject({
      providerId: 'prov-garmin-1',
      externalUserId: 'guid-1',
    });

    const courseId = await garminConnectService.pushCourse('user-123', {
      name: 'Morning Loop',
      activity: 'run',
      points: [
        { lat: 51.5, lon: -0.1 },
        { lat: 51.51, lon: -0.11 },
      ],
    });
    expect(courseId).toBe(9876);
  });
});
