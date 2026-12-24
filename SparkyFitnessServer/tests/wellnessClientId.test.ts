import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import medicationEntryRepository from '../models/medicationEntryRepository.js';
import injectionRepository from '../models/injectionRepository.js';
import moodRepository from '../models/moodRepository.js';
import symptomRepository from '../models/symptomRepository.js';
import journalRepository from '../models/journalRepository.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = '22222222-2222-4222-8222-222222222222';
const MEDICATION_ID = '33333333-3333-4333-8333-333333333333';

const duplicate = (constraint: string) =>
  Object.assign(new Error('duplicate key'), { code: '23505', constraint });

/**
 * The four logs the phone can replay. Each must answer a lost race with the
 * row that won, and store the key on the row it inserts.
 */
const cases = [
  {
    name: 'medication dose',
    table: 'medication_entries',
    index: 'idx_medication_entries_user_client_id',
    create: (clientId?: string) =>
      medicationEntryRepository.createEntry(USER_ID, {
        medication_id: MEDICATION_ID,
        client_id: clientId,
      }),
  },
  {
    name: 'injection',
    table: 'injection_entries',
    index: 'idx_injection_entries_user_client_id',
    create: (clientId?: string) =>
      injectionRepository.createInjection(USER_ID, {
        medication_id: MEDICATION_ID,
        dose_mg: 1,
        client_id: clientId,
      }),
  },
  {
    name: 'mood check-in',
    table: 'mood_entries',
    index: 'idx_mood_entries_user_client_id',
    create: (clientId?: string) =>
      moodRepository.createCheckin(USER_ID, {
        moodValue: 50,
        entryDate: '2026-12-22',
        clientId,
      }),
  },
  {
    name: 'symptom',
    table: 'symptom_entries',
    index: 'idx_symptom_entries_user_client_id',
    create: (clientId?: string) =>
      symptomRepository.createSymptomEntry(USER_ID, {
        symptom_name_snapshot: 'Headache',
        client_id: clientId,
      }),
  },
  {
    name: 'journal note',
    table: 'journal_entries',
    index: 'idx_journal_entries_user_client_id',
    create: (clientId?: string) =>
      journalRepository.createJournalEntry(USER_ID, USER_ID, {
        entry_date: '2026-12-22',
        entry_time: '09:00',
        category: 'reflection',
        title: 'Trail',
        entry_text: '',
        tags: [],
        is_draft: false,
        photos: [],
        client_id: clientId,
      }),
  },
];

describe.each(cases)(
  '$name client_id (offline replay)',
  ({ table, index, create }) => {
    const query = vi.fn();
    const release = vi.fn();
    const winner = { id: 'winner', client_id: CLIENT_ID };
    const isInsert = (sql: string) => sql.includes(`INSERT INTO ${table}`);
    const isLookup = (sql: string) =>
      sql.includes(`FROM ${table}`) && sql.includes('client_id = $2');

    const answer = (sql: string, onInsert: () => { rows: unknown[] }) => {
      if (isInsert(sql)) return onInsert();
      if (isLookup(sql)) return { rows: [winner] };
      if (sql.includes('FROM medications m')) {
        return { rows: [{ name: 'Med', is_supplement: false }] };
      }
      return { rows: [] };
    };

    beforeEach(() => {
      query.mockReset();
      release.mockReset();
      vi.mocked(getClient).mockReset();
      vi.mocked(getClient).mockResolvedValue({ query, release } as never);
    });

    it('stores the client id on the row', async () => {
      query.mockImplementation(async (sql: string) =>
        answer(sql, () => ({ rows: [{ id: 'new' }] }))
      );

      await create(CLIENT_ID);

      const insert = query.mock.calls.find(([sql]) => isInsert(sql));
      expect(insert?.[0]).toContain('client_id');
      expect(insert?.[1]).toContain(CLIENT_ID);
    });

    it('answers a request that lost the race with the winner', async () => {
      query.mockImplementation(async (sql: string) =>
        answer(sql, () => {
          throw duplicate(index);
        })
      );

      await expect(create(CLIENT_ID)).resolves.toMatchObject({
        id: 'winner',
      });
    });

    it('still throws a unique violation on some other index', async () => {
      query.mockImplementation(async (sql: string) =>
        answer(sql, () => {
          throw duplicate('some_other_index');
        })
      );

      await expect(create(CLIENT_ID)).rejects.toThrow('duplicate key');
    });
  }
);
