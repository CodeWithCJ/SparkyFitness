import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import medicationPenRepository from '../models/medicationPenRepository.js';
import medicationRepository from '../models/medicationRepository.js';
import titrationRepository from '../models/titrationRepository.js';
import {
  CreateMedicationBodySchema,
  UpdateMedicationStockBodySchema,
} from '../schemas/medicationSchemas.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const ID = '11111111-1111-4111-8111-111111111111';
const REFILL = '22222222-2222-4222-8222-222222222222';

type Answer = { rows: unknown[] };

/** A connection that answers each statement in turn. */
function connection(...answers: Answer[]) {
  const query = vi.fn(async (_sql: string, _values?: unknown[]) => {
    return { rows: [], rowCount: 0 };
  });
  for (const answer of answers) {
    query.mockResolvedValueOnce(answer as never);
  }
  vi.mocked(getClient).mockResolvedValue({ query, release: vi.fn() } as never);
  return query;
}

const statements = (query: ReturnType<typeof connection>) =>
  query.mock.calls.map(([sql]) => sql);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('a create the app repeats', () => {
  const creates = [
    [
      'schedule',
      () =>
        medicationRepository.addSchedule('u1', 'm1', {
          id: ID,
          schedule_type_id: 'daily',
        }),
    ],
    ['pen', () => medicationPenRepository.createPen('u1', 'm1', { id: ID })],
    [
      'titration step',
      () => titrationRepository.createStep('u1', 'm1', { id: ID, dose_mg: 1 }),
    ],
  ] as const;

  it.each(creates)('answers with the stored %s', async (_name, create) => {
    const stored = { id: ID };
    connection({ rows: [] }, { rows: [stored] });

    await expect(create()).resolves.toEqual(stored);
  });

  it.each(creates)('refuses a %s id in use by another', async (_n, create) => {
    connection({ rows: [] }, { rows: [] });

    await expect(create()).rejects.toMatchObject({ statusCode: 409 });
  });

  it('answers with the stored medication and writes no schedules', async () => {
    const query = connection(
      { rows: [] }, // BEGIN
      { rows: [] }, // the insert that met the id
      { rows: [] }, // ROLLBACK
      { rows: [{ id: ID }] },
      { rows: [{ id: 's1' }] }
    );

    const body = CreateMedicationBodySchema.parse({
      id: ID,
      name: 'Med',
      schedules: [{ schedule_type_id: 'daily' }],
    });
    await expect(
      medicationRepository.createMedication('u1', body)
    ).resolves.toMatchObject({ id: ID, schedules: [{ id: 's1' }] });
    expect(
      statements(query).filter((sql) => sql.includes('INSERT INTO'))
    ).toHaveLength(1);
  });

  it('keeps an id out of an update', () => {
    expect(
      CreateMedicationBodySchema.safeParse({ id: 'nope', name: 'Med' }).success
    ).toBe(false);
  });
});

describe('stock sent after the fact', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    rows: [{ id: 'm1', stock_quantity: null, refill_ids: [], ...over }],
  });

  it('adds a refill once however often it is sent', async () => {
    const query = connection({ rows: [] }, row({ refill_ids: [REFILL] }));

    await expect(
      medicationRepository.updateStock('u1', 'm1', {
        add: 30,
        refill_id: REFILL,
      })
    ).resolves.toBe(true);
    expect(statements(query).some((sql) => sql.startsWith('UPDATE'))).toBe(
      false
    );
  });

  it('recognises a refill retried after a later one', async () => {
    const later = '33333333-3333-4333-8333-333333333333';
    const query = connection(
      { rows: [] },
      row({ refill_ids: [later, REFILL] })
    );

    await medicationRepository.updateStock('u1', 'm1', {
      add: 30,
      refill_id: REFILL,
    });

    expect(statements(query).some((sql) => sql.startsWith('UPDATE'))).toBe(
      false
    );
  });

  it('dates a count made with no connection when it was made', async () => {
    const countedAt = '2026-12-01T08:00:00.000Z';
    const query = connection({ rows: [] }, row());

    await medicationRepository.updateStock('u1', 'm1', {
      quantity: 12,
      counted_at: countedAt,
    });

    const update = query.mock.calls.find(([sql]) => sql.startsWith('UPDATE'));
    expect(update?.[0]).toContain('LEAST($4::timestamptz, NOW())');
    expect(update?.[1]).toEqual(['m1', 'u1', 12, countedAt]);
  });

  it('accepts the two new keys and nothing else', () => {
    expect(
      UpdateMedicationStockBodySchema.safeParse({
        add: 1,
        refill_id: REFILL,
        counted_at: '2026-12-01T08:00:00Z',
      }).success
    ).toBe(true);
    expect(
      UpdateMedicationStockBodySchema.safeParse({ add: 1, other: 1 }).success
    ).toBe(false);
  });
});
