import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): no types for supertest
import request from 'supertest';
import express from 'express';
import type { Request } from 'express';
// @ts-expect-error TS(7016): no types for cookie-parser
import cookieParser from 'cookie-parser';
import { todayInZone } from '@workspace/shared';
import { log } from '../config/logging.js';
import mcpRoutes from '../routes/mcpRoutes.js';
import { requestLogger } from '../middleware/requestLogger.js';
import { buildChatbotTools } from '../ai/tools/index.js';
import { buildDevTools } from '../ai/tools/devTools.js';
import goalService from '../services/goalService.js';
import goalRepository from '../models/goalRepository.js';
import userRepository from '../models/userRepository.js';
import foodEntryService from '../services/foodEntryService.js';
import { createOrReplayMealCopy } from '../services/mealCopyService.js';
import foodRepository from '../models/foodRepository.js';
import { REMOVED_ACTIONS, REMOVED_TOOLS } from '../ai/tools/toolAliases.js';
import foodEntryMealRepository from '../models/foodEntryMealRepository.js';
import { canActForUser } from '../utils/actForUser.js';
import { MCP_TOOL_READ_ACCESS } from '../ai/mcp/toolAccess.js';

// buildChatbotTools loads every domain builder; real foodEntryService trips on
// a deep '@workspace/shared' subpath import at load and isn't exercised here.
vi.mock('../services/mealCopyService', () => ({
  createOrReplayMealCopy: vi.fn(),
}));
vi.mock('../services/foodEntryService', () => ({
  default: { getFoodEntriesByDateRange: vi.fn() },
}));
vi.mock('../models/foodEntryMealRepository', () => ({
  default: { getFoodEntryMealsByDateRange: vi.fn() },
}));
vi.mock('../models/foodRepository', () => ({
  default: { getLatestFoodDiaryPage: vi.fn() },
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));
// Pin the user's timezone so day-defaults are deterministic and no DB is hit.
vi.mock('../utils/timezoneLoader', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
// goalService backs the sparky_get_goal_snapshot tools/call case.
vi.mock('../services/goalService', () => ({
  default: { getUserGoals: vi.fn() },
}));
vi.mock('../models/goalRepository', () => ({
  default: { getGoalTimeline: vi.fn() },
}));
vi.mock('../services/nutrientGoalPreferenceService', () => ({
  default: {
    getEffectiveGoalTypes: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock('../utils/actForUser', () => ({ canActForUser: vi.fn() }));
// Dev tools read the app-pool snapshot and a system client; mock the pool layer
// so the suite stays DB-free. getPoolStats returns a fixed snapshot we assert on.
const poolMocks = vi.hoisted(() => {
  const query = vi.fn();
  const release = vi.fn();
  const client = { query, release };
  return {
    query,
    release,
    client,
    getSystemClient: vi.fn(async () => client),
    getClient: vi.fn(async () => client),
    getPoolStats: vi.fn(() => ({
      totalCount: 3,
      idleCount: 2,
      waitingCount: 1,
    })),
    getRawOwnerPool: vi.fn(),
    endPool: vi.fn(),
    resetPool: vi.fn(),
    withFixedActor: vi.fn((_actorUserId: string, work: () => unknown) =>
      work()
    ),
  };
});
vi.mock('../db/poolManager', () => ({
  getSystemClient: poolMocks.getSystemClient,
  getClient: poolMocks.getClient,
  // Without x-on-behalf-of-user-id MCP tools run with no fixed actor, so they
  // act as the account itself.
  actorUserIdFor: (userId: string) => userId,
  withFixedActor: poolMocks.withFixedActor,
  getPoolStats: poolMocks.getPoolStats,
  getRawOwnerPool: poolMocks.getRawOwnerPool,
  endPool: poolMocks.endPool,
  resetPool: poolMocks.resetPool,
  default: {
    getSystemClient: poolMocks.getSystemClient,
    getClient: poolMocks.getClient,
    getPoolStats: poolMocks.getPoolStats,
    getRawOwnerPool: poolMocks.getRawOwnerPool,
    endPool: poolMocks.endPool,
    resetPool: poolMocks.resetPool,
  },
}));

// resolveIsAdmin falls back to userRepository.getUserRole only when req.user has
// no role (the call-time guard, which closes over just a userId). Spy on the real
// repo method so each test controls the resolved role without a DB.
const getUserRoleSpy = vi.spyOn(userRepository, 'getUserRole');

const POOL_STATS = { totalCount: 3, idleCount: 2, waitingCount: 1 };
const DEV_TOOL_NAMES = [
  'sparky_inspect_schema',
  'sparky_get_user_info',
  'sparky_get_db_stats',
  'sparky_query_table',
  'sparky_execute_read_only_sql',
];

const TEST_USER = '00000000-0000-4000-b000-000000000001';
// StreamableHTTP returns 406 unless Accept lists both content types and 415
// unless Content-Type is application/json.
const MCP_HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
};

const EXPECTED_TOOL_NAMES = Object.keys(
  buildChatbotTools('user', 'UTC')
).sort();

// Drives the route's registration-time admin gate. Tests flip this before a request.
let testUserRole = 'admin';

// Stands in for authMiddleware: valid creds set the user IDs, missing creds
// 401. The route reads authenticatedUserId; set userId too to match production.
// req.user carries the role so resolveIsAdmin resolves without the DB fallback.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fakeAuthenticate(req: any, res: any, next: any) {
  const authz = req.headers.authorization;
  if (['Bearer valid', 'Bearer readonly', 'Bearer oauth'].includes(authz)) {
    if (authz === 'Bearer oauth') req.mcpOAuth = true;
    // 'readonly' stands in for a read-only API key (issue #2678).
    req.apiKeyReadOnly = authz === 'Bearer readonly';
    req.authenticatedUserId = TEST_USER;
    // The Profile Switcher cookie moves userId, never authenticatedUserId.
    req.userId = req.cookies.sparky_active_user_id ?? TEST_USER;
    req.activeUserId = TEST_USER;
    req.user = {
      id: TEST_USER,
      role: testUserRole,
      email: 'mcp-test@example.com',
    };
    return next();
  }
  return res.status(401).json({ error: 'Authentication required.' });
}

// Same chain shape and order as the /mcp mount in SparkyFitnessServer.ts.
const app = express();
app.use(
  '/mcp',
  requestLogger({ logCompletion: true }),
  express.json({ limit: '50mb' }),
  cookieParser(),
  fakeAuthenticate,
  mcpRoutes
);

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  // Neutralize the super-admin email override so role is the sole admin factor.
  vi.stubEnv('SPARKY_FITNESS_ADMIN_EMAIL', '');
  vi.stubEnv('DEV_TOOLS_ENABLED', 'false');
  testUserRole = 'admin';
  // Safe default; tests that exercise the DB fallback set this explicitly.
  getUserRoleSpy.mockResolvedValue('user');
});

describe('POST /mcp', () => {
  it('tools/list returns the full registry tool surface as MCP tools', async () => {
    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

    expect(res.status).toBe(200);
    const tools = res.body.result.tools;
    expect(tools).toHaveLength(57);
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual(
      EXPECTED_TOOL_NAMES
    );
    for (const t of tools) {
      expect(t.description, `${t.name} description`).toBeTruthy();
      // tool() identity passthrough → bare zod-4 object → JSON-Schema object.
      expect(t.inputSchema.type, `${t.name} inputSchema`).toBe('object');
    }
  });

  it('publishes diary pagination and advances after a truncated mixed page', async () => {
    const listed = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const diaryTool = listed.body.result.tools.find(
      (tool: { name: string }) => tool.name === 'sparky_get_food_diary'
    );
    expect(diaryTool.inputSchema.properties).toHaveProperty('limit');
    expect(diaryTool.inputSchema.properties).toHaveProperty('offset');
    const nutritionSummaryTool = listed.body.result.tools.find(
      (tool: { name: string }) => tool.name === 'sparky_get_nutrition_summary'
    );
    expect(nutritionSummaryTool.inputSchema.properties).not.toHaveProperty(
      'limit'
    );
    expect(nutritionSummaryTool.inputSchema.properties).not.toHaveProperty(
      'offset'
    );

    const foodEntries = Array.from({ length: 25 }, (_, index) => ({
      id: `food-${String(index).padStart(2, '0')}`,
      entry_date: '2026-09-15',
      entry_time:
        index === 0 ? '12:00' : `14:${String(index).padStart(2, '0')}`,
      food_name: `Food ${index} ${'x'.repeat(500)}`,
    }));
    const mealEntries = Array.from({ length: 2 }, (_, index) => ({
      id: `meal-${index}`,
      entry_date: '2026-09-15',
      entry_time: index === 0 ? '12:30' : '13:30',
      name: `Meal ${index}`,
    }));
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue(
      foodEntries
    );
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue(mealEntries);

    const first = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'sparky_get_food_diary',
          arguments: { date: '2026-09-15', limit: 25, offset: 0 },
        },
      });
    expect(first.status).toBe(200);
    const firstText = first.body.result.content[0].text as string;
    const firstPage = JSON.parse(firstText.split('\n\n---')[0] ?? '');
    expect(firstPage.next_offset).toBeGreaterThan(0);
    expect(firstPage.next_offset).toBeLessThan(25);

    const second = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'sparky_get_food_diary',
          arguments: {
            date: '2026-09-15',
            limit: 25,
            offset: firstPage.next_offset,
          },
        },
      });
    const secondPage = JSON.parse(
      (second.body.result.content[0].text as string).split('\n\n---')[0] ?? ''
    );
    const ids = [
      ...firstPage.food_entries,
      ...firstPage.meal_entries,
      ...secondPage.food_entries,
      ...secondPage.meal_entries,
    ].map((entry: { id: string }) => entry.id);
    expect(new Set(ids)).toHaveLength(ids.length);
    expect(ids).toContain('meal-0');
    expect(ids).toContain('meal-1');
  });

  it('tools/call dispatches to the registry handler and returns its text', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });

    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'sparky_get_goal_snapshot', arguments: {} },
      });

    expect(res.status).toBe(200);
    // Same text the chatbotToolsGoals golden test asserts for this case.
    expect(res.body.result.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({
          date: todayInZone('UTC'),
          calories: 2000,
          goal_directions: {},
        }),
      },
    ]);
    // Scoped to the authenticated user; tz resolved to UTC for the today default.
    expect(goalService.getUserGoals).toHaveBeenCalledWith(
      TEST_USER,
      todayInZone('UTC'),
      undefined,
      true
    );
  });

  it('tools/call normalizes null values to undefined in arguments', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });

    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'sparky_get_goal_snapshot',
          arguments: { target_date: null },
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.result.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({
          date: todayInZone('UTC'),
          calories: 2000,
          goal_directions: {},
        }),
      },
    ]);
    expect(goalService.getUserGoals).toHaveBeenCalledWith(
      TEST_USER,
      todayInZone('UTC'),
      undefined,
      true
    );
  });

  it('returns a per-action validation error instead of -32602 when a required field is passed as null', async () => {
    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'sparky_manage_food',
          arguments: {
            action: 'log_water',
            amount_ml: null,
            entry_date: '2026-06-11',
          },
        },
      });

    expect(res.status).toBe(200);
    const text = res.body.result.content[0].text;
    expect(text).toContain('Error [VALIDATION]');
    expect(text).toContain('amount_ml');
    // ERRORS.* strings are flagged so MCP clients can distinguish failures
    // from results without parsing prose.
    expect(res.body.result.isError).toBe(true);
  });

  it('does not flag successful tool results as errors', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });

    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 30,
        method: 'tools/call',
        params: { name: 'sparky_get_goal_snapshot', arguments: {} },
      });

    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBeUndefined();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });

    expect(res.status).toBe(401);
    expect(goalService.getUserGoals).not.toHaveBeenCalled();
  });

  it('logs the incoming request even when auth fails (the chain must log itself — the global logger is mounted below /mcp and never sees it)', async () => {
    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });

    expect(res.status).toBe(401);
    expect(log).toHaveBeenCalledWith(
      'info',
      'Incoming request: POST /mcp (Path: /)'
    );
  });

  it('logs status, duration, and the JSON-RPC tool name when the response finishes', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });

    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: { name: 'sparky_get_goal_snapshot', arguments: {} },
      });

    expect(res.status).toBe(200);
    expect(log).toHaveBeenCalledWith(
      'info',
      expect.stringMatching(
        /^Request finished: POST \/mcp 200 in \d+ms \[tools\/call sparky_get_goal_snapshot\]$/
      )
    );
  });

  it('neutralizes control characters in JSON-RPC fields so a crafted body cannot forge log lines', async () => {
    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: {
          name: 'evil\n[2026-01-01] [INFO] forged line',
          arguments: {},
        },
      });

    expect(res.status).toBe(200);
    expect(log).toHaveBeenCalledWith(
      'info',
      expect.stringMatching(
        /^Request finished: POST \/mcp 200 in \d+ms \[tools\/call evil\?\[2026-01-01\] \[INFO\] forged line\]$/
      )
    );
  });

  it('logs a warn line when the connection dies before the response finishes', async () => {
    // The real chain always responds, so a local app whose handler kills the
    // socket stands in for a client abort mid-request.
    const abortApp = express();
    abortApp.use(
      '/mcp',
      requestLogger({ logCompletion: true }),
      express.json({ limit: '50mb' }),
      (req: Request) => {
        req.socket.destroy();
      }
    );

    await request(abortApp)
      .post('/mcp')
      .set(MCP_HEADERS)
      .send({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'sparky_get_goal_snapshot', arguments: {} },
      })
      .catch(() => undefined);

    await vi.waitFor(() => {
      expect(log).toHaveBeenCalledWith(
        'warn',
        expect.stringMatching(
          /^Request aborted: POST \/mcp after \d+ms \[tools\/call sparky_get_goal_snapshot\]$/
        )
      );
    });
  });

  it('accepts bodies over 1mb (for photo/image tools) and rejects bodies over 50mb with 413', async () => {
    // 1.5MB body should succeed (not 413)
    const validLargePadding = 'x'.repeat(1.5 * 1024 * 1024);
    const validRes = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/list',
        params: { padding: validLargePadding },
      });
    expect(validRes.status).toBe(200);

    // Over 50MB body should be rejected with 413
    const overLimitPadding = 'x'.repeat(50 * 1024 * 1024 + 1024);
    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/list',
        params: { padding: overLimitPadding },
      });

    expect(res.status).toBe(413);
  });

  it('omits dev tools from tools/list when DEV_TOOLS_ENABLED is unset', async () => {
    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({ jsonrpc: '2.0', id: 5, method: 'tools/list' });

    expect(res.status).toBe(200);
    const names = res.body.result.tools.map((t: { name: string }) => t.name);
    expect(res.body.result.tools).toHaveLength(57);
    for (const devTool of DEV_TOOL_NAMES) {
      expect(names).not.toContain(devTool);
    }
  });

  it('exposes the 3 dev tools to an admin when DEV_TOOLS_ENABLED=true', async () => {
    vi.stubEnv('DEV_TOOLS_ENABLED', 'true');
    testUserRole = 'admin';

    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({ jsonrpc: '2.0', id: 6, method: 'tools/list' });

    expect(res.status).toBe(200);
    const names = res.body.result.tools.map((t: { name: string }) => t.name);
    expect(res.body.result.tools).toHaveLength(62);
    for (const devTool of DEV_TOOL_NAMES) {
      expect(names).toContain(devTool);
    }
  });

  it('gates dev tools out of tools/list for a non-admin even with DEV_TOOLS_ENABLED=true', async () => {
    vi.stubEnv('DEV_TOOLS_ENABLED', 'true');
    testUserRole = 'user';

    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({ jsonrpc: '2.0', id: 7, method: 'tools/list' });

    expect(res.status).toBe(200);
    const names = res.body.result.tools.map((t: { name: string }) => t.name);
    expect(res.body.result.tools).toHaveLength(57);
    for (const devTool of DEV_TOOL_NAMES) {
      expect(names).not.toContain(devTool);
    }
  });

  it('tools/call sparky_get_db_stats returns the pool snapshot for an admin', async () => {
    vi.stubEnv('DEV_TOOLS_ENABLED', 'true');
    testUserRole = 'admin';
    // The call-time guard re-checks admin via the DB role (no req.user in scope).
    getUserRoleSpy.mockResolvedValue('admin');

    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', 'Bearer valid')
      .send({
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: { name: 'sparky_get_db_stats', arguments: {} },
      });

    expect(res.status).toBe(200);
    expect(res.body.result.content).toEqual([
      {
        type: 'text',
        text: `# Database Pool Stats\n\n${JSON.stringify(POOL_STATS, null, 2)}`,
      },
    ]);
  });
});

