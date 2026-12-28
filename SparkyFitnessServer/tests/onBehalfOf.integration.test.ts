/**
 * Family delegation against a real database: `x-on-behalf-of-user-id`,
 * account switching and the `sparky_active_user_id` cookie must honour the
 * grants as they are stored in `family_access.access_permissions`
 * (`can_manage_diary`, ...). A mocked
 * repository would only echo back the names passed in, so this seeds real
 * grants and runs the real checks. Skips unless a test database is reachable.
 */
import express from 'express';
import pg from 'pg';
// @ts-expect-error TS(7016): no types for supertest
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { getSystemClient, endPool } from '../db/poolManager.js';
import { authenticate } from '../middleware/authMiddleware.js';
import onBehalfOfMiddleware from '../middleware/onBehalfOfMiddleware.js';
import mcpRoutes from '../routes/mcpRoutes.js';
import { switchUserContext } from '../services/authService.js';

// Only the session lookup is faked; the cookie is then checked against the
// stored grants.
const { mockGetSession } = vi.hoisted(() => ({ mockGetSession: vi.fn() }));
vi.mock('../auth.js', () => ({
  auth: { api: { getSession: mockGetSession } },
}));

async function dbReachable(): Promise<boolean> {
  if (
    !process.env.SPARKY_FITNESS_APP_DB_USER ||
    !process.env.SPARKY_FITNESS_DB_HOST
  ) {
    return false;
  }
  // It seeds and deletes users, so only ever against a test database.
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await dbReachable();

const OWNER = '00000000-0000-4000-b000-0000000000ff';
const DELEGATES = {
  diary: ['00000000-0000-4000-b000-000000000001', { can_manage_diary: true }],
  checkin: [
    '00000000-0000-4000-b000-000000000002',
    { can_manage_checkin: true },
  ],
  reports: ['00000000-0000-4000-b000-000000000003', { can_view_reports: true }],
  medications: [
    '00000000-0000-4000-b000-000000000004',
    { can_manage_medications: true },
  ],
  symptoms: [
    '00000000-0000-4000-b000-000000000005',
    { can_manage_symptoms: true },
  ],
  foodLibraryOnly: [
    '00000000-0000-4000-b000-000000000006',
    { can_view_food_library: true },
  ],
} as const;
const STRANGER = '00000000-0000-4000-b000-000000000007';
const ALL_IDS = [
  OWNER,
  STRANGER,
  ...Object.values(DELEGATES).map(([id]) => id),
];

async function actOnBehalf(actorId: string, targetId: string) {
  const req = {
    headers: { 'x-on-behalf-of-user-id': targetId },
    authenticatedUserId: actorId,
    userId: actorId,
  } as Record<string, unknown>;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  const next = vi.fn();
  await onBehalfOfMiddleware(req, res, next);
  return { req, res, next };
}

async function authenticateWithActiveUser(actorId: string, activeId: string) {
  mockGetSession.mockResolvedValueOnce({
    // A recent login keeps the middleware from writing a new one.
    user: { id: actorId, name: 'Delegate', lastLoginAt: new Date() },
  });
  const req = {
    headers: {},
    cookies: { sparky_active_user_id: activeId },
    method: 'GET',
    originalUrl: '/api/x',
    path: '/api/x',
  } as Record<string, unknown>;
  const next = vi.fn();
  await authenticate(req as never, {} as never, next);
  return { req, next };
}

const mcpApp = express();
mcpApp.use(express.json(), authenticate, mcpRoutes);

let foodId: string;

function callMcpTool(
  actorId: string,
  name: string,
  args: Record<string, unknown>
) {
  mockGetSession.mockResolvedValueOnce({
    user: { id: actorId, name: 'Delegate', lastLoginAt: new Date() },
  });
  return request(mcpApp)
    .post('/')
    .set({
      Accept: 'application/json, text/event-stream',
      'x-on-behalf-of-user-id': OWNER,
    })
    .send({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    });
}

function logFoodOverMcp(actorId: string, entryDate: string) {
  return callMcpTool(actorId, 'sparky_manage_food', {
    action: 'log_food',
    food_id: foodId,
    quantity: 100,
    unit: 'g',
    meal_type: 'breakfast',
    entry_date: entryDate,
  });
}

async function ownerEntries(entryDate: string) {
  const sys = await getSystemClient();
  try {
    const result = await sys.query(
      `SELECT user_id, created_by_user_id FROM food_entries
        WHERE user_id = $1 AND entry_date = $2`,
      [OWNER, entryDate]
    );
    return result.rows;
  } finally {
    sys.release();
  }
}

describe.runIf(RUN)('family delegation with stored grants', () => {
  beforeAll(async () => {
    const sys = await getSystemClient();
    try {
      await sys.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
        ALL_IDS,
      ]);
      for (const id of ALL_IDS) {
        await sys.query(
          'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
          [id, `on-behalf-of-${id}@example.test`]
        );
      }
      for (const [name, [id, permissions]] of Object.entries(DELEGATES)) {
        await sys.query(
          `INSERT INTO public.family_access
             (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
           VALUES ($1, $2, $3, $4::jsonb, true, 'active')`,
          [
            OWNER,
            id,
            `on-behalf-of-${name}@example.test`,
            JSON.stringify(permissions),
          ]
        );
      }
      // Public, so every delegate can find it and a refusal is about the diary.
      const food = await sys.query(
        `INSERT INTO public.foods (user_id, name, shared_with_public)
         VALUES ($1, 'on-behalf-of-oats', true) RETURNING id`,
        [OWNER]
      );
      foodId = food.rows[0].id;
      await sys.query(
        `INSERT INTO public.food_variants
           (food_id, serving_size, serving_unit, calories, is_default)
         VALUES ($1, 100, 'g', 380, true)`,
        [foodId]
      );
    } finally {
      sys.release();
    }
  });

  afterAll(async () => {
    const sys = await getSystemClient();
    try {
      await sys.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
        ALL_IDS,
      ]);
    } finally {
      sys.release();
    }
    await endPool();
  });

  it.each(['diary', 'checkin', 'reports', 'medications', 'symptoms'] as const)(
    'lets a delegate with a %s grant act for the owner',
    async (grant) => {
      const actor = DELEGATES[grant][0];
      const { req, res, next } = await actOnBehalf(actor, OWNER);
      expect(res.status).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledOnce();
      expect(req.userId).toBe(OWNER);
      expect(req.originalUserId).toBe(actor);
    }
  );

  it.each([
    ['a food-library-only grant', DELEGATES.foodLibraryOnly[0]],
    ['no grant', STRANGER],
  ])('refuses a user with %s', async (_label, actor) => {
    const { req, res, next } = await actOnBehalf(actor, OWNER);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
    expect(req.userId).toBe(actor);
  });

  it('lets a symptoms-only delegate switch to the owner', async () => {
    await expect(
      switchUserContext(DELEGATES.symptoms[0], OWNER)
    ).resolves.toEqual({ success: true, activeUserId: OWNER });
  });

  it('refuses a switch without a grant', async () => {
    await expect(switchUserContext(STRANGER, OWNER)).rejects.toThrow(
      /Forbidden/
    );
  });

  it('keeps a symptoms-only delegate in the owner account on later requests', async () => {
    const { req, next } = await authenticateWithActiveUser(
      DELEGATES.symptoms[0],
      OWNER
    );
    expect(next).toHaveBeenCalledOnce();
    expect(req.userId).toBe(OWNER);
    expect(req.authenticatedUserId).toBe(DELEGATES.symptoms[0]);
  });

  it('logs food over MCP for the owner, as the delegate', async () => {
    const res = await logFoodOverMcp(DELEGATES.diary[0], '2026-01-02');

    expect(res.body.result.isError).toBeUndefined();
    expect(await ownerEntries('2026-01-02')).toEqual([
      { user_id: OWNER, created_by_user_id: DELEGATES.diary[0] },
    ]);
  });

  it('refuses to log food over MCP with a reports-only grant', async () => {
    const res = await logFoodOverMcp(DELEGATES.reports[0], '2026-01-03');

    expect(res.body.result.content[0].text).toMatch(/^Error \[FORBIDDEN\]/);
    expect(await ownerEntries('2026-01-03')).toEqual([]);
  });

  it('refuses the MCP request without a grant', async () => {
    const res = await logFoodOverMcp(STRANGER, '2026-01-04');

    expect(res.status).toBe(403);
    expect(await ownerEntries('2026-01-04')).toEqual([]);
  });

  // The delegate may change both accounts, so the grant alone would allow it.
  const OWN_EXERCISE_ENTRY = `WITH e AS (
      INSERT INTO exercises (user_id, name, source)
      VALUES ($1, 'on-behalf-of-row', 'manual') RETURNING id
    )
    INSERT INTO exercise_entries
      (user_id, exercise_id, duration_minutes, calories_burned, entry_date)
    SELECT $1, id, 10, 100, '2026-01-05' FROM e RETURNING id`;
  const OWN_SESSION_ENTRY = `WITH e AS (
      INSERT INTO exercises (user_id, name, source)
      VALUES ($1, 'on-behalf-of-session', 'manual') RETURNING id
    ), s AS (
      INSERT INTO exercise_preset_entries (user_id, name, entry_date)
      VALUES ($1, 'on-behalf-of-session', '2026-01-05') RETURNING id
    )
    INSERT INTO exercise_entries
      (user_id, exercise_id, exercise_preset_entry_id, duration_minutes,
       calories_burned, entry_date)
    SELECT $1, e.id, s.id, 10, 100, '2026-01-05' FROM e, s RETURNING id`;
  const OWN_LOGGED_MEAL = `INSERT INTO food_entry_meals
      (user_id, created_by_user_id, updated_by_user_id, meal_type_id,
       entry_date, name, quantity, unit)
    SELECT $1, $1, $1, id, '2026-01-05', 'on-behalf-of-meal', 1, 'serving'
    FROM meal_types WHERE name = 'lunch' AND user_id IS NULL RETURNING id`;
  const OWN_MEAL_PLAN = `INSERT INTO meal_plan_templates
      (user_id, plan_name, start_date)
    VALUES ($1, 'on-behalf-of-plan', '2026-01-05') RETURNING id`;

  const OWN_WORKOUT_PLAN = `INSERT INTO workout_plan_templates
      (user_id, plan_name, start_date, is_active)
    VALUES ($1, 'on-behalf-of-workout', '2026-01-05', false) RETURNING id`;

  it.each([
    ...['get_workout_plan', 'propose_plan_changes'].map((action) => ({
      what: `answer ${action} from a plan`,
      insert: OWN_WORKOUT_PLAN,
      table: 'workout_plan_templates',
      tool: 'sparky_manage_workout_plans',
      args: (id: string) => ({ action, plan_id: id }),
    })),
    {
      what: 'delete an exercise entry',
      insert: OWN_EXERCISE_ENTRY,
      table: 'exercise_entries',
      tool: 'sparky_manage_exercise',
      args: (id: string) => ({ action: 'delete_exercise_entry', entry_id: id }),
    },
    {
      what: 'edit an exercise entry',
      insert: OWN_EXERCISE_ENTRY,
      table: 'exercise_entries',
      tool: 'sparky_manage_exercise',
      args: (id: string) => ({
        action: 'update_exercise_entry',
        entry_id: id,
        duration_minutes: 99,
        calories_burned: 999,
      }),
    },
    {
      what: 'rate a workout',
      insert: OWN_SESSION_ENTRY,
      table: 'exercise_entries',
      tool: 'sparky_manage_exercise',
      args: (id: string) => ({
        action: 'rate_workout',
        entry_id: id,
        scope: 'exercise',
        difficulty: 'too_hard',
      }),
    },
    {
      what: 'delete a logged meal',
      insert: OWN_LOGGED_MEAL,
      table: 'food_entry_meals',
      tool: 'sparky_manage_food',
      args: (id: string) => ({
        action: 'delete_entry',
        entry_id: id,
        entry_type: 'food_entry_meal',
      }),
    },
    {
      what: 'edit a logged meal',
      insert: OWN_LOGGED_MEAL,
      table: 'food_entry_meals',
      tool: 'sparky_manage_food',
      args: (id: string) => ({
        action: 'update_entry',
        entry_id: id,
        entry_type: 'food_entry_meal',
        quantity: 9,
      }),
    },
    {
      what: 'confirm a no-change edit of a logged meal',
      insert: OWN_LOGGED_MEAL,
      table: 'food_entry_meals',
      tool: 'sparky_manage_food',
      args: (id: string) => ({
        action: 'update_entry',
        entry_id: id,
        entry_type: 'food_entry_meal',
        quantity: 1,
      }),
    },
    {
      what: 'delete a meal plan',
      insert: OWN_MEAL_PLAN,
      table: 'meal_plan_templates',
      tool: 'sparky_manage_meal_plans',
      args: (id: string) => ({ action: 'delete_meal_plan', plan_id: id }),
    },
  ])(
    "does not $what in the delegate's own account over MCP",
    async ({ insert, table, tool, args }) => {
      const actor = DELEGATES.diary[0];
      const sys = await getSystemClient();
      try {
        const { id } = (await sys.query(insert, [actor])).rows[0];
        const read = async () =>
          (await sys.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows;
        const before = await read();
        expect(before).toHaveLength(1);

        const res = await callMcpTool(actor, tool, args(id));

        expect(res.body.result.content[0].text).toMatch(/^Error \[NOT_FOUND\]/);
        expect(await read()).toEqual(before);
      } finally {
        sys.release();
      }
    }
  );

  it("reads the owner's workout plan over MCP with the grant for it", async () => {
    const actor = DELEGATES.diary[0];
    const sys = await getSystemClient();
    const setGrant = (allowed: boolean) =>
      sys.query(
        `UPDATE family_access
            SET access_permissions = access_permissions || $3::jsonb
          WHERE owner_user_id = $1 AND family_user_id = $2`,
        [OWNER, actor, JSON.stringify({ can_view_exercise_library: allowed })]
      );
    try {
      await setGrant(true);
      const { id } = (await sys.query(OWN_WORKOUT_PLAN, [OWNER])).rows[0];
      for (const action of ['get_workout_plan', 'propose_plan_changes']) {
        const res = await callMcpTool(actor, 'sparky_manage_workout_plans', {
          action,
          plan_id: id,
        });
        expect(res.body.result.content[0].text).toContain(
          'on-behalf-of-workout'
        );
      }
    } finally {
      await setGrant(false);
      sys.release();
    }
  });

  it("edits the owner's logged meal over MCP and records the delegate", async () => {
    const actor = DELEGATES.diary[0];
    const sys = await getSystemClient();
    try {
      const { id } = (await sys.query(OWN_LOGGED_MEAL, [OWNER])).rows[0];
      await callMcpTool(actor, 'sparky_manage_food', {
        action: 'update_entry',
        entry_id: id,
        entry_type: 'food_entry_meal',
        quantity: 2,
      });
      const edited = await sys.query(
        `SELECT quantity::int, updated_by_user_id FROM food_entry_meals
          WHERE id = $1`,
        [id]
      );
      expect(edited.rows).toEqual([{ quantity: 2, updated_by_user_id: actor }]);
    } finally {
      sys.release();
    }
  });

  it("logs the owner's meal and exercise when the delegate has one by the same name", async () => {
    const actor = DELEGATES.diary[0];
    const sys = await getSystemClient();
    const setGrant = (allowed: boolean) =>
      sys.query(
        `UPDATE family_access
            SET access_permissions = access_permissions || $3::jsonb
          WHERE owner_user_id = $1 AND family_user_id = $2`,
        [
          OWNER,
          actor,
          JSON.stringify({
            can_view_food_library: allowed,
            can_view_exercise_library: allowed,
          }),
        ]
      );
    try {
      await setGrant(true);
      const ids: Record<string, { meal: string; exercise: string }> = {};
      // The delegate's rows first, so an unordered tie would pick them.
      for (const user of [actor, OWNER]) {
        const meal = await sys.query(
          `INSERT INTO meals (user_id, name, serving_size, serving_unit)
           VALUES ($1, 'on-behalf-of-soup', 1, 'serving') RETURNING id`,
          [user]
        );
        await sys.query(
          `INSERT INTO meal_foods (meal_id, food_id, variant_id, quantity, unit)
           SELECT $1, food_id, id, 100, 'g' FROM food_variants WHERE food_id = $2`,
          [meal.rows[0].id, foodId]
        );
        const exercise = await sys.query(
          `INSERT INTO exercises (user_id, name, source)
           VALUES ($1, 'on-behalf-of-rowing', 'manual') RETURNING id`,
          [user]
        );
        ids[user] = { meal: meal.rows[0].id, exercise: exercise.rows[0].id };
      }

      await callMcpTool(actor, 'sparky_manage_food', {
        action: 'log_meal',
        meal_name: 'on-behalf-of-soup',
        quantity: 1,
        meal_type: 'lunch',
        entry_date: '2026-01-06',
      });
      await callMcpTool(actor, 'sparky_manage_exercise', {
        action: 'log_exercise',
        exercise_name: 'on-behalf-of-rowing',
        duration_minutes: 10,
        entry_date: '2026-01-06',
      });

      const logged = await sys.query(
        `SELECT
           (SELECT array_agg(meal_template_id) FROM food_entry_meals
             WHERE user_id = $1 AND entry_date = '2026-01-06') AS meals,
           (SELECT array_agg(exercise_id) FROM exercise_entries
             WHERE user_id = $1 AND entry_date = '2026-01-06') AS exercises`,
        [OWNER]
      );
      expect(logged.rows[0]).toEqual({
        meals: [ids[OWNER].meal],
        exercises: [ids[OWNER].exercise],
      });
    } finally {
      await setGrant(false);
      sys.release();
    }
  });

  it('says a check-in change was refused when nothing was saved', async () => {
    const sys = await getSystemClient();
    try {
      await sys.query(
        `INSERT INTO check_in_measurements (user_id, entry_date, steps)
         VALUES ($1, '2026-01-07', 5)`,
        [OWNER]
      );
      const res = await callMcpTool(
        DELEGATES.reports[0],
        'sparky_manage_checkin',
        { action: 'log_biometrics', entry_date: '2026-01-07', steps: 9 }
      );
      expect(res.body.result.content[0].text).toMatch(/^Error \[FORBIDDEN\]/);
      const saved = await sys.query(
        `SELECT steps FROM check_in_measurements
          WHERE user_id = $1 AND entry_date = '2026-01-07'`,
        [OWNER]
      );
      expect(saved.rows).toEqual([{ steps: 5 }]);
    } finally {
      sys.release();
    }
  });

  it('says a custom measurement change was refused when nothing was saved', async () => {
    const sys = await getSystemClient();
    try {
      const { id } = (
        await sys.query(
          `INSERT INTO custom_categories
             (user_id, name, frequency, measurement_type, data_type)
           VALUES ($1, 'on-behalf-of-waist', 'Daily', 'cm', 'numeric')
           RETURNING id`,
          [OWNER]
        )
      ).rows[0];
      await sys.query(
        `INSERT INTO custom_measurements
           (user_id, category_id, value, entry_date, entry_hour, entry_timestamp, source)
         VALUES ($1, $2, '80', '2026-01-09', 0, '2026-01-09T00:00:00Z', 'manual')`,
        [OWNER, id]
      );
      const res = await callMcpTool(
        DELEGATES.reports[0],
        'sparky_manage_checkin',
        {
          action: 'log_custom_metric',
          category_name: 'on-behalf-of-waist',
          value: 90,
          entry_date: '2026-01-09',
        }
      );
      expect(res.body.result.content[0].text).toMatch(/^Error \[FORBIDDEN\]/);
      const saved = await sys.query(
        'SELECT value FROM custom_measurements WHERE category_id = $1',
        [id]
      );
      expect(saved.rows).toEqual([{ value: '80' }]);
    } finally {
      sys.release();
    }
  });

  it("deletes a meal plan with its diary entries, or neither for a delegate's request", async () => {
    const sys = await getSystemClient();
    try {
      const { id } = (
        await sys.query(
          `INSERT INTO meal_plan_templates
             (user_id, plan_name, start_date, is_active)
           VALUES ($1, 'on-behalf-of-plan', '2026-01-01', true) RETURNING id`,
          [OWNER]
        )
      ).rows[0];
      await sys.query(
        `INSERT INTO food_entries
           (user_id, food_id, meal_type_id, quantity, unit, entry_date, meal_plan_template_id)
         SELECT $1, $2, mt.id, 100, 'g', '2099-01-01', $3
           FROM meal_types mt WHERE mt.user_id IS NULL AND mt.name = 'breakfast'`,
        [OWNER, foodId, id]
      );
      const left = async () => {
        const result = await sys.query(
          `SELECT (SELECT COUNT(*)::int FROM meal_plan_templates WHERE id = $1) AS plans,
                  (SELECT COUNT(*)::int FROM food_entries
                    WHERE user_id = $2 AND entry_date = '2099-01-01') AS entries`,
          [id, OWNER]
        );
        return result.rows[0];
      };
      expect(await left()).toEqual({ plans: 1, entries: 1 });

      // Seeing the plan takes the food library grant as well.
      for (const [seesPlan, refusal] of [
        [false, /^Error \[NOT_FOUND\]/],
        [true, /^Error \[FORBIDDEN\]/],
      ] as const) {
        await sys.query(
          `UPDATE family_access
              SET access_permissions = access_permissions || $2::jsonb
            WHERE family_user_id = $1`,
          [
            DELEGATES.diary[0],
            JSON.stringify({ can_view_food_library: seesPlan }),
          ]
        );
        const res = await callMcpTool(
          DELEGATES.diary[0],
          'sparky_manage_meal_plans',
          { action: 'delete_meal_plan', plan_id: id }
        );
        expect(res.body.result.content[0].text).toMatch(refusal);
        expect(await left()).toEqual({ plans: 1, entries: 1 });
      }

      // A planned meal of two foods, one of them moved to a past day, and a food
      // added to it by hand.
      await sys.query(
        `WITH meal AS (
           INSERT INTO food_entry_meals
             (user_id, created_by_user_id, updated_by_user_id, meal_type_id, name, entry_date)
           SELECT $1, $1, $1, mt.id, 'on-behalf-of-planned-meal', '2099-01-01'
             FROM meal_types mt WHERE mt.user_id IS NULL AND mt.name = 'breakfast'
           RETURNING id, meal_type_id
         )
         INSERT INTO food_entries
           (user_id, food_id, meal_type_id, quantity, unit, entry_date,
            meal_plan_template_id, food_entry_meal_id)
         SELECT $1, $2, meal.meal_type_id, 100, 'g', day::date, plan::uuid, meal.id
           FROM meal, (VALUES ('2099-01-01', $3), ('2020-01-01', $3),
                              ('2099-01-02', NULL)) AS food (day, plan)`,
        [OWNER, foodId, id]
      );

      const own = await callMcpTool(OWNER, 'sparky_manage_meal_plans', {
        action: 'delete_meal_plan',
        plan_id: id,
      });
      expect(own.body.result.content[0].text).toContain('Meal plan deleted.');
      expect(await left()).toEqual({ plans: 0, entries: 0 });
      const kept = await sys.query(
        `SELECT entry_date::text, food_entry_meal_id FROM food_entries
          WHERE user_id = $1 AND entry_date IN ('2020-01-01', '2099-01-02')
          ORDER BY entry_date`,
        [OWNER]
      );
      expect(kept.rows).toEqual([
        { entry_date: '2020-01-01', food_entry_meal_id: null },
        { entry_date: '2099-01-02', food_entry_meal_id: null },
      ]);
      const meals = await sys.query(
        "SELECT 1 FROM food_entry_meals WHERE user_id = $1 AND name = 'on-behalf-of-planned-meal'",
        [OWNER]
      );
      expect(meals.rows).toEqual([]);
    } finally {
      await sys.query(
        `UPDATE family_access
            SET access_permissions = access_permissions - 'can_view_food_library'
          WHERE family_user_id = $1`,
        [DELEGATES.diary[0]]
      );
      sys.release();
    }
  });

  it('records the delegate on a habit log', async () => {
    const actor = DELEGATES.checkin[0];
    const sys = await getSystemClient();
    try {
      const { id } = (
        await sys.query(
          `INSERT INTO custom_categories
             (user_id, name, frequency, measurement_type, data_type)
           VALUES ($1, 'on-behalf-of-habit', 'Daily', 'yes/no', 'boolean')
           RETURNING id`,
          [OWNER]
        )
      ).rows[0];
      await callMcpTool(actor, 'sparky_manage_habits', {
        action: 'log_habit',
        habit_id: id,
        entry_date: '2026-01-08',
        completed: true,
      });
      const saved = await sys.query(
        `SELECT value, created_by_user_id, updated_by_user_id
           FROM custom_measurements WHERE category_id = $1`,
        [id]
      );
      expect(saved.rows).toEqual([
        { value: 'true', created_by_user_id: actor, updated_by_user_id: actor },
      ]);
    } finally {
      sys.release();
    }
  });

  it('ignores the active-account cookie without a grant', async () => {
    const { req, next } = await authenticateWithActiveUser(STRANGER, OWNER);
    expect(next).toHaveBeenCalledOnce();
    expect(req.userId).toBe(STRANGER);
  });
});
