import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildStockUpdate,
  getLowStockDay,
  getStockStatus,
  stockDraftFrom,
  stockUnitsForDose,
  type StockMedication,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import medicationRepository from '../models/medicationRepository.js';
import { UpdateMedicationStockBodySchema } from '../schemas/medicationSchemas.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const med = (over: Partial<StockMedication> = {}): StockMedication => ({
  is_active: true,
  is_glp1: false,
  type_id: 'tablet',
  dose_amount: 2,
  dose_unit: 'tablet',
  stock_quantity: 30,
  stock_remaining: 10,
  schedules: [{ schedule_type_id: 'daily', start_date: '2026-01-01' }],
  ...over,
});

const TODAY = '2026-12-01';

describe('stock units per dose', () => {
  it('uses the dose amount for counted units', () => {
    expect(stockUnitsForDose(med(), 2)).toBe(2);
    expect(stockUnitsForDose(med({ dose_unit: 'Tablets' }), 3)).toBe(3);
  });

  it('uses units per dose, else 1, for a mass or volume', () => {
    expect(stockUnitsForDose(med({ dose_unit: 'mg' }), 500)).toBe(1);
    expect(
      stockUnitsForDose(med({ dose_unit: 'mg', stock_units_per_dose: 2 }), 500)
    ).toBe(2);
  });
});

describe('stock status', () => {
  it('counts the days the schedule is covered', () => {
    expect(getStockStatus(med(), TODAY, 'UTC')).toEqual({
      remaining: 10,
      daysLeft: 5,
      level: 'ok',
    });
  });

  it('is low by count or by days, and out at zero', () => {
    expect(
      getStockStatus(med({ low_stock_threshold: 10 }), TODAY, 'UTC')?.level
    ).toBe('low');
    expect(
      getStockStatus(med({ low_stock_days: 5 }), TODAY, 'UTC')?.level
    ).toBe('low');
    expect(
      getStockStatus(med({ stock_remaining: -1 }), TODAY, 'UTC')
    ).toMatchObject({ remaining: 0, level: 'out' });
  });

  it('has no days left for an as-needed medicine', () => {
    expect(
      getStockStatus(
        med({ schedules: [{ schedule_type_id: 'prn' }] }),
        TODAY,
        'UTC'
      )?.daysLeft
    ).toBeNull();
  });

  it('is not tracked without a count or for a GLP-1 injection', () => {
    expect(
      getStockStatus(med({ stock_quantity: null }), TODAY, 'UTC')
    ).toBeNull();
    expect(
      getStockStatus(med({ is_glp1: true, type_id: 'injection' }), TODAY, 'UTC')
    ).toBeNull();
  });

  it('forecasts the day it becomes low', () => {
    expect(getLowStockDay(med({ low_stock_threshold: 4 }), TODAY, 'UTC')).toBe(
      '2026-12-04'
    );
    expect(getLowStockDay(med({ low_stock_days: 2 }), TODAY, 'UTC')).toBe(
      '2026-12-04'
    );
  });
});

describe('stock form', () => {
  const draft = {
    quantity: '10',
    unitsPerDose: '',
    lowThreshold: '4',
    lowDays: '',
    opened: {
      quantity: '10',
      unitsPerDose: '',
      lowThreshold: '',
      lowDays: '',
    },
  };

  it('does not restart the count when only a warning level changes', () => {
    expect(buildStockUpdate(med(), draft)).not.toHaveProperty('quantity');
    expect(
      buildStockUpdate(med(), { ...draft, quantity: '12,5' })
    ).toMatchObject({ quantity: 12.5, low_stock_threshold: 4 });
  });

  it('rejects unusable values', () => {
    expect(buildStockUpdate(med(), { ...draft, quantity: '' })).toBeNull();
    expect(buildStockUpdate(med(), { ...draft, lowDays: '1.5' })).toBeNull();
    expect(
      UpdateMedicationStockBodySchema.safeParse({ add: 1, quantity: 2 }).success
    ).toBe(false);
  });
});

describe('medicationRepository stock', () => {
  const query = vi.fn();
  const stored = {
    id: 'med-1',
    is_supplement: false,
    dose_unit: 'tablet',
    stock_quantity: 30,
    stock_units_per_dose: null,
  };

  beforeEach(() => {
    query.mockReset();
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as never);
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('JOIN medication_entries')) {
        return {
          rows: [
            {
              medication_id: 'med-1',
              stock_quantity: 30,
              stock_counted_at: null,
              stock_units_per_dose: null,
              low_stock_threshold: null,
              low_stock_days: null,
              dose_amount_snapshot: 2,
              dose_unit_snapshot: 'tablet',
              doses: 3,
            },
          ],
        };
      }
      if (sql.includes('FROM medications')) return { rows: [stored] };
      return { rows: [] };
    });
  });

  const update = () =>
    query.mock.calls.find((c) => String(c[0]).startsWith('UPDATE medications'));

  it('subtracts the doses taken since the count', async () => {
    const [result] = await medicationRepository.listMedications('user-1');
    expect(result?.stock_remaining).toBe(24);
  });

  it('adds a refill to the count and keeps its time', async () => {
    await medicationRepository.updateStock('user-1', 'med-1', { add: 30 });
    expect(update()?.[0]).not.toContain('stock_counted_at');
    expect(update()?.[1]).toEqual(['med-1', 'user-1', 60]);
  });

  it('keeps the count when only a warning level changes', async () => {
    await medicationRepository.updateStock('user-1', 'med-1', {
      low_stock_threshold: 5,
    });
    expect(update()?.[0]).not.toContain('stock_counted_at');
  });
});

describe('stock edge cases', () => {
  const med = {
    is_active: true,
    is_glp1: false,
    type_id: 'tablet',
    dose_amount: 1,
    dose_unit: 'tablet',
    stock_quantity: 400,
    stock_remaining: 400,
    low_stock_days: 365,
    schedules: [{ schedule_type_id: 'daily', start_date: '2026-01-01' }],
  };

  it('counts plural units by the dose amount', () => {
    for (const dose_unit of ['patches', 'suppositories', 'gummies', 'puffs']) {
      expect(stockUnitsForDose({ dose_unit }, 2)).toBe(2);
    }
  });

  it('does not call stock that outlasts the forecast low', () => {
    expect(getStockStatus(med, '2026-06-01', 'UTC')).toMatchObject({
      daysLeft: 365,
      level: 'ok',
    });
    expect(getLowStockDay(med, '2026-06-01', 'UTC')).toBe('2026-07-06');
  });

  it('finds a low day at the far end of the forecast', () => {
    const far = { ...med, stock_quantity: 730, stock_remaining: 730 };
    expect(getLowStockDay(far, '2026-06-01', 'UTC')).toBe('2027-06-01');
  });

  it('does not send a quantity that only changed by a refresh', () => {
    const draft = stockDraftFrom(med);
    const body = buildStockUpdate({ ...med, stock_remaining: 399 }, draft);
    expect(body).not.toHaveProperty('quantity');
  });
});
