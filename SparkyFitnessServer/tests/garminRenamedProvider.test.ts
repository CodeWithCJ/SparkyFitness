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
      const sortGarminRows = (list: FakeProviderRow[]) =>
        [...list].sort((a, b) => {
          const activeA = a.is_active ? 1 : 0;
          const activeB = b.is_active ? 1 : 0;
          if (activeB !== activeA) return activeB - activeA;
          const updDiff =
            (b.updated_at?.getTime() ?? 0) - (a.updated_at?.getTime() ?? 0);
          if (updDiff !== 0) return updDiff;
          const creDiff =
            (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0);
          if (creDiff !== 0) return creDiff;
          return b.id.localeCompare(a.id);
        });
      if (sql.includes('pg_advisory_xact_lock')) {
        return { rows: [], rowCount: 0 };
      }
      if (
        sql.includes('INSERT INTO user_preferences') ||
        sql.includes('DELETE FROM garmin_water_pushes')
      ) {
        return { rows: [{ garmin_push_water: false }], rowCount: 1 };
      }
      if (
        sql.startsWith('SELECT provider_name FROM external_data_providers') &&
        sql.includes('WHERE user_id = $1')
      ) {
        const uid = String(params[0]);
        // Simulate RLS hiding inactive global (is_public) rows from SELECT while
        // the unique index still sees them during INSERT.
        const found = rows
          .filter((r) => r.user_id === uid && !(r.is_public && !r.is_active))
          .map((r) => ({ provider_name: r.provider_name }));
        return { rows: found, rowCount: found.length };
      }
      if (
        sql.startsWith('SELECT') &&
        sql.includes('FROM external_data_providers')
      ) {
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
          const privateOnly = sql.includes('is_public = FALSE');
          const filtered = rows.filter(
            (r) =>
              r.user_id === uid &&
              types.includes(r.provider_type) &&
              (!activeOnly || r.is_active) &&
              (!privateOnly || !r.is_public)
          );
          const found = /ORDER BY\s+(?:\w+\.)?is_active DESC/.test(sql)
            ? sortGarminRows(filtered)
            : filtered;
          const limited = sql.includes('LIMIT 1') ? found.slice(0, 1) : found;
          return { rows: limited, rowCount: limited.length };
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
          const found = sortGarminRows(
            rows.filter(
              (r) =>
                r.user_id === uid &&
                ['garmin', 'garmin_personal'].includes(r.provider_type) &&
                (!idFilter || r.id === idFilter)
            )
          );
          const limited = sql.includes('LIMIT 1') ? found.slice(0, 1) : found;
          return { rows: limited, rowCount: limited.length };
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
        if (
          sql.includes(
            'WHERE id = $9 AND user_id = $10 AND is_public = FALSE AND provider_type = ANY($11::text[])'
          )
        ) {
          const id = String(params[8]);
          const uid = String(params[9]);
          const types = params[10] as string[];
          const row = rows.find(
            (r) =>
              r.id === id &&
              r.user_id === uid &&
              !r.is_public &&
              types.includes(r.provider_type)
          );
          if (!row) return { rows: [], rowCount: 0 };
          row.provider_type = String(params[0]);
          if (sql.includes('SET provider_type = $1, is_active = $2')) {
            row.is_active = Boolean(params[1]);
            row.base_url = (params[2] as string | null) ?? null;
            row.token_expires_at = (params[3] as Date | null) ?? null;
            row.external_user_id = (params[4] as string | null) ?? null;
            row.encrypted_garth_dump = (params[5] as string | null) ?? null;
            row.garth_dump_iv = (params[6] as string | null) ?? null;
            row.garth_dump_tag = (params[7] as string | null) ?? null;
            row.encrypted_app_key = null;
            row.app_key_iv = null;
            row.app_key_tag = null;
            row.encrypted_access_token = null;
            row.access_token_iv = null;
            row.access_token_tag = null;
          } else {
            row.is_active = true;
            row.encrypted_app_key = (params[1] as string | null) ?? null;
            row.app_key_iv = (params[2] as string | null) ?? null;
            row.app_key_tag = (params[3] as string | null) ?? null;
            row.encrypted_access_token = (params[4] as string | null) ?? null;
            row.access_token_iv = (params[5] as string | null) ?? null;
            row.access_token_tag = (params[6] as string | null) ?? null;
            row.token_expires_at = (params[7] as Date | null) ?? null;
            row.encrypted_garth_dump = null;
            row.garth_dump_iv = null;
            row.garth_dump_tag = null;
          }
          row.updated_at = new Date();
          return { rows: [{ ...row }], rowCount: 1 };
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
        const providerName = String(params[0]);
        const userIdParam = String(params[2]);
        const collides = rows.some(
          (r) => r.user_id === userIdParam && r.provider_name === providerName
        );
        if (collides) {
          if (sql.includes('ON CONFLICT (user_id, provider_name) DO NOTHING')) {
            return { rows: [], rowCount: 0 };
          }
          throw Object.assign(new Error('duplicate key value'), {
            code: '23505',
          });
        }
        const isGarminUniqueInsert = sql.includes(
          'ON CONFLICT (user_id, provider_name) DO NOTHING'
        );
        const isPersonalUniqueInsert =
          isGarminUniqueInsert && sql.includes('encrypted_app_key');
        const created: FakeProviderRow = isPersonalUniqueInsert
          ? {
              id: `prov-new-${rows.length + 1}`,
              provider_name: providerName,
              provider_type: String(params[1]),
              user_id: userIdParam,
              is_active: true,
              base_url: 'https://connect.garmin.com',
              is_public: false,
              encrypted_app_id: null,
              app_id_iv: null,
              app_id_tag: null,
              encrypted_app_key: (params[3] as string | null) ?? null,
              app_key_iv: (params[4] as string | null) ?? null,
              app_key_tag: (params[5] as string | null) ?? null,
              encrypted_access_token: (params[6] as string | null) ?? null,
              access_token_iv: (params[7] as string | null) ?? null,
              access_token_tag: (params[8] as string | null) ?? null,
              token_expires_at: (params[9] as Date | null) ?? null,
              external_user_id: (params[10] as string | null) ?? null,
              encrypted_garth_dump: null,
              garth_dump_iv: null,
              garth_dump_tag: null,
              sync_frequency: 'manual',
              sort_order: null,
              last_sync_at: null,
              created_at: new Date(),
              updated_at: new Date(),
            }
          : isGarminUniqueInsert
            ? {
                id: `prov-new-${rows.length + 1}`,
                provider_name: providerName,
                provider_type: String(params[1]),
                user_id: userIdParam,
                is_active: Boolean(params[3]),
                base_url: (params[4] as string | null) ?? null,
                is_public: false,
                encrypted_app_id: null,
                app_id_iv: null,
                app_id_tag: null,
                encrypted_app_key: null,
                app_key_iv: null,
                app_key_tag: null,
                encrypted_access_token: null,
                access_token_iv: null,
                access_token_tag: null,
                token_expires_at: (params[5] as Date | null) ?? null,
                external_user_id: (params[6] as string | null) ?? null,
                encrypted_garth_dump: (params[7] as string | null) ?? null,
                garth_dump_iv: (params[8] as string | null) ?? null,
                garth_dump_tag: (params[9] as string | null) ?? null,
                sync_frequency: String(params[10] ?? 'manual'),
                sort_order: null,
                last_sync_at: null,
                created_at: new Date(),
                updated_at: new Date(),
              }
            : {
                id: `prov-new-${rows.length + 1}`,
                provider_name: providerName,
                provider_type: String(params[1]),
                user_id: userIdParam,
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
        if (sql.includes('provider_type = ANY($2::text[])')) {
          const uid = String(params[0]);
          const types = params[1] as string[];
          const privateOnly = sql.includes('is_public = FALSE');
          const deleted: Array<{ id: string }> = [];
          for (let i = rows.length - 1; i >= 0; i--) {
            if (
              rows[i].user_id === uid &&
              types.includes(rows[i].provider_type) &&
              (!privateOnly || !rows[i].is_public)
            ) {
              deleted.push({ id: rows[i].id });
              rows.splice(i, 1);
            }
          }
          return { rows: deleted, rowCount: deleted.length };
        }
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

  it('allocates an unused name on first Garmin sign-in when an Intervals provider is named "garmin"', async () => {
    rows = [
      {
        ...rows[0],
        id: 'prov-intervals-1',
        provider_name: 'garmin',
        provider_type: 'intervals',
        encrypted_garth_dump: null,
        encrypted_app_key: 'enc:intervals-key',
      },
    ];
    const nextTokens = makeGarminTokens('guid-2', 1920000000);

    const saved = await garminConnectService.handleGarminTokens(
      'user-123',
      nextTokens
    );

    expect(saved.provider_name).toBe('garmin (2)');
    expect(saved.provider_type).toBe('garmin');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: 'prov-intervals-1',
      provider_name: 'garmin',
      provider_type: 'intervals',
      encrypted_app_key: 'enc:intervals-key',
    });
  });

  it('picks the same active Garmin row for pinning and snapshot checks when a newer inactive renamed Garmin row exists', async () => {
    const olderActive = {
      ...rows[0],
      id: 'prov-garmin-active',
      provider_name: 'garmin',
      is_active: true,
      created_at: new Date('2026-11-01T00:00:00.000Z'),
      updated_at: new Date('2026-12-01T00:00:00.000Z'),
    };
    const newerInactive = {
      ...rows[0],
      id: 'prov-garmin-inactive',
      provider_name: 'Old Garmin',
      is_active: false,
      external_user_id: 'guid-old',
      created_at: new Date('2026-12-20T00:00:00.000Z'),
      updated_at: new Date('2026-12-20T00:00:00.000Z'),
    };
    // Put newer inactive first to verify ORDER BY is_active DESC wins in both paths.
    rows = [newerInactive, olderActive];
    post.mockResolvedValue({
      data: {
        results: [
          {
            date: '2026-12-28',
            name: 'Easy Run',
            workout_id: 42,
            replaced: false,
          },
        ],
      },
    });

    const pinned = await garminConnectService.pinGarminLinkSession('user-123');
    expect(pinned?.pinned?.providerId).toBe('prov-garmin-active');

    // A subsequent pinned push resolves getOwnGarminProviderSnapshot and must
    // select the same active row rather than throwing link_changed.
    const results = await garminConnectService.pushRunWeek(
      'user-123',
      [{ name: 'Easy Run', date: '2026-12-28', activity: 'run', steps: [] }],
      pinned ?? undefined
    );
    expect(results).toHaveLength(1);
    expect(results[0].workoutId).toBe(42);
  });

  it('removes both active and dormant Garmin rows on POST /unlink while preserving unrelated and other-user providers', async () => {
    const dormantGarmin = {
      ...rows[0],
      id: 'prov-garmin-dormant',
      provider_name: 'Old Garmin',
      provider_type: 'garmin_personal',
      is_active: false,
    };
    const intervalsNamedGarmin = {
      ...rows[0],
      id: 'prov-intervals-keep',
      provider_name: 'garmin',
      provider_type: 'intervals',
    };
    const otherUserGarmin = {
      ...rows[0],
      id: 'prov-other-user',
      user_id: 'user-999',
      provider_name: 'Garmin Connect',
      provider_type: 'garmin',
    };
    rows.push(dormantGarmin, intervalsNamedGarmin, otherUserGarmin);

    const unlinkRes = await request(app).post('/integrations/garmin/unlink');
    expect(unlinkRes.statusCode).toBe(200);

    const statusRes = await request(app).get('/integrations/garmin/status');
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.body.isLinked).toBe(false);

    expect(rows.map((r) => r.id)).toEqual([
      'prov-intervals-keep',
      'prov-other-user',
    ]);
  });

  it('allocates an unused name for Garmin Personal API when an Intervals provider is named "garmin"', async () => {
    const { saveGarminPersonalApiConnection } =
      await import('../models/garminPersonalApiRepository.js');
    rows = [
      {
        ...rows[0],
        id: 'prov-intervals-1',
        provider_name: 'garmin',
        provider_type: 'intervals',
        encrypted_garth_dump: null,
        encrypted_app_key: 'enc:intervals-key',
      },
    ];

    const saved = await saveGarminPersonalApiConnection(
      'user-123',
      'personal-key-1',
      {
        accessToken: 'personal-access-1',
        expiresAt: new Date('2030-01-01T00:00:00.000Z'),
      }
    );

    expect(saved.provider_name).toBe('garmin (2)');
    expect(saved.provider_type).toBe('garmin_personal');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: 'prov-intervals-1',
      provider_name: 'garmin',
      provider_type: 'intervals',
      encrypted_app_key: 'enc:intervals-key',
    });
  });

  it('skips RLS-hidden inactive global providers on conflict and leaves global Garmin providers untouched on link/unlink', async () => {
    rows = [
      {
        ...rows[0],
        id: 'prov-global-inactive',
        provider_name: 'garmin',
        provider_type: 'intervals',
        is_public: true,
        is_active: false,
        encrypted_garth_dump: null,
      },
      {
        ...rows[0],
        id: 'prov-global-garmin',
        provider_name: 'Global Garmin',
        provider_type: 'garmin',
        is_public: true,
        is_active: true,
      },
    ];
    const nextTokens = makeGarminTokens('guid-personal', 1930000000);

    const saved = await garminConnectService.handleGarminTokens(
      'user-123',
      nextTokens
    );

    expect(saved.provider_name).toBe('garmin (2)');
    expect(saved.is_public).toBe(false);
    expect(
      rows.find((r) => r.id === 'prov-global-garmin')?.external_user_id
    ).toBe('guid-1');

    const unlinkRes = await request(app).post('/integrations/garmin/unlink');
    expect(unlinkRes.statusCode).toBe(200);
    expect(rows.map((r) => r.id)).toEqual([
      'prov-global-inactive',
      'prov-global-garmin',
    ]);
  });
});
