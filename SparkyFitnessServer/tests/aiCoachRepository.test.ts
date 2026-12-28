import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  client: {
    query: vi.fn(),
    release: vi.fn(),
    getTransactionStatus: () => 'I',
  },
}));

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(async () => mocks.client),
  getSystemClient: vi.fn(async () => mocks.client),
}));

import aiCoachRepository from '../models/aiCoachRepository.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('clearNudgesForDay', () => {
  it('removes the day’s messages from the chat too, in one transaction', async () => {
    mocks.client.query.mockImplementation(async (sql: string) => {
      if (sql.includes('DELETE FROM coach_nudges')) {
        return {
          rowCount: 2,
          rows: [{ chat_message_id: 'm1' }, { chat_message_id: 'm2' }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const cleared = await aiCoachRepository.clearNudgesForDay(
      'u1',
      '2026-11-25'
    );

    expect(cleared).toBe(2);
    const sqls = mocks.client.query.mock.calls.map((call) => call[0]);
    expect(sqls[0]).toBe('BEGIN');
    const chatDelete = mocks.client.query.mock.calls.find((call) =>
      String(call[0]).includes('DELETE FROM sparky_chat_history')
    );
    expect(chatDelete?.[1]).toEqual(['u1', ['m1', 'm2']]);
    expect(sqls.at(-1)).toBe('COMMIT');
    expect(mocks.client.release).toHaveBeenCalledOnce();
  });

  it('touches no chat message when there was nothing to clear', async () => {
    mocks.client.query.mockResolvedValue({ rowCount: 0, rows: [] });
    expect(await aiCoachRepository.clearNudgesForDay('u1', '2026-11-25')).toBe(
      0
    );
    expect(
      mocks.client.query.mock.calls.some((call) =>
        String(call[0]).includes('sparky_chat_history')
      )
    ).toBe(false);
  });

  it('rolls back when a delete fails', async () => {
    mocks.client.query.mockImplementation(async (sql: string) => {
      if (sql.includes('sparky_chat_history')) throw new Error('boom');
      if (sql.includes('DELETE FROM coach_nudges')) {
        return { rowCount: 1, rows: [{ chat_message_id: 'm1' }] };
      }
      return { rowCount: 0, rows: [] };
    });
    await expect(
      aiCoachRepository.clearNudgesForDay('u1', '2026-11-25')
    ).rejects.toThrow('boom');
    expect(mocks.client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(mocks.client.release).toHaveBeenCalledOnce();
  });
});

describe('getLastDayWithSignal', () => {
  it('finds the last day a message was sent because of the signal', async () => {
    mocks.client.query.mockResolvedValue({ rows: [{ day: '2026-11-24' }] });
    expect(
      await aiCoachRepository.getLastDayWithSignal(
        'u1',
        'new_prs_since_last_checkin'
      )
    ).toBe('2026-11-24');
    expect(mocks.client.query.mock.calls[0][1]).toEqual([
      'u1',
      JSON.stringify([{ signal: 'new_prs_since_last_checkin' }]),
    ]);
  });
});

describe('listOpenQuestions', () => {
  it('asks for the day’s unanswered questions with their chat text', async () => {
    mocks.client.query.mockResolvedValue({
      rows: [
        {
          nudge_id: 'n1',
          question: 'energy',
          text: 'How is your energy today?',
          created_at: new Date('2026-11-25T07:05:00Z'),
        },
      ],
    });
    const rows = await aiCoachRepository.listOpenQuestions('u1', '2026-11-25');
    expect(rows[0]?.created_at).toBe('2026-11-25T07:05:00.000Z');
    const [sql, params] = mocks.client.query.mock.calls[0] ?? [];
    expect(String(sql)).toContain('n.answered_at IS NULL');
    expect(String(sql)).toContain('n.question IS NOT NULL');
    expect(params).toEqual(['u1', '2026-11-25']);
  });
});

describe('getLastSignsByRule', () => {
  it('maps each rule to the direction it last reported', async () => {
    mocks.client.query.mockResolvedValue({
      rows: [{ rule_key: 'steps_sleep', sign: 'positive' }],
    });
    const signs = await aiCoachRepository.getLastSignsByRule(
      'u1',
      'c1',
      '2026-09-27'
    );
    expect(signs).toEqual(new Map([['steps_sleep', 'positive']]));
    expect(mocks.client.query.mock.calls[0]?.[1]).toEqual([
      'u1',
      'c1',
      '2026-09-27',
    ]);
    expect(mocks.client.release).toHaveBeenCalledOnce();
  });
});

describe('changeCoachRules', () => {
  const coach = { id: 'c1', rules: { version: 1, rules: [] } };
  const sqls = () => mocks.client.query.mock.calls.map((c) => String(c[0]));

  it('locks the coach, then writes only its rules, in one transaction', async () => {
    mocks.client.query.mockResolvedValue({ rows: [coach] });
    const change = vi.fn(() => ({ version: 1 as const, rules: [] }));
    expect(await aiCoachRepository.changeCoachRules('u1', 'c1', change)).toBe(
      true
    );
    expect(change).toHaveBeenCalledWith(coach);
    const [begin, read, write, commit] = sqls();
    expect(begin).toBe('BEGIN');
    expect(read).toContain('FOR UPDATE');
    expect(write).toMatch(
      /SET rules = \$3::jsonb, updated_at = now\(\)\s+WHERE/
    );
    expect(commit).toBe('COMMIT');
    expect(mocks.client.release).toHaveBeenCalledOnce();
  });

  it('writes nothing when the change is refused or the coach is gone', async () => {
    mocks.client.query.mockResolvedValue({ rows: [coach] });
    expect(
      await aiCoachRepository.changeCoachRules('u1', 'c1', () => null)
    ).toBe(false);
    mocks.client.query.mockResolvedValue({ rows: [] });
    const change = vi.fn();
    expect(await aiCoachRepository.changeCoachRules('u1', 'c9', change)).toBe(
      false
    );
    expect(change).not.toHaveBeenCalled();
    expect(sqls().some((sql) => sql.startsWith('UPDATE'))).toBe(false);
  });

  it('rolls back when the write fails', async () => {
    mocks.client.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('UPDATE')) throw new Error('boom');
      return { rows: [coach] };
    });
    await expect(
      aiCoachRepository.changeCoachRules('u1', 'c1', () => ({
        version: 1,
        rules: [],
      }))
    ).rejects.toThrow('boom');
    expect(sqls().at(-1)).toBe('ROLLBACK');
    expect(mocks.client.release).toHaveBeenCalledOnce();
  });

  it('drops the connection when the rollback fails too', async () => {
    mocks.client.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('UPDATE') || sql === 'ROLLBACK') {
        throw new Error(sql === 'ROLLBACK' ? 'gone' : 'boom');
      }
      return { rows: [coach] };
    });
    await expect(
      aiCoachRepository.changeCoachRules('u1', 'c1', () => ({
        version: 1,
        rules: [],
      }))
    ).rejects.toThrow('boom');
    expect(mocks.client.release).toHaveBeenCalledWith(true);
  });
});
