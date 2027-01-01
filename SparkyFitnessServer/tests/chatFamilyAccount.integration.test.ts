/**
 * Chat in a family member's account against a real database. After a Profile
 * Switcher switch, chat builds its tools for the account being worked in and
 * runs them as the signed-in person, so the grant stored in `family_access`
 * decides what they may do. A mocked repository can't show that: the refusal
 * comes from row-level security. Skips unless a test database is reachable.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  dbContextStorage,
  endPool,
  getSystemClient,
} from '../db/poolManager.js';
import { buildChatbotTools } from '../ai/tools/index.js';
import type { z } from 'zod';
import { getFamilyApprovalSummary } from '../ai/chatApprovalSummary.js';
import mealPlanTemplateService from '../services/mealPlanTemplateService.js';
import chatRepository, {
  claimChatTurnPrompt,
  cancelChatTurn,
  completeChatTurn,
  markChatTurnFailed,
  settleFailedApprovalTurn,
  getChatTurnStatus,
} from '../models/chatRepository.js';
import userRepository from '../models/userRepository.js';
import { createMealType, deleteMealType } from '../models/mealType.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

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

const OWNER = '00000000-0000-4000-b100-0000000000ff';
const DIARY = '00000000-0000-4000-b100-000000000001';
const REPORTS = '00000000-0000-4000-b100-000000000002';
const CHECKIN = '00000000-0000-4000-b100-000000000003';
const CALORIE = '00000000-0000-4000-b100-000000000004';
const ALL_IDS = [OWNER, DIARY, REPORTS, CHECKIN, CALORIE];

let foodId: string;
let diaryServiceId: string;

// What chat does after a switch: the request runs as the signed-in person and
// the tools are built for the account being worked in.
function chatIn(accountUserId: string, actorUserId: string) {
  const tools = buildChatbotTools(
    accountUserId,
    'UTC',
    'full',
    true,
    ['food', 'exercise', 'goals', 'coaching'],
    false,
    { actorUserId }
  );
  return (name: string, args: Record<string, unknown>) =>
    dbContextStorage.run({ authenticatedUserId: actorUserId }, () =>
      tools[name].execute!(args, toolOpts)
    );
}

// What chat does without a switch: the tools are built for the signed-in person,
// who names someone in the call. The input goes through the published schema
// first, as the AI SDK does, because that is where an unknown field is dropped.
function chatByName(actorUserId: string, memberIds: string[]) {
  const tools = buildChatbotTools(
    actorUserId,
    'UTC',
    'full',
    true,
    undefined,
    false,
    {
      actorUserId,
      familyMembers: memberIds.map((id) => ({ id, name: 'Alex' })),
    }
  );
  return async (name: string, args: Record<string, unknown>) => {
    const parsed = (tools[name].inputSchema as z.ZodType).safeParse(args);
    if (!parsed.success) return `Invalid input: ${parsed.error.message}`;
    return String(
      await signedInAs(actorUserId, async () =>
        tools[name].execute!(parsed.data, toolOpts)
      )
    );
  };
}

// A request by a signed-in person, as authMiddleware runs it.
function signedInAs<T>(userId: string, work: () => Promise<T>) {
  return dbContextStorage.run({ authenticatedUserId: userId }, work);
}

function logFood(entryDate: string) {
  return {
    action: 'log_food',
    food_id: foodId,
    quantity: 100,
    unit: 'g',
    meal_type: 'breakfast',
    entry_date: entryDate,
  };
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

describe.runIf(RUN)("chat in a family member's account", () => {
  beforeAll(async () => {
    const sys = await getSystemClient();
    try {
      await sys.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
        ALL_IDS,
      ]);
      for (const id of ALL_IDS) {
        await sys.query(
          'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
          [id, `chat-family-${id}@example.test`]
        );
      }
      for (const [id, permissions] of [
        [DIARY, { can_manage_diary: true }],
        [REPORTS, { can_view_reports: true }],
        [CHECKIN, { can_manage_checkin: true }],
        [CALORIE, { can_manage_checkin: true, calorie: true }],
      ] as const) {
        await sys.query(
          `INSERT INTO public.family_access
             (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
           VALUES ($1, $2, $3, $4::jsonb, true, 'active')`,
          [
            OWNER,
            id,
            `chat-family-${id}@example.test`,
            JSON.stringify(permissions),
          ]
        );
      }
      // Shared with the public so every delegate can read it: what a refusal
      // below proves is about writing the diary, not finding the food.
      const food = await sys.query(
        `INSERT INTO public.foods (user_id, name, shared_with_public)
         VALUES ($1, 'chat-family-oats', true) RETURNING id`,
        [OWNER]
      );
      foodId = food.rows[0].id;
      await sys.query(
        `INSERT INTO public.food_variants
           (food_id, serving_size, serving_unit, calories, is_default)
         VALUES ($1, 100, 'g', 380, true)`,
        [foodId]
      );
      // One AI service each, so the test can tell whose is picked.
      for (const id of [OWNER, DIARY]) {
        const service = await sys.query(
          `INSERT INTO public.ai_service_settings
             (user_id, service_type, service_name, is_active, is_public)
           VALUES ($1, 'openai', $2, true, false) RETURNING id`,
          [id, `chat-family-ai-${id}`]
        );
        if (id === DIARY) diaryServiceId = service.rows[0].id;
      }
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

  it('refuses a food log for a delegate who can only view reports', async () => {
    const result = await chatIn(OWNER, REPORTS)(
      'sparky_manage_food',
      logFood('2026-01-02')
    );

    expect(String(result)).toMatch(/^Error \[FORBIDDEN\]/);
    expect(await ownerEntries('2026-01-02')).toEqual([]);
  });

  it('shows goals and the day only with diary or reports access', async () => {
    const date = '2026-01-05';
    const sys = await getSystemClient();
    try {
      await sys.query(
        `INSERT INTO public.user_goals (user_id, goal_date, calories, caffeine_mg)
         VALUES ($1, $2, 2345, 123)`,
        [OWNER, date]
      );
    } finally {
      sys.release();
    }
    await chatIn(OWNER, OWNER)('sparky_manage_food', logFood(date));

    for (const id of [OWNER, DIARY, REPORTS]) {
      const chat = chatIn(OWNER, id);
      expect(
        JSON.parse(String(await chat('sparky_get_goal_snapshot', { date })))
      ).toMatchObject({ calories: 2345 });
      expect(
        JSON.parse(String(await chat('sparky_get_day_status', { date })))
      ).toMatchObject({
        nutrition: { calories: { consumed: 380, goal: 2345 } },
      });
      expect(
        JSON.parse(String(await chat('sparky_get_caffeine_kinetics', { date })))
      ).toMatchObject({ daily_goal_mg: 123 });
      expect(await chat('sparky_review_calorie_target', {})).toContain(
        'Saved calorie target: 2345 kcal/day'
      );
      expect(
        await chat('sparky_get_30_day_trends', { end_date: date })
      ).toMatch(/"adherence": \{\s*"calories": \{\s*"goal": 2345/);
    }
    // The hidden rows would otherwise come back as the default goals and an
    // empty day. The old calorie grant doesn't open them either.
    for (const id of [CHECKIN, CALORIE]) {
      const chat = chatIn(OWNER, id);
      for (const [tool, args] of [
        ['sparky_get_goal_snapshot', { date }],
        ['sparky_get_day_status', { date }],
        ['sparky_get_caffeine_kinetics', { date }],
        ['sparky_review_calorie_target', {}],
      ] as const) {
        expect
          .soft(await chat(tool, args), tool)
          .toMatch(/^Error \[FORBIDDEN\]/);
      }
      // The trends also cover check-in data, so only the goals are left out.
      expect
        .soft(await chat('sparky_get_30_day_trends', { end_date: date }))
        .toContain('"adherence": null');
    }
  });

  it("logs into the owner's diary as a delegate with a diary grant", async () => {
    const result = await chatIn(OWNER, DIARY)(
      'sparky_manage_food',
      logFood('2026-01-03')
    );

    expect(String(result)).not.toMatch(/^Error \[/);
    expect(await ownerEntries('2026-01-03')).toEqual([
      { user_id: OWNER, created_by_user_id: DIARY },
    ]);
  });

  it('copies a day once for a diary delegate and checks access again on replay', async () => {
    const copy = {
      action: 'copy_from_yesterday',
      source_date: '2026-01-10',
      target_date: '2026-01-11',
      client_id: randomUUID(),
    };
    const tool = 'sparky_manage_food';
    const delegate = chatIn(OWNER, DIARY);
    await delegate(tool, logFood(copy.source_date));
    await delegate(tool, { ...logFood(copy.source_date), meal_type: 'lunch' });

    expect(await delegate(tool, copy)).toBe(
      '✅ Copied 2 meal slots to 2026-01-11.'
    );
    expect(await chatIn(OWNER, REPORTS)(tool, copy)).toMatch(
      /^Error \[FORBIDDEN\]/
    );
    expect(await chatIn(OWNER, DIARY)(tool, copy)).toBe(
      '✅ Already copied 2 meal slots to 2026-01-11.'
    );
    expect(await ownerEntries(copy.target_date)).toEqual([
      { user_id: OWNER, created_by_user_id: DIARY },
      { user_id: OWNER, created_by_user_id: DIARY },
    ]);
    expect(await delegate(tool, { ...copy, meal_type: 'breakfast' })).toMatch(
      /^Error \[VALIDATION\]/
    );
    expect(
      await delegate(tool, {
        ...copy,
        client_id: randomUUID(),
        meal_type: 'breakfast',
      })
    ).toBe('✅ Copied 1 meal slot to 2026-01-11.');
    expect(await ownerEntries(copy.target_date)).toHaveLength(3);
  });

  it('replays a delegated copy after the owner reassigns its meal type but rejects a new copy', async () => {
    const type = await createMealType({ name: 'Second breakfast' }, OWNER);
    const replacement = await createMealType({ name: 'Brunch' }, OWNER);
    const copy = {
      action: 'copy_from_yesterday',
      source_date: '2026-01-12',
      target_date: '2026-01-13',
      meal_type_id: type.id,
      client_id: randomUUID(),
    };
    const tool = 'sparky_manage_food';
    const delegate = chatIn(OWNER, DIARY);
    await delegate(tool, {
      ...logFood(copy.source_date),
      meal_type_id: type.id,
    });
    expect(await delegate(tool, copy)).toBe(
      '✅ Copied 1 meal slot to 2026-01-13.'
    );

    await deleteMealType(type.id, OWNER, {
      mode: 'reassign',
      targetMealTypeId: replacement.id,
    });
    expect(await delegate(tool, copy)).toBe(
      '✅ Already copied 1 meal slot to 2026-01-13.'
    );
    expect(await delegate(tool, { ...copy, client_id: randomUUID() })).toMatch(
      /^Error \[VALIDATION\]/
    );
    expect(await ownerEntries(copy.target_date)).toHaveLength(1);
  });

  describe('by name, without switching', () => {
    const DAY = '2026-02-01';

    async function entriesOn(day: string) {
      const sys = await getSystemClient();
      try {
        const result = await sys.query(
          `SELECT user_id, created_by_user_id FROM food_entries
            WHERE user_id = ANY($1::uuid[]) AND entry_date = $2`,
          [ALL_IDS, day]
        );
        return result.rows;
      } finally {
        sys.release();
      }
    }

    it('logs for the person named, as the signed-in person', async () => {
      const result = await chatByName(DIARY, [OWNER])('sparky_manage_food', {
        ...logFood(DAY),
        family_member_id: OWNER,
      });

      expect(result).toMatch(/^Account: "Alex"\n\n✅/);
      expect(await entriesOn(DAY)).toEqual([
        { user_id: OWNER, created_by_user_id: DIARY },
      ]);
    });

    it('stays in their own account for "me"', async () => {
      const result = await chatByName(DIARY, [OWNER])('sparky_manage_food', {
        ...logFood('2026-02-02'),
        family_member_id: 'me',
      });

      expect(result).toMatch(/^✅/);
      expect(await entriesOn('2026-02-02')).toEqual([
        { user_id: DIARY, created_by_user_id: DIARY },
      ]);
    });

    it('finds the person inside an action wrapper', async () => {
      await chatByName(DIARY, [OWNER])('sparky_manage_food', {
        ...logFood('2026-02-03'),
        log_food: { family_member_id: OWNER },
      });

      expect(await entriesOn('2026-02-03')).toEqual([
        { user_id: OWNER, created_by_user_id: DIARY },
      ]);
    });

    it.each([
      ['their grant does not cover it', REPORTS, [OWNER], OWNER],
      ['the person gave no access', DIARY, [OWNER], REPORTS],
      ['a listed person has no grant any more', OWNER, [DIARY], DIARY],
      ['nobody gave them access', OWNER, [], DIARY],
      ['the ID is empty', DIARY, [OWNER], ''],
    ])(
      'writes to no diary when %s',
      async (_when, actorUserId, memberIds, named) => {
        const result = await chatByName(actorUserId, memberIds)(
          'sparky_manage_food',
          { ...logFood('2026-02-04'), family_member_id: named }
        );

        expect(result).toMatch(/^(Error \[FORBIDDEN\]|Invalid input)/);
        expect(await entriesOn('2026-02-04')).toEqual([]);
      }
    );

    it.each([
      [
        'delete_entry',
        { action: 'delete_entry', entry_type: 'food_entry_meal' },
      ],
      [
        'update_entry',
        { action: 'update_entry', entry_type: 'food_entry_meal', quantity: 9 },
      ],
    ])(
      "leaves the user's own meal alone when %s names someone else",
      async (_action, args) => {
        const sys = await getSystemClient();
        try {
          const { id } = (
            await sys.query(
              `INSERT INTO food_entry_meals
                 (user_id, created_by_user_id, updated_by_user_id, meal_type_id,
                  entry_date, name, quantity, unit)
               SELECT $1, $1, $1, id, '2026-02-05', 'chat-family-meal', 1, 'serving'
               FROM meal_types WHERE name = 'lunch' AND user_id IS NULL
               RETURNING id`,
              [DIARY]
            )
          ).rows[0];

          const result = await chatByName(DIARY, [OWNER])(
            'sparky_manage_food',
            { ...args, entry_id: id, family_member_id: OWNER }
          );

          expect(result).toMatch(/^Error \[NOT_FOUND\]/);
          const kept = await sys.query(
            'SELECT quantity::int FROM food_entry_meals WHERE id = $1',
            [id]
          );
          expect(kept.rows).toEqual([{ quantity: 1 }]);
        } finally {
          sys.release();
        }
      }
    );

    it('still lists the others when one row holds a bad permission', async () => {
      const sys = await getSystemClient();
      try {
        // The list shows names, so it leaves out anyone without a profile.
        await sys.query(
          `INSERT INTO public.profiles (id, full_name)
           SELECT unnest($1::uuid[]), 'Alex'`,
          [[OWNER, REPORTS]]
        );
        await sys.query(
          `INSERT INTO public.family_access
             (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
           VALUES ($1, $2, 'bad-row@example.test', '{"can_manage_diary": "maybe"}', true, 'active')`,
          [REPORTS, DIARY]
        );
        const users = await userRepository.getAccessibleUsers(DIARY);
        expect(users.map((user: { user_id: string }) => user.user_id)).toEqual([
          OWNER,
        ]);
      } finally {
        await sys.query(
          "DELETE FROM public.family_access WHERE family_email = 'bad-row@example.test'"
        );
        await sys.query('DELETE FROM public.profiles WHERE id = ANY($1)', [
          [OWNER, REPORTS],
        ]);
        sys.release();
      }
    });

    it('says whose entry an approval is about', async () => {
      const log = chatByName(DIARY, [OWNER]);
      const entryOf = async (accountId: string, named: string) => {
        await log('sparky_manage_food', {
          ...logFood('2026-02-06'),
          family_member_id: named,
        });
        const sys = await getSystemClient();
        const { rows } = await sys
          .query(
            'SELECT id FROM food_entries WHERE user_id = $1 AND entry_date = $2',
            [accountId, '2026-02-06']
          )
          .finally(() => sys.release());
        return rows[0].id as string;
      };
      const id = await entryOf(OWNER, OWNER);
      const ownId = await entryOf(DIARY, 'me');
      const summary = (input: Record<string, unknown>) =>
        signedInAs(DIARY, () =>
          getFamilyApprovalSummary('sparky_manage_food', input, DIARY, [
            { id: OWNER, name: 'Alex' },
          ])
        );
      const call = {
        action: 'delete_entry',
        entry_id: id,
        family_member_id: OWNER,
      };

      expect(await summary(call)).toEqual({
        kind: 'delete',
        text: expect.stringMatching(/^chat-family-oats.*\(Alex's account\)$/),
      });
      // An entry from the user's own diary is never described as Alex's.
      expect(await summary({ ...call, entry_id: ownId })).toEqual({
        kind: 'change',
        text: "Delete entry in Alex's account",
      });
      // Someone who gives no access any more is still named on the card.
      expect(
        await signedInAs(OWNER, () =>
          getFamilyApprovalSummary(
            'sparky_manage_food',
            { ...call, entry_id: ownId, family_member_id: DIARY },
            OWNER,
            [{ id: DIARY, name: 'Sam' }]
          )
        )
      ).toEqual({ kind: 'change', text: "Delete entry in Sam's account" });
    });
  });

  it('logs as the owner when they chat in their own account', async () => {
    const result = await chatIn(OWNER, OWNER)(
      'sparky_manage_food',
      logFood('2026-01-04')
    );

    expect(String(result)).not.toMatch(/^Error \[/);
    expect(await ownerEntries('2026-01-04')).toEqual([
      { user_id: OWNER, created_by_user_id: OWNER },
    ]);
  });

  it("keeps the delegate's chat in the owner's account apart from their own", async () => {
    const history = (accountUserId?: string) =>
      signedInAs(DIARY, () =>
        chatRepository.getChatHistoryByUserId(DIARY, accountUserId)
      ).then((rows) => rows.map((row: { content: string }) => row.content));
    await signedInAs(DIARY, async () => {
      await chatRepository.saveChatHistory({
        user_id: DIARY,
        content: 'in my own profile',
        messageType: 'user',
      });
      await chatRepository.saveChatHistory({
        user_id: DIARY,
        content: "in the owner's profile",
        messageType: 'user',
        metadata: { account_user_id: OWNER },
      });
    });

    expect(await history()).toEqual(['in my own profile']);
    expect(await history(OWNER)).toEqual(["in the owner's profile"]);

    await signedInAs(DIARY, () =>
      chatRepository.clearAllChatHistory(DIARY, OWNER)
    );
    expect(await history(OWNER)).toEqual([]);
    expect(await history()).toEqual(['in my own profile']);
  });

  it('claims a delegated turn once across concurrent database connections', async () => {
    const rowId = '00000000-0000-4000-b100-000000000005';
    const turnId = '00000000-0000-4000-b100-000000000006';
    const parts = [{ type: 'text', text: 'Sample prompt' }];
    const claim = () =>
      signedInAs(DIARY, () =>
        claimChatTurnPrompt(rowId, DIARY, 'Sample prompt', parts, {
          turnId,
          account_user_id: OWNER,
        })
      );
    expect((await Promise.all([claim(), claim()])).sort()).toEqual([
      false,
      true,
    ]);
    expect(
      await signedInAs(REPORTS, () => getChatTurnStatus(rowId, REPORTS, 300000))
    ).toBeUndefined();
    const status = (ms: number) =>
      signedInAs(DIARY, () => getChatTurnStatus(rowId, DIARY, ms));
    expect(await status(300_000)).toBe('pending');
    expect(await status(0)).toEqual({ error: 'The chat request timed out.' });
    await signedInAs(DIARY, () =>
      chatRepository.saveChatHistory({
        user_id: DIARY,
        content: 'Answer',
        messageType: 'assistant',
        metadata: { turnId, account_user_id: OWNER },
      })
    );
    expect(await status(300_000)).toBe('gone');
    const history = await signedInAs(DIARY, () =>
      chatRepository.getChatHistoryByUserId(DIARY, OWNER)
    );
    expect(history.filter((row: { id: string }) => row.id === rowId)).toEqual([
      expect.objectContaining({
        content: 'Sample prompt',
        metadata: { turnId, account_user_id: OWNER },
        parts,
      }),
    ]);
  });

  it('persists stop-before-claim without a visible synthetic prompt, and rejects late results', async () => {
    const id = '00000000-0000-4000-b100-000000000011';
    await signedInAs(DIARY, async () => {
      await cancelChatTurn(id, DIARY, OWNER, id);
      expect(
        await claimChatTurnPrompt(id, DIARY, 'Late prompt', [], { turnId: id })
      ).toBe(false);
      await markChatTurnFailed(id, DIARY, 'Late error');
      expect(
        await completeChatTurn(
          id,
          DIARY,
          { id, metadata: {}, content: 'Late answer', parts: [] },
          false
        )
      ).toBe(false);
      expect(await getChatTurnStatus(id, DIARY, 300000)).toBe('cancelled');
      expect(
        await chatRepository.getChatHistoryByUserId(DIARY, OWNER)
      ).not.toContainEqual(expect.objectContaining({ id }));
    });
  });

  it('uses the absolute claim deadline and preserves failures across readers', async () => {
    const id = '00000000-0000-4000-b100-000000000012';
    await signedInAs(DIARY, async () => {
      await claimChatTurnPrompt(id, DIARY, 'Sample', [], {
        turnId: id,
        turnDeadline: Date.now() - 1000,
      });
      expect(await getChatTurnStatus(id, DIARY, 300000)).toEqual({
        error: 'The chat request timed out.',
      });
      expect(
        await completeChatTurn(
          id,
          DIARY,
          { id, metadata: {}, content: 'Late answer', parts: [] },
          false
        )
      ).toBe(false);
      await markChatTurnFailed(id, DIARY, 'Provider unavailable');
      await cancelChatTurn(id, DIARY, DIARY, id);
      expect(await getChatTurnStatus(id, DIARY, 300000)).toEqual({
        error: 'Provider unavailable',
      });
    });
  });

  it('projects an approval checkpoint onto its saved assistant until the second turn completes', async () => {
    const original = '00000000-0000-4000-b100-000000000013';
    const assistant = '00000000-0000-4000-b100-000000000014';
    const id = '00000000-0000-4000-b100-000000000015';
    await signedInAs(DIARY, async () => {
      await claimChatTurnPrompt(original, DIARY, 'Sample approval', [], {
        turnId: original,
      });
      expect(
        await completeChatTurn(
          original,
          DIARY,
          {
            id: assistant,
            metadata: { turnId: original },
            content: 'Approval',
            parts: [],
          },
          false
        )
      ).toBe(true);
      await claimChatTurnPrompt(id, DIARY, '', [], {
        turnId: id,
        turnHidden: true,
        continuationOf: assistant,
      });
      const history = () => chatRepository.getChatHistoryByUserId(DIARY);
      expect(await history()).toContainEqual(
        expect.objectContaining({
          id: assistant,
          metadata: { turnId: original, pendingTurnId: id },
        })
      );
      expect(
        await completeChatTurn(
          id,
          DIARY,
          {
            id: assistant,
            metadata: { turnId: id },
            content: 'Approved',
            parts: [],
          },
          true
        )
      ).toBe(true);
      expect(await history()).toContainEqual(
        expect.objectContaining({ id: assistant, metadata: { turnId: id } })
      );
      expect(await history()).not.toContainEqual(
        expect.objectContaining({ id })
      );
      expect(await getChatTurnStatus(original, DIARY, 300000)).toBe('gone');
      expect(await getChatTurnStatus(id, DIARY, 300000)).toBe('gone');
    });
  });

  it.each(['failed', 'cancelled'] as const)(
    'settles a %s approval and keeps the original reply and terminal outcome',
    async (terminal) => {
      const id = randomUUID();
      const assistant = randomUUID();
      const originalTurn = randomUUID();
      const scope =
        terminal === 'cancelled'
          ? {}
          : {
              account_user_id: OWNER,
              chat_conversation_id: randomUUID(),
            };
      const metadata = { ...scope, turnId: originalTurn };
      const pending = [{ state: 'approval-requested' }];
      const responded = [{ state: 'approval-responded' }];
      const parts = [
        { state: 'output-available', output: { diaryEntry: 'saved' } },
      ];
      const allParts = [...parts, { type: 'text', text: ', and more' }];
      // Only Stop keeps the unfinished words.
      const saved =
        terminal === 'cancelled'
          ? { content: 'Original reply, and more', parts: allParts }
          : { content: 'Original reply', parts };
      const failure = 'The provider failed after the diary write.';
      await signedInAs(DIARY, async () => {
        await chatRepository.saveChatHistory({
          id: assistant,
          user_id: DIARY,
          messageType: 'assistant',
          content: 'Original reply',
          metadata,
          parts: pending,
        });
        await claimChatTurnPrompt(id, DIARY, '', [], {
          ...scope,
          turnId: id,
          turnHidden: true,
          continuationOf: assistant,
        });
        expect(
          await chatRepository.claimChatApproval(
            assistant,
            DIARY,
            pending,
            responded,
            id
          )
        ).toBe(true);
        await markChatTurnFailed(id, DIARY, 'Generic stream failure');
        expect(await getChatTurnStatus(id, DIARY, 300000)).toBe('pending');

        if (terminal === 'cancelled') {
          await cancelChatTurn(id, DIARY, DIARY, id);
        } else {
          // If the assistant no longer belongs to this approval, its update
          // affects zero rows. The earlier checkpoint write must roll back.
          await chatRepository.saveApprovalContinuation(assistant, DIARY, {
            content: 'Original reply',
            parts: responded,
            metadata: { ...metadata, turnId: randomUUID() },
          });
          await expect(
            settleFailedApprovalTurn(id, DIARY, failure, {
              id: assistant,
              parts,
            })
          ).rejects.toThrow('Approval continuation disappeared.');
          expect(await getChatTurnStatus(id, DIARY, 300000)).toBe('pending');
          expect(
            (await chatRepository.getChatHistoryEntryById(assistant, DIARY))
              ?.parts
          ).toEqual(responded);
          await chatRepository.saveApprovalContinuation(assistant, DIARY, {
            content: 'Original reply',
            parts: responded,
            metadata,
          });
        }
        const expected =
          terminal === 'cancelled' ? 'cancelled' : { error: failure };
        expect(
          await settleFailedApprovalTurn(id, DIARY, failure, {
            id: assistant,
            parts,
            stopped: { content: 'Original reply, and more', parts: allParts },
          })
        ).toEqual(expected);
        expect(
          await settleFailedApprovalTurn(id, DIARY, 'Late error', {
            id: assistant,
            parts: [],
          })
        ).toEqual(expected);
        expect(await getChatTurnStatus(id, DIARY, 300000)).toEqual(expected);
        expect(
          await chatRepository.getChatHistoryEntryById(assistant, DIARY)
        ).toMatchObject({
          ...saved,
          metadata,
        });
        const history = await chatRepository.getChatHistoryByUserId(
          DIARY,
          scope.account_user_id ?? DIARY
        );
        expect(history).toContainEqual(
          expect.objectContaining({
            id: assistant,
            ...saved,
            metadata:
              terminal === 'cancelled'
                ? metadata
                : { ...metadata, pendingTurnId: id },
          })
        );
      });
    }
  );

  it("uses the delegate's own AI service in the owner's account", async () => {
    const active = await signedInAs(DIARY, () =>
      chatRepository.getActiveAiServiceSetting(OWNER)
    );
    const listed = await signedInAs(DIARY, () =>
      chatRepository.getAiServiceSettingsByUserId(OWNER)
    );

    expect(active?.id).toBe(diaryServiceId);
    expect(listed.map((s: { id: string }) => s.id)).toEqual([diaryServiceId]);
  });

  it("keeps the owner's meal plan and its diary entries when a delegate changes the plan", async () => {
    const sys = await getSystemClient();
    try {
      const { id } = (
        await sys.query(
          `INSERT INTO meal_plan_templates
             (user_id, plan_name, start_date, is_active)
           VALUES ($1, 'chat-family-plan', '2026-01-01', true) RETURNING id`,
          [OWNER]
        )
      ).rows[0];
      await sys.query(
        `INSERT INTO meal_plan_template_assignments
           (template_id, day_of_week, meal_type_id, item_type, food_id, quantity, unit)
         SELECT $1, 1, mt.id, 'food', $2, 100, 'g'
           FROM meal_types mt WHERE mt.user_id IS NULL AND mt.name = 'breakfast'`,
        [id, foodId]
      );
      await sys.query(
        `INSERT INTO food_entries
           (user_id, food_id, meal_type_id, quantity, unit, entry_date, meal_plan_template_id)
         SELECT $1, $2, mt.id, 100, 'g', '2099-01-01', $3
           FROM meal_types mt WHERE mt.user_id IS NULL AND mt.name = 'breakfast'`,
        [OWNER, foodId, id]
      );

      // Seeing the plan takes the food library grant as well.
      for (const [seesPlan, refusal] of [
        [false, /^Error \[NOT_FOUND\]/],
        [true, /^Error \[FORBIDDEN\]/],
      ] as const) {
        await sys.query(
          `UPDATE family_access
              SET access_permissions = access_permissions || $2::jsonb
            WHERE family_user_id = $1`,
          [DIARY, JSON.stringify({ can_view_food_library: seesPlan })]
        );
        expect(
          await chatByName(DIARY, [OWNER])('sparky_manage_meal_plans', {
            action: 'delete_meal_plan',
            plan_id: id,
            family_member_id: OWNER,
          })
        ).toMatch(refusal);
        await expect(
          signedInAs(DIARY, () =>
            mealPlanTemplateService.updateMealPlanTemplate(id, OWNER, {
              plan_name: 'changed',
              assignments: [],
            })
          )
        ).rejects.toMatchObject({ statusCode: 403 });

        const left = await sys.query(
          `SELECT t.plan_name,
                  (SELECT COUNT(*)::int FROM meal_plan_template_assignments
                    WHERE template_id = t.id) AS assignments,
                  (SELECT COUNT(*)::int FROM food_entries
                    WHERE meal_plan_template_id = t.id) AS entries
             FROM meal_plan_templates t WHERE t.id = $1`,
          [id]
        );
        expect(left.rows).toEqual([
          { plan_name: 'chat-family-plan', assignments: 1, entries: 1 },
        ]);
      }
    } finally {
      await sys.query(
        `UPDATE family_access
            SET access_permissions = access_permissions - 'can_view_food_library'
          WHERE family_user_id = $1`,
        [DIARY]
      );
      sys.release();
    }
  });

  it("keeps run programs out of a family member's account", async () => {
    const result = await chatIn(OWNER, DIARY)('sparky_manage_run_program', {
      action: 'get_run_program',
    });

    expect(String(result)).toContain("only works in the user's own account");
  });
});