// The route never registers dev tools for a non-admin, so a non-admin tools/call
// returns MCP "tool not found" — the call-time guard can't be reached that way.
// Exercise the guard directly on the built tool's execute() instead.
describe('GET /mcp and DELETE /mcp', () => {
  it('GET returns 405 with Allow: POST when authenticated', async () => {
    const res = await request(app)
      .get('/mcp')
      .set('Authorization', 'Bearer valid');

    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe('POST');
    expect(res.text).toBe('');
  });

  it('DELETE returns 405 with Allow: POST when authenticated', async () => {
    const res = await request(app)
      .delete('/mcp')
      .set('Authorization', 'Bearer valid');

    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe('POST');
    expect(res.text).toBe('');
  });

  it('GET still 405s when the client sends Accept: text/event-stream (the SSE Accept negotiation that triggered the bug)', async () => {
    const res = await request(app)
      .get('/mcp')
      .set('Authorization', 'Bearer valid')
      .set('Accept', 'text/event-stream');

    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe('POST');
  });

  it('rejects unauthenticated GET with 401 (same gate as POST)', async () => {
    const res = await request(app).get('/mcp');
    expect(res.status).toBe(401);
  });

  it('rejects unauthenticated DELETE with 401', async () => {
    const res = await request(app).delete('/mcp');
    expect(res.status).toBe(401);
  });
});

