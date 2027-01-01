/**
 * The rules the database itself keeps for a person's Sparky chats. Skipped
 * unless a test database is reachable; REQUIRE_TEST_DB=1 makes that a failure.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { endPool, getSystemClient } from '../db/poolManager.js';
import chatRepository, {
  cancelChatTurn,
  getChatTurnStatus,
  saveStoppedAnswer,
  claimChatTurnPrompt,
  clearCoachThread,
  completeChatTurn,
  createSparkyChat,
  deleteSparkyChat,
  isOwnChat,
  listSparkyChats,
  lockAccountChatsForDelete,
  lockForDelete,
  renameSparkyChat,
} from '../models/chatRepository.js';
import userRepository from '../models/userRepository.js';
import { cleanDemoUserData } from '../services/demoSeedService.js';
import { ownApplicationNames } from '../db/applicationName.js';
import { countBehind } from './helpers/raceGate.js';

const NAME = process.env.SPARKY_FITNESS_DB_NAME ?? '';

async function connect(): Promise<pg.Client | null> {
  const required = process.env.REQUIRE_TEST_DB === '1';
  // It seeds and deletes users, so only ever against a test database.
  if (
    !process.env.SPARKY_FITNESS_DB_HOST ||
    !/(^|[_-])test([_-]|$)/i.test(NAME)
  ) {
    if (required) {
      throw new Error(
        'REQUIRE_TEST_DB=1 needs SPARKY_FITNESS_DB_HOST and a SPARKY_FITNESS_DB_NAME containing "test".'
      );
    }
    return null;
  }
  const client = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await client.connect();
    return client;
  } catch (error) {
    await client.end().catch(() => {});
    if (required) throw error;
    return null;
  }
}

const db = await connect();
const ANNE = randomUUID();
const BEN = randomUUID();
const CARA = randomUUID();
const DAN = randomUUID();

async function addChat(userId: string): Promise<string> {
  const { rows } = await db!.query(
    'INSERT INTO sparky_chats (user_id, account_user_id) VALUES ($1, $1) RETURNING id',
    [userId]
  );
  return rows[0].id;
}

function addMessage(
  userId: string,
  chatId: string | null,
  content: string,
  metadata: object | null = null
) {
  return db!.query(
    `INSERT INTO sparky_chat_history (user_id, chat_id, content, message_type, metadata)
     VALUES ($1, $2, $3, 'user', $4)`,
    [userId, chatId, content, metadata]
  );
}

async function messagesOf(userId: string): Promise<string[]> {
  const { rows } = await db!.query(
    'SELECT content FROM sparky_chat_history WHERE user_id = $1 ORDER BY content',
    [userId]
  );
  return rows.map((row: { content: string }) => row.content);
}

describe.skipIf(!db)('sparky_chats', () => {
  beforeAll(async () => {
    for (const id of [ANNE, BEN, CARA, DAN]) {
      await db!.query(
        `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
         VALUES ($1, 'Chat test', $2, true, now(), now())`,
        [id, `${id}@example.com`]
      );
    }
  });

  afterAll(async () => {
    await db!.query('DELETE FROM "user" WHERE id = ANY($1)', [
      [ANNE, BEN, CARA, DAN],
    ]);
    await db!.end();
    await endPool();
  });

  it('deletes only the messages of the deleted chat', async () => {
    const kept = await addChat(ANNE);
    const gone = await addChat(ANNE);
    await addMessage(ANNE, null, 'original');
    await addMessage(ANNE, kept, 'kept');
    await addMessage(ANNE, gone, 'gone');

    await db!.query('DELETE FROM sparky_chats WHERE id = $1', [gone]);

    expect(await messagesOf(ANNE)).toEqual(['kept', 'original']);
  });

  it("refuses a message in another person's chat", async () => {
    const annes = await addChat(ANNE);
    await expect(addMessage(BEN, annes, 'not mine')).rejects.toThrow(
      /sparky_chat_history_chat_fkey/
    );
  });

  it('keeps coach messages out of the chats', async () => {
    const chat = await addChat(ANNE);
    const coach = { coach_id: randomUUID() };
    await expect(addMessage(ANNE, chat, 'nudge', coach)).rejects.toThrow(
      /sparky_chat_history_coach_chat_check/
    );
    await expect(addMessage(BEN, null, 'nudge', coach)).resolves.toBeDefined();
  });

  it('keeps one original chat per person and account', async () => {
    const addOriginal = (accountId: string) =>
      db!.query(
        `INSERT INTO sparky_chats (user_id, account_user_id, is_original)
         VALUES ($1, $2, true)`,
        [ANNE, accountId]
      );
    await addOriginal(ANNE);
    await addOriginal(BEN);
    await expect(addOriginal(ANNE)).rejects.toThrow(/uq_sparky_chats_original/);
  });

  it('reads one chat at a time and clears only the original', async () => {
    const chat = await addChat(CARA);
    const coachId = randomUUID();
    await addMessage(CARA, null, 'original');
    await addMessage(CARA, chat, 'second');
    await addMessage(CARA, null, 'nudge', { coach_id: coachId });
    const read = async (coach: string | null, chatId?: string) =>
      (
        await chatRepository.getChatHistoryByUserId(CARA, CARA, coach, chatId)
      ).map((row: { content: string }) => row.content);

    expect(await read(null)).toEqual(['original']);
    expect(await read(null, chat)).toEqual(['second']);
    expect(await read(coachId)).toEqual(['nudge']);

    await db!.query(
      `UPDATE sparky_chat_history SET created_at = NOW() - INTERVAL '8 days'
       WHERE user_id = $1 AND content <> 'nudge'`,
      [CARA]
    );
    await chatRepository.clearOldChatHistory(CARA);
    expect(await messagesOf(CARA)).toEqual(['nudge', 'second']);

    await chatRepository.clearAllChatHistory(CARA);
    expect(await messagesOf(CARA)).toEqual(['second']);
  });

  it('saves a prompt and its answer in the same chat', async () => {
    const chat = await addChat(CARA);
    const prompt = randomUUID();
    await claimChatTurnPrompt(
      prompt,
      CARA,
      'question',
      [],
      { turnId: prompt },
      chat
    );
    await completeChatTurn(
      prompt,
      CARA,
      {
        id: randomUUID(),
        content: 'answer',
        parts: [],
        metadata: { turnId: prompt },
      },
      false
    );
    await chatRepository.saveChatHistory({
      user_id: CARA,
      chat_id: chat,
      content: 'saved whole',
      messageType: 'user',
    });

    const rows = await chatRepository.getChatHistoryByUserId(
      CARA,
      CARA,
      null,
      chat
    );
    expect(rows.map((row: { content: string }) => row.content)).toEqual([
      'question',
      'answer',
      'saved whole',
    ]);
  });

  it('accepts only a new chat of the same person and account', async () => {
    const chat = await addChat(ANNE);
    const {
      rows: [original],
    } = await db!.query(
      `INSERT INTO sparky_chats (user_id, account_user_id, is_original)
       VALUES ($1, $2, true) RETURNING id`,
      [ANNE, CARA]
    );
    expect(await isOwnChat(chat, ANNE, ANNE)).toBe(true);
    expect(await isOwnChat(chat, ANNE, BEN)).toBe(false);
    expect(await isOwnChat(chat, BEN, BEN)).toBe(false);
    expect(await isOwnChat(original.id, ANNE, CARA)).toBe(false);
  });

  it('leaves a pending approval in another chat alone', async () => {
    const pending = [{ state: 'approval-requested', approval: { id: 'a' } }];
    const allowed = [{ state: 'approval-responded', approval: { id: 'a' } }];
    const ask = async (chat: string | null) => {
      const id = randomUUID();
      await chatRepository.saveChatHistory({
        id,
        user_id: BEN,
        chat_id: chat,
        content: '',
        messageType: 'assistant',
        parts: pending,
      });
      return id;
    };
    const first = await addChat(BEN);
    const second = await addChat(BEN);
    const inOriginal = await ask(null);
    const inFirst = await ask(first);
    const inSecond = await ask(second);
    const stateOf = async (id: string) =>
      (await chatRepository.getChatHistoryEntryById(id, BEN)).parts[0].state;

    // An app may send one conversation ID for all its chats, here none at all.
    await chatRepository.cancelChatApprovals(BEN, BEN, undefined, first);
    expect(await stateOf(inFirst)).toBe('output-denied');
    expect(await stateOf(inSecond)).toBe('approval-requested');
    expect(await stateOf(inOriginal)).toBe('approval-requested');

    const answerFrom = async (chat: string) => {
      const turn = randomUUID();
      await claimChatTurnPrompt(
        turn,
        BEN,
        '',
        [],
        { turnId: turn, turnHidden: true, continuationOf: inSecond },
        chat
      );
      return chatRepository.claimChatApproval(
        inSecond,
        BEN,
        pending,
        allowed,
        turn
      );
    };
    expect(await answerFrom(first)).toBe(false);
    // The refused answer must not send a recovering app to its own turn.
    const [asked] = await chatRepository.getChatHistoryByUserId(
      BEN,
      BEN,
      null,
      second
    );
    expect(asked.metadata).toBeNull();
    expect(await answerFrom(second)).toBe(true);
  });

  describe('the chat list', () => {
    const list = async (account = DAN) =>
      (await listSparkyChats(DAN, account)).map(({ id, title }) => [id, title]);
    let trip: string;

    beforeEach(async () => {
      for (const table of ['sparky_chat_history', 'sparky_chats'])
        await db!.query(`DELETE FROM ${table} WHERE user_id = $1`, [DAN]);
      trip = await createSparkyChat(DAN, DAN);
      await createSparkyChat(DAN, DAN); // never written in
      const say = (chat: string | null, content: string, minute: number) =>
        db!.query(
          `INSERT INTO sparky_chat_history (user_id, chat_id, content, message_type, created_at)
           VALUES ($1, $2, $3, 'user', TIMESTAMPTZ '2026-01-01' + $4 * INTERVAL '1 minute')`,
          [DAN, chat, content, minute]
        );
      await say(null, `${' '.repeat(501)}What should\n I eat? `, 1);
      await say(trip, '[Image message]', 2);
      await say(trip, `Plan ${'a'.repeat(200)}`, 3);
      await say(null, 'Thanks', 4);
      // Neither a coach's thread nor a hidden turn is part of a chat.
      await addMessage(DAN, null, 'nudge', { coach_id: randomUUID() });
      await addMessage(DAN, trip, 'hidden', { turnHidden: true });
      await addMessage(DAN, null, 'for Anne', { account_user_id: ANNE });
    });

    it('titles written chats from their first words, newest first', async () => {
      expect(await list()).toEqual([
        [null, 'What should I eat?'],
        [trip, `Plan ${'a'.repeat(95)}`],
      ]);
      expect(await list(ANNE)).toEqual([[null, 'for Anne']]);
    });

    it('renames both kinds of chat, only in their own account', async () => {
      expect(await renameSparkyChat(DAN, ANNE, trip, 'No')).toBe(false);
      expect(await renameSparkyChat(ANNE, ANNE, trip, 'No')).toBe(false);
      expect(await renameSparkyChat(DAN, DAN, trip, 'Trip')).toBe(true);
      for (const name of ['Meal', 'Meals'])
        expect(await renameSparkyChat(DAN, DAN, null, name)).toBe(true);
      expect(await list()).toEqual([
        [null, 'Meals'],
        [trip, 'Trip'],
      ]);
      expect(await list(ANNE)).toEqual([[null, 'for Anne']]);
    });

    it("clears one coach's thread and nothing else", async () => {
      const coach = randomUUID();
      const other = randomUUID();
      const chat = await createSparkyChat(DAN, DAN);
      await addMessage(DAN, null, 'cleared', { coach_id: coach });
      // Saved before the routes put the ID in lower case.
      await addMessage(DAN, null, 'cleared too', {
        coach_id: coach.toUpperCase(),
      });
      const thread = await chatRepository.getChatHistoryByUserId(
        DAN,
        DAN,
        coach
      );
      expect(thread.map((row: { content: string }) => row.content)).toEqual([
        'cleared',
        'cleared too',
      ]);
      await addMessage(DAN, null, 'other coach', { coach_id: other });
      await addMessage(DAN, null, 'in the original');
      await addMessage(DAN, chat, 'in a chat');
      await addMessage(BEN, null, "someone else's", { coach_id: coach });

      await clearCoachThread(DAN, coach);

      const left = await messagesOf(DAN);
      expect(left).not.toContain('cleared');
      expect(left).not.toContain('cleared too');
      expect(left).toEqual(
        expect.arrayContaining(['other coach', 'in the original', 'in a chat'])
      );
      expect(await messagesOf(BEN)).toContain("someone else's");
    });

    it('deletes one chat with its name and leaves the coaches alone', async () => {
      await renameSparkyChat(DAN, DAN, trip, 'Trip');
      await renameSparkyChat(DAN, DAN, null, 'Meals');
      expect(await deleteSparkyChat(DAN, ANNE, trip)).toBe(false);
      expect(await deleteSparkyChat(DAN, DAN, null)).toBe(true);
      expect(await list()).toEqual([[trip, 'Trip']]);
      expect(await messagesOf(DAN)).toContain('nudge');
      expect(await messagesOf(DAN)).toContain('for Anne');

      await addMessage(DAN, null, 'Fresh start');
      expect(await list()).toContainEqual([null, 'Fresh start']);

      expect(await deleteSparkyChat(DAN, DAN, trip)).toBe(true);
      expect(await deleteSparkyChat(DAN, DAN, trip)).toBe(false);
      expect(await list()).toEqual([[null, 'Fresh start']]);
    });

    it('forgets the original name when an older app clears it', async () => {
      await renameSparkyChat(DAN, DAN, null, 'Meals');
      await chatRepository.clearAllChatHistory(DAN);
      await addMessage(DAN, null, 'After clearing');
      expect((await list())[0]).toEqual([null, 'After clearing']);
    });

    // Holds a transaction open on this connection until `start` waits for it, on
    // the kind of lock named by `lock` if given.
    const overlap = async <T>(
      hold: () => Promise<unknown>,
      start: () => Promise<T>,
      finish: () => Promise<unknown>,
      lock?: string
    ) => {
      let started: Promise<T> | undefined;
      const { rows } = await db!.query('SELECT pg_backend_pid() AS pid');
      const pid: number = rows[0].pid;
      await db!.query('BEGIN');
      try {
        await hold();
        started = start();
        started.catch(() => {}); // it is awaited below
        await vi.waitFor(
          async () => {
            // Without this a transaction keeps seeing its first list of sessions.
            await db!.query('SELECT pg_stat_clear_snapshot()');
            expect(await countBehind(db!, pid)).toBeGreaterThan(0);
          },
          { timeout: 10000, interval: 50 }
        );
        if (lock) {
          const { rows: waits } = await db!.query(
            `SELECT DISTINCT wait_event FROM pg_stat_activity
             WHERE $1 = ANY(pg_blocking_pids(pid)) AND application_name = ANY($2::text[])`,
            [pid, ownApplicationNames()]
          );
          expect(waits).toEqual([{ wait_event: lock }]);
        }
        await finish();
        await db!.query('COMMIT');
        return await started;
      } finally {
        await db!.query('ROLLBACK');
        await started?.catch(() => {});
      }
    };
    const lockRow = (id: string) =>
      db!.query('SELECT 1 FROM sparky_chat_history WHERE id = $1 FOR UPDATE', [
        id,
      ]);
    const addApproval = async (
      parts: unknown[],
      turn: object = {},
      person = DAN,
      chat: string | null = trip
    ) => {
      const [prompt, answer] = [randomUUID(), randomUUID()];
      await chatRepository.saveChatHistory({
        id: answer,
        user_id: person,
        chat_id: chat,
        messageType: 'assistant',
        content: 'May I?',
        parts,
      });
      await claimChatTurnPrompt(
        prompt,
        person,
        '',
        [],
        { turnId: prompt, turnHidden: true, continuationOf: answer, ...turn },
        chat
      );
      return { prompt, answer };
    };

    it.each([
      ['deleting', false, () => deleteSparkyChat(DAN, DAN, null)],
      ['clearing', false, () => chatRepository.clearAllChatHistory(DAN)],
      ['deleting a new chat', true, () => deleteSparkyChat(DAN, DAN, trip)],
    ])(
      '%s also removes an answer being saved',
      async (_name, isNew, remove) => {
        const chat = isNew ? trip : null;
        const prompt = randomUUID();
        await addMessage(DAN, chat, 'question', { turnId: prompt });
        // What completeChatTurn does.
        await overlap<unknown>(
          () =>
            db!.query(
              `UPDATE sparky_chat_history SET metadata = metadata || '{"turnState":"complete"}'
               WHERE user_id = $1 AND metadata->>'turnId' = $2`,
              [DAN, prompt]
            ),
          remove,
          () => addMessage(DAN, chat, 'late answer', { turnId: prompt })
        );
        expect(await messagesOf(DAN)).not.toContain('late answer');
      }
    );

    it('lets a chat be deleted while an approval in it is answered', async () => {
      const asked = [{ state: 'approval-requested' }];
      const answered = [{ state: 'approval-responded' }];
      const { prompt, answer } = await addApproval(asked);
      // What deleteSparkyChat does.
      const claimed = await overlap(
        () => lockRow(prompt),
        () =>
          chatRepository.claimChatApproval(
            answer,
            DAN,
            asked,
            answered,
            prompt
          ),
        () => db!.query('DELETE FROM sparky_chats WHERE id = $1', [trip])
      );
      expect(claimed).toBe(false);
    });

    it('lets a chat be deleted while a stopped approval is settled', async () => {
      const { prompt, answer } = await addApproval(
        [{ state: 'approval-responded' }],
        { approvalClaimed: true, turnState: 'cancelled' }
      );
      // What settleFailedApprovalTurn does.
      const removed = await overlap(
        () => lockRow(prompt),
        () => deleteSparkyChat(DAN, DAN, trip),
        async () => {
          // Refused if the delete had already reached the chat.
          await db!.query(
            'SELECT 1 FROM sparky_chats WHERE id = $1 FOR KEY SHARE NOWAIT',
            [trip]
          );
          await db!.query(
            "UPDATE sparky_chat_history SET parts = '[]' WHERE id = $1",
            [answer]
          );
        }
      );
      expect(removed).toBe(true);
    });

    it.each([
      ['the original chat', false],
      ['a new chat', true],
    ])(
      'lets %s be deleted twice as its answer is saved',
      async (_name, isNew) => {
        const chat = isNew ? trip : null;
        const prompt = randomUUID();
        await addMessage(DAN, chat, 'earlier');
        await addMessage(DAN, chat, 'question', {
          turnId: prompt,
          turnState: 'complete',
        });
        // A first delete that waited for the answer still holds its prompt.
        const second = await overlap(
          async () => {
            await lockForDelete(db!, DAN, DAN, chat);
            await db!.query(
              "SELECT 1 FROM sparky_chat_history WHERE metadata->>'turnId' = $1 FOR UPDATE",
              [prompt]
            );
          },
          () => deleteSparkyChat(DAN, DAN, chat),
          () =>
            isNew
              ? db!.query('DELETE FROM sparky_chats WHERE id = $1', [trip])
              : db!.query(
                  'DELETE FROM sparky_chat_history WHERE user_id = $1 AND chat_id IS NULL',
                  [DAN]
                ),
          'advisory'
        );
        // The new chat is gone by then; the original one always exists.
        expect(second).toBe(!isNew);
      }
    );

    it('clears old messages after a delete that is running', async () => {
      const cleared = await overlap(
        () => lockForDelete(db!, DAN, DAN, null),
        () => chatRepository.clearOldChatHistory(DAN),
        async () => {},
        'advisory'
      );
      expect(cleared).toBe(true);
    });

    it('saves a new prompt only after a delete that is running', async () => {
      const send = (chat: string | null) =>
        overlap(
          () => lockForDelete(db!, DAN, DAN, chat),
          () =>
            claimChatTurnPrompt(
              randomUUID(),
              DAN,
              'follow-up',
              [],
              { turnId: randomUUID() },
              chat
            ),
          () => db!.query('DELETE FROM sparky_chats WHERE id = $1', [chat]),
          'advisory'
        );
      expect(await send(null)).toBe(true);
      // Its chat is gone by then.
      await expect(send(trip)).rejects.toMatchObject({
        constraint: 'sparky_chat_history_chat_fkey',
      });
    });

    it.each([
      ['deleting', () => deleteSparkyChat(DAN, DAN, null)],
      ['clearing', () => chatRepository.clearAllChatHistory(DAN)],
    ])(
      '%s the original chat keeps a new chat prompt stopped',
      async (_name, remove) => {
        const [prompt, turnId] = [randomUUID(), randomUUID()];
        await cancelChatTurn(prompt, DAN, DAN, turnId);
        // Stopped, but real messages.
        const stopped = { turnId: randomUUID(), turnState: 'cancelled' };
        await addMessage(DAN, null, 'stopped, shown', {
          ...stopped,
          turnDeadline: 1,
        });
        await addMessage(DAN, null, 'stopped, hidden', {
          ...stopped,
          turnHidden: true,
        });
        await remove();
        const left = await messagesOf(DAN);
        expect(left).not.toContain('stopped, shown');
        expect(left).not.toContain('stopped, hidden');
        expect(
          await claimChatTurnPrompt(prompt, DAN, 'late', [], { turnId }, trip)
        ).toBe(false);
        // No prompt is delayed this long.
        await db!.query(
          "UPDATE sparky_chat_history SET created_at = now() - interval '2 days' WHERE id = $1",
          [prompt]
        );
        await remove();
        const { rowCount } = await db!.query(
          'SELECT 1 FROM sparky_chat_history WHERE id = $1',
          [prompt]
        );
        expect(rowCount).toBe(0);
      }
    );

    it('does not restart a stopped prompt after a delete that is running', async () => {
      const [prompt, turnId] = [randomUUID(), randomUUID()];
      await cancelChatTurn(prompt, DAN, DAN, turnId);
      await db!.query('BEGIN');
      let claimed: Promise<boolean> | undefined;
      let timer: NodeJS.Timeout | undefined;
      try {
        await lockForDelete(db!, DAN, DAN, null);
        claimed = claimChatTurnPrompt(prompt, DAN, 'late', [], { turnId });
        const waited = new Promise((resolve) => {
          timer = setTimeout(resolve, 2000, 'waited');
        });
        expect(await Promise.race([claimed, waited])).toBe(false);
      } finally {
        clearTimeout(timer);
        await db!.query('ROLLBACK');
        await claimed?.catch(() => {});
      }
    });

    const stoppedAnswer = (turnId: string) => ({
      id: randomUUID(),
      content: 'half an answer',
      parts: [{ type: 'text', text: 'half an answer' }],
      metadata: { turnId },
    });

    it('keeps a stopped answer in its chat, before the next message', async () => {
      const [prompt, turnId] = [randomUUID(), randomUUID()];
      await claimChatTurnPrompt(prompt, DAN, 'question', [], { turnId }, trip);
      // Not stopped: only completeChatTurn may save it.
      expect(await saveStoppedAnswer(prompt, DAN, stoppedAnswer(turnId))).toBe(
        false
      );
      await cancelChatTurn(prompt, DAN, DAN, turnId);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await claimChatTurnPrompt(
        randomUUID(),
        DAN,
        'next question',
        [],
        { turnId: randomUUID() },
        trip
      );
      expect(await saveStoppedAnswer(prompt, DAN, stoppedAnswer(turnId))).toBe(
        true
      );
      const history = await chatRepository.getChatHistoryByUserId(
        DAN,
        DAN,
        null,
        trip
      );
      expect(
        history.map((row: { content: string }) => row.content).slice(-3)
      ).toEqual(['question', 'half an answer', 'next question']);
      expect(await getChatTurnStatus(prompt, DAN, 300000)).toBe('cancelled');
    });

    it.each([
      ['the original chat', false],
      ['a new chat', true],
    ])(
      'lets %s be deleted while a stopped answer is saved',
      async (_name, isNew) => {
        const chat = isNew ? trip : null;
        const [prompt, turnId] = [randomUUID(), randomUUID()];
        await claimChatTurnPrompt(
          prompt,
          DAN,
          'question',
          [],
          { turnId },
          chat
        );
        await cancelChatTurn(prompt, DAN, DAN, turnId);
        // What saveStoppedAnswer does: the delete waits, then takes it along.
        await overlap<unknown>(
          () => lockRow(prompt),
          () => deleteSparkyChat(DAN, DAN, chat),
          () => addMessage(DAN, chat, 'late answer', { turnId })
        );
        expect(await messagesOf(DAN)).not.toContain('late answer');
        // One that comes after the delete finds its prompt gone.
        expect(
          await saveStoppedAnswer(prompt, DAN, stoppedAnswer(turnId))
        ).toBe(false);
        // Nor when Stop also comes after it and leaves its hidden claim.
        await cancelChatTurn(prompt, DAN, DAN, turnId);
        expect(
          await saveStoppedAnswer(prompt, DAN, stoppedAnswer(turnId))
        ).toBe(false);
      }
    );

    const addAccount = async () => {
      const id = randomUUID();
      await db!.query(
        `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
         VALUES ($1, 'Chat test', $2, true, now(), now())`,
        [id, `${id}@example.com`]
      );
      return id;
    };

    it.each([
      ['their own chat', true],
      ["a relative's chat in it", false],
    ])(
      'lets an account be deleted while an approval is saved in %s',
      async (_name, own) => {
        const account = await addAccount();
        const chat = own ? null : await createSparkyChat(DAN, account);
        const { prompt, answer } = await addApproval(
          [],
          {},
          own ? account : DAN,
          chat
        );
        // What claimChatApproval, completeChatTurn and settleFailedApprovalTurn do.
        const deleted = await overlap(
          () => lockRow(prompt),
          () => userRepository.deleteUser(account),
          async () => {
            // Refused if the delete had already reached the account.
            await db!.query(
              'SELECT 1 FROM "user" WHERE id = $1 FOR KEY SHARE NOWAIT',
              [account]
            );
            await db!.query(
              "UPDATE sparky_chat_history SET parts = '[1]' WHERE id = $1",
              [answer]
            );
          }
        );
        expect(deleted).toBe(true);
      }
    );

    it.each([
      ['its owner', true],
      ['a relative', false],
    ])(
      'deletes an account after a chat delete by %s that is running',
      async (_name, own) => {
        const account = await addAccount();
        if (!own) await createSparkyChat(DAN, account);
        const deleted = await overlap(
          () => lockForDelete(db!, own ? account : DAN, account, null),
          () => userRepository.deleteUser(account),
          async () => {},
          'advisory'
        );
        expect(deleted).toBe(true);
      }
    );

    it('starts no chat in an account that is being deleted', async () => {
      const account = await addAccount();
      const started = overlap(
        () => lockAccountChatsForDelete(db!, account),
        () => createSparkyChat(DAN, account),
        () => db!.query('DELETE FROM "user" WHERE id = $1', [account]),
        'advisory'
      );
      await expect(started).rejects.toMatchObject({
        constraint: 'sparky_chats_account_user_id_fkey',
      });
    });

    it('lets sample data be cleared while an approval is saved', async () => {
      const account = await addAccount();
      const { prompt, answer } = await addApproval([], {}, account, null);
      const clear = async () => {
        const client = await getSystemClient();
        try {
          await client.query('BEGIN');
          await cleanDemoUserData(client, account);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      };
      await overlap(
        () => lockRow(prompt),
        clear,
        () =>
          db!.query(
            "UPDATE sparky_chat_history SET parts = '[1]' WHERE id = $1",
            [answer]
          )
      );
      expect(await messagesOf(account)).toEqual([]);
      await userRepository.deleteUser(account);
    });

    it('refuses to lock a delete outside a transaction', async () => {
      await expect(lockForDelete(db!, DAN, DAN, null)).rejects.toThrow(
        'require an active transaction'
      );
    });

    it('deletes the original chat without waiting for a coach', async () => {
      await addMessage(DAN, null, 'to a coach', {
        turnId: randomUUID(),
        coach_id: randomUUID(),
      });
      await db!.query('BEGIN');
      let removed: Promise<boolean> | undefined;
      let timer: NodeJS.Timeout | undefined;
      try {
        await db!.query(
          "SELECT 1 FROM sparky_chat_history WHERE user_id = $1 AND content = 'to a coach' FOR UPDATE",
          [DAN]
        );
        removed = deleteSparkyChat(DAN, DAN, null);
        const waited = new Promise((resolve) => {
          timer = setTimeout(resolve, 2000, 'waited');
        });
        expect(await Promise.race([removed, waited])).toBe(true);
      } finally {
        clearTimeout(timer);
        await db!.query('ROLLBACK');
        await removed?.catch(() => {});
      }
      expect(await messagesOf(DAN)).toContain('to a coach');
    });
  });

  it('can run twice without losing chats', async () => {
    const chat = await addChat(BEN);
    await addMessage(BEN, chat, 'still here');
    await db!.query(
      readFileSync(
        path.join(
          __dirname,
          '../db/migrations/20261231140000_create_sparky_chats.sql'
        ),
        'utf-8'
      )
    );
    expect(await messagesOf(BEN)).toContain('still here');
  });
});
