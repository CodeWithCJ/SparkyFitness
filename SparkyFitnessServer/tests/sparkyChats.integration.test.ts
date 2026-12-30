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
import { endPool } from '../db/poolManager.js';
import chatRepository, {
  claimChatTurnPrompt,
  completeChatTurn,
  createSparkyChat,
  deleteSparkyChat,
  isOwnChat,
  listSparkyChats,
  renameSparkyChat,
} from '../models/chatRepository.js';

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

    it.each([
      ['deleting', () => deleteSparkyChat(DAN, DAN, null)],
      ['clearing', () => chatRepository.clearAllChatHistory(DAN)],
    ])('%s also removes an answer being saved', async (_name, remove) => {
      const prompt = randomUUID();
      await addMessage(DAN, null, 'question', { turnId: prompt });
      // What completeChatTurn does, held open on this connection.
      await db!.query('BEGIN');
      await db!.query(
        `UPDATE sparky_chat_history SET metadata = metadata || '{"turnState":"complete"}'
         WHERE user_id = $1 AND metadata->>'turnId' = $2`,
        [DAN, prompt]
      );
      await addMessage(DAN, null, 'late answer', { turnId: prompt });
      const removed = remove();
      await vi.waitFor(async () =>
        expect(
          (await db!.query('SELECT 1 FROM pg_locks WHERE NOT granted')).rowCount
        ).toBeGreaterThan(0)
      );
      await db!.query('COMMIT');
      await removed;
      expect(await messagesOf(DAN)).not.toContain('late answer');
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