describe('buildDevTools call-time guard', () => {
  // Registry handlers read only rawArgs; a stub satisfies the execute() signature.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const EXEC_STUB = { toolCallId: 'test', messages: [] } as any;

  it('returns FORBIDDEN when DEV_TOOLS_ENABLED is not true', async () => {
    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_get_db_stats.execute!({}, EXEC_STUB);
    expect(out).toContain('Dev tools are disabled');
    expect(getUserRoleSpy).not.toHaveBeenCalled();
  });

  it('returns FORBIDDEN when the caller is not an admin', async () => {
    vi.stubEnv('DEV_TOOLS_ENABLED', 'true');
    getUserRoleSpy.mockResolvedValue('user');

    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_get_db_stats.execute!({}, EXEC_STUB);
    expect(out).toContain('Admin access required');
  });

  it('runs the tool when enabled for an admin', async () => {
    vi.stubEnv('DEV_TOOLS_ENABLED', 'true');
    getUserRoleSpy.mockResolvedValue('admin');

    const tools = buildDevTools(TEST_USER);
    const out = await tools.sparky_get_db_stats.execute!({}, EXEC_STUB);
    expect(out).toContain('Database Pool Stats');
    expect(out).toContain('"totalCount": 3');
  });
});

describe('POST /mcp with a read-only API key (#2678)', () => {
  async function listTools(authorization: string) {
    const res = await request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', authorization)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(200);
    return res.body.result.tools as {
      name: string;
      annotations?: { readOnlyHint?: boolean };
    }[];
  }

  async function callTool(
    authorization: string,
    name: string,
    args: Record<string, unknown>
  ) {
    return request(app)
      .post('/mcp')
      .set(MCP_HEADERS)
      .set('Authorization', authorization)
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: args },
      });
  }

  it('lists only tools that can read, and never a write-only tool', async () => {
    const names = (await listTools('Bearer readonly')).map((t) => t.name);
    for (const name of names) {
      expect(Object.hasOwn(MCP_TOOL_READ_ACCESS, name), name).toBe(true);
    }
    expect(names).toContain('sparky_get_food_diary');
    expect(names).toContain('sparky_manage_food');
    expect(names).not.toContain('sparky_log_food_photo');
    expect(names).not.toContain('sparky_daily_checkin_wizard');
    expect(names.length).toBeLessThan(EXPECTED_TOOL_NAMES.length);
  });

  it('marks fully read-only tools with readOnlyHint for every key', async () => {
    for (const authorization of ['Bearer valid', 'Bearer readonly']) {
      const tools = await listTools(authorization);
      const byName = new Map(tools.map((t) => [t.name, t]));
      expect(
        byName.get('sparky_get_goal_snapshot')?.annotations?.readOnlyHint
      ).toBe(true);
      // Mixed tools can write, so they carry no read-only hint.
      expect(
        byName.get('sparky_manage_food')?.annotations?.readOnlyHint
      ).not.toBe(true);
    }
    const full = await listTools('Bearer valid');
    expect(full).toHaveLength(EXPECTED_TOOL_NAMES.length);
    expect(
      full.find((t) => t.name === 'sparky_log_food_photo')?.annotations
        ?.readOnlyHint
    ).not.toBe(true);
  });

  it('refuses a write action of a mixed tool with a tool error', async () => {
    const res = await callTool('Bearer readonly', 'sparky_manage_goals', {
      action: 'set_goals',
      calories: 1800,
    });
    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.content[0].text).toContain('READ_ONLY_API_KEY');
  });

  it('runs a read action of a mixed tool', async () => {
    vi.mocked(goalRepository.getGoalTimeline).mockResolvedValue([]);
    const res = await callTool('Bearer readonly', 'sparky_manage_goals', {
      action: 'list_goal_timeline',
    });
    expect(res.status).toBe(200);
    expect(res.body.result.content[0].text).toContain('# Goal Timeline');
  });

  it('runs a fully read-only tool', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });
    const res = await callTool(
      'Bearer readonly',
      'sparky_get_goal_snapshot',
      {}
    );
    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBeUndefined();
    expect(goalService.getUserGoals).toHaveBeenCalled();
  });

  it('does not run a write-only tool', async () => {
    const res = await callTool('Bearer readonly', 'sparky_log_food_photo', {
      save_mode: 'one_food',
    });
    // Not registered for this key: the SDK answers with an error, never a result.
    const failed =
      res.body.error !== undefined || res.body.result?.isError === true;
    expect(failed).toBe(true);
  });

  it.each([
    { action: 'copy_from_yesterday', mealType: 'breakfast' },
    { action: 'copy_from_yesterday', mealType: null },
    { meal_typ: null },
    { meal_typ: 'breakfast' },
    { action: 'copy_from_yesterday', log_food: { food_name: 'Oats' } },
  ])(
    'rejects unknown copy fields before MCP can discard them: %j',
    async (args) => {
      const res = await callTool('Bearer valid', 'sparky_manage_food', {
        source_date: '2026-06-09',
        target_date: '2026-06-10',
        ...args,
      });
      expect(createOrReplayMealCopy).not.toHaveBeenCalled();
      expect(res.body.result.isError).toBe(true);
      expect(res.body.result.content[0].text).toContain('Unrecognized key');
    }
  );

  it.each([
    { meal_name: 'Dinner' },
    { meal_id: TEST_USER },
    { food_name: 'Oats' },
    { food_id: TEST_USER },
    { entry_id: TEST_USER },
    { variant_id: 'external-id' },
    { meal_type: 'breakfast', food_name: 'Oats' },
  ])(
    'rejects a copy with an unsupported selector instead of widening it: %j',
    async (selector) => {
      const res = await callTool('Bearer valid', 'sparky_manage_food', {
        action: 'copy_from_yesterday',
        ...selector,
      });
      expect(res.body.result.isError).toBe(true);
      expect(res.body.result.content[0].text).toMatch(/^Error \[VALIDATION\]/);
      expect(createOrReplayMealCopy).not.toHaveBeenCalled();
    }
  );

  it('passes the copy UUID through MCP only for a key with write access', async () => {
    const args = {
      action: 'copy_from_yesterday',
      source_date: '2026-06-09',
      target_date: '2026-06-10',
      meal_type: null,
      meal_type_id: null,
      client_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    };
    const denied = await callTool(
      'Bearer readonly',
      'sparky_manage_food',
      args
    );
    expect(denied.body.result.isError).toBe(true);
    expect(denied.body.result.content[0].text).toContain('READ_ONLY_API_KEY');
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();

    vi.mocked(createOrReplayMealCopy).mockResolvedValueOnce({
      copied: 2,
      skippedEmpty: 0,
      replayed: false,
    });
    const allowed = await callTool('Bearer valid', 'sparky_manage_food', args);
    expect(allowed.body.result.content[0].text).toBe(
      '✅ Copied 2 meal slots to 2026-06-10.'
    );
    expect(createOrReplayMealCopy).toHaveBeenCalledExactlyOnceWith(
      TEST_USER,
      TEST_USER,
      {
        kind: 'day',
        expectedOwnerId: TEST_USER,
        client_id: args.client_id,
        sourceDate: args.source_date,
        targetDate: args.target_date,
      }
    );
  });

  it('leaves write actions alone for a full-access key', async () => {
    const res = await callTool('Bearer valid', 'sparky_manage_goals', {
      action: 'set_goals',
      calories: 1800,
    });
    expect(res.status).toBe(200);
    expect(res.body.result.content[0].text).not.toContain('READ_ONLY_API_KEY');
  });

  // Issue #4138: names that are no longer listed.
  describe('old names of merged tools', () => {
    it.each(['Bearer valid', 'Bearer readonly'])(
      'lists none of them (%s)',
      async (authorization) => {
        const tools = await listTools(authorization);
        const names = tools.map((t) => t.name);
        for (const name of Object.keys(REMOVED_TOOLS)) {
          expect(names).not.toContain(name);
        }
        // Whole words: sparky_get_exercise_details may stay, its bare name not.
        const words = new Set(JSON.stringify(tools).match(/\w+/g));
        for (const name of [
          ...Object.keys(REMOVED_TOOLS),
          ...Object.values(REMOVED_ACTIONS).flatMap((a) => Object.keys(a)),
        ]) {
          expect(words).not.toContain(name);
        }
      }
    );

    it.each(['Bearer valid', 'Bearer readonly'])(
      'still runs an old action (%s)',
      async (authorization) => {
        vi.mocked(goalService.getUserGoals).mockResolvedValue({
          calories: 2000,
        });
        const res = await callTool(authorization, 'sparky_manage_goals', {
          action: 'get_goals',
          target_date: '2026-06-01',
        });
        expect(JSON.parse(res.body.result.content[0].text)).toMatchObject({
          date: '2026-06-01',
          calories: 2000,
        });
      }
    );

    it.each(['Bearer valid', 'Bearer readonly'])(
      'still runs an old tool (%s)',
      async (authorization) => {
        vi.mocked(foodRepository.getLatestFoodDiaryPage).mockResolvedValue({
          rows: [],
          totalCount: 0,
        });
        const res = await callTool(
          authorization,
          'sparky_get_recent_food_entries',
          { limit: 5 }
        );
        expect(JSON.parse(res.body.result.content[0].text)).toMatchObject({
          entries: [],
          total_count: 0,
        });
        expect(foodRepository.getLatestFoodDiaryPage).toHaveBeenCalledWith(
          TEST_USER,
          { startDate: null, endDate: null, limit: 5, offset: 0 }
        );
      }
    );

    it('runs an old tool called without arguments', async () => {
      vi.mocked(foodRepository.getLatestFoodDiaryPage).mockResolvedValue({
        rows: [],
        totalCount: 0,
      });
      const res = await request(app)
        .post('/mcp')
        .set(MCP_HEADERS)
        .set('Authorization', 'Bearer valid')
        .send({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'sparky_get_recent_food_entries' },
        });
      expect(JSON.parse(res.body.result.content[0].text)).toHaveProperty(
        'entries'
      );
    });

    it('gives a read-only key no write through an old name', async () => {
      const deleteFoodEntry = vi.fn();
      Object.assign(foodEntryService, { deleteFoodEntry });
      for (const args of [
        { action: 'list_diary', delete_entry: { entry_id: 'e' } },
        { action: 'list_diary', list_diary: { action: 'delete_entry' } },
      ]) {
        const res = await callTool(
          'Bearer readonly',
          'sparky_manage_food',
          args
        );
        expect(res.body.result.isError).toBe(true);
      }
      expect(deleteFoodEntry).not.toHaveBeenCalled();
    });

    it('answers an old goals call without an action with full access', async () => {
      vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });
      const res = await callTool('Bearer valid', 'sparky_manage_goals', {
        target_date: '2026-06-01',
      });
      expect(JSON.parse(res.body.result.content[0].text)).toMatchObject({
        date: '2026-06-01',
      });
    });

    it('refuses a read-only key an old goals call without an action, as before', async () => {
      const res = await callTool('Bearer readonly', 'sparky_manage_goals', {
        target_date: '2026-06-01',
      });
      expect(res.body.result.content[0].text).toContain('READ_ONLY_API_KEY');
      expect(goalService.getUserGoals).not.toHaveBeenCalled();
    });
  });
});

describe('POST /mcp with x-on-behalf-of-user-id', () => {
  const FAMILY_MEMBER = '00000000-0000-4000-b000-0000000000ff';

  function callTool(
    name: string,
    args: Record<string, unknown>,
    headers: Record<string, string> = {}
  ) {
    return request(app)
      .post('/mcp')
      .set({ ...MCP_HEADERS, Authorization: 'Bearer valid', ...headers })
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
  }

  const onBehalfOf = { 'x-on-behalf-of-user-id': FAMILY_MEMBER };
  const goalCall = [
    'sparky_get_goal_snapshot',
    { target_date: '2026-09-15' },
  ] as const;

  beforeEach(() => {
    vi.mocked(canActForUser).mockResolvedValue(true);
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });
  });

  it("runs the tool in the family member's account as the signed-in person", async () => {
    const res = await callTool(...goalCall, onBehalfOf);

    expect(res.status).toBe(200);
    expect(canActForUser).toHaveBeenCalledWith(FAMILY_MEMBER, TEST_USER);
    expect(vi.mocked(goalService.getUserGoals).mock.calls[0][0]).toBe(
      FAMILY_MEMBER
    );
    expect(poolMocks.withFixedActor).toHaveBeenCalledWith(
      TEST_USER,
      expect.any(Function)
    );
  });

  it('accepts an uppercase ID', async () => {
    await callTool(...goalCall, {
      'x-on-behalf-of-user-id': FAMILY_MEMBER.toUpperCase(),
    });

    expect(vi.mocked(goalService.getUserGoals).mock.calls[0][0]).toBe(
      FAMILY_MEMBER
    );
  });

  it('refuses the request without access', async () => {
    vi.mocked(canActForUser).mockResolvedValue(false);
    const res = await callTool(...goalCall, onBehalfOf);

    expect(res.status).toBe(403);
    expect(goalService.getUserGoals).not.toHaveBeenCalled();
  });

  it('refuses an app connected with OAuth', async () => {
    const oauth = { Authorization: 'Bearer oauth' };
    const res = await callTool(...goalCall, { ...onBehalfOf, ...oauth });

    expect(res.status).toBe(403);
    expect(goalService.getUserGoals).not.toHaveBeenCalled();
    expect((await callTool(...goalCall, oauth)).status).toBe(200);
  });

  it.each(['', 'Bea', `${FAMILY_MEMBER}, ${FAMILY_MEMBER}`])(
    'refuses %j instead of falling back to your own account',
    async (target) => {
      const res = await callTool(...goalCall, {
        'x-on-behalf-of-user-id': target,
      });

      expect(res.status).toBe(400);
      expect(goalService.getUserGoals).not.toHaveBeenCalled();
    }
  );

  it('ignores a switched profile when the header is missing', async () => {
    const res = await callTool(...goalCall, {
      Cookie: `sparky_active_user_id=${FAMILY_MEMBER}`,
    });

    expect(res.status).toBe(200);
    expect(vi.mocked(goalService.getUserGoals).mock.calls[0][0]).toBe(
      TEST_USER
    );
    expect(poolMocks.withFixedActor).not.toHaveBeenCalled();
  });

  it('refuses a tool that only works in your own account', async () => {
    const res = await callTool(
      'sparky_manage_profile',
      { action: 'get_profile' },
      onBehalfOf
    );

    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.content[0].text).toMatch(/^Error \[FORBIDDEN\]/);
  });

  it('keeps a read-only key read-only', async () => {
    const res = await callTool(
      'sparky_manage_food',
      { action: 'log_food' },
      { ...onBehalfOf, Authorization: 'Bearer readonly' }
    );

    expect(res.body.result.content[0].text).toMatch(/READ_ONLY_API_KEY/);
    expect(poolMocks.withFixedActor).not.toHaveBeenCalled();
  });

  it('leaves out the admin dev tools', async () => {
    vi.stubEnv('DEV_TOOLS_ENABLED', 'true');
    const res = await request(app)
      .post('/mcp')
      .set({ ...MCP_HEADERS, Authorization: 'Bearer valid', ...onBehalfOf })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

    expect(
      res.body.result.tools.map((t: { name: string }) => t.name).sort()
    ).toEqual(EXPECTED_TOOL_NAMES);
  });
});
