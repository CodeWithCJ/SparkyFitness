import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import measurementService from '../services/measurementService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  dbContextStorage: {
    getStore: vi.fn(() => undefined),
  },
}));

vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(),
  loadUserTimezoneWithClient: vi.fn(),
}));

describe('processHealthData body water mass timestamped weight pairing (#4701)', () => {
  const userId = 'user-123';
  const actingUserId = 'user-123';

  let mockClient: {
    query: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  };
  let insertedCheckInSql: string | null;

  beforeEach(() => {
    insertedCheckInSql = null;
    mockClient = {
      query: vi.fn().mockImplementation(async (text: string) => {
        if (text.includes('INSERT INTO check_in_measurements AS cm')) {
          insertedCheckInSql = text;
          return {
            rows: [{ id: 'ci-1', entry_date: '2026-08-03' }],
          };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient as never);
    vi.mocked(loadUserTimezone).mockResolvedValue('UTC');
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  function parseInsertedColumnsAndValues(): Record<string, number> {
    expect(insertedCheckInSql).not.toBeNull();
    const sql = insertedCheckInSql!;
    const colsMatch = sql.match(
      /INSERT INTO check_in_measurements AS cm \(([^)]+)\)\s+VALUES \(([^)]+)\)/
    );
    expect(colsMatch).not.toBeNull();
    const cols = colsMatch![1].split(',').map((c) => c.trim());
    const rawVals = colsMatch![2]
      .split(',')
      .map((v) => v.trim().replace(/^'|'$/g, ''));
    const out: Record<string, number> = {};
    cols.forEach((col, idx) => {
      const num = Number(rawVals[idx]);
      if (Number.isFinite(num)) {
        out[col] = num;
      }
    });
    return out;
  }

  const morningWeight = {
    type: 'weight',
    value: 80,
    date: '2026-08-03',
    timestamp: '2026-08-03T07:10:00Z',
    source: 'Health Connect',
  };

  const morningWater = {
    type: 'BodyWaterMass',
    value: 40,
    date: '2026-08-03',
    timestamp: '2026-08-03T07:10:00Z',
    source: 'Health Connect',
  };

  const eveningWeight = {
    type: 'weight',
    value: 82,
    date: '2026-08-03',
    timestamp: '2026-08-03T18:20:00Z',
    source: 'Health Connect',
  };

  it('computes 50% body water for [morning, water, evening] while keeping evening daily weight', async () => {
    const result = await measurementService.processHealthData(
      [morningWeight, morningWater, eveningWeight],
      userId,
      actingUserId
    );

    expect(result.errors).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 82,
      body_water_mass_kg: 40,
      body_water_percentage: 50,
    });
  });

  it('computes 50% body water for [evening, morning, water] while keeping last daily weight', async () => {
    const result = await measurementService.processHealthData(
      [eveningWeight, morningWeight, morningWater],
      userId,
      actingUserId
    );

    expect(result.errors).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 80,
      body_water_mass_kg: 40,
      body_water_percentage: 50,
    });
  });

  it('matches when water precedes its matching weight and timestamps use equivalent ISO formats', async () => {
    const result = await measurementService.processHealthData(
      [
        {
          ...morningWater,
          timestamp: '2026-08-03T09:10:00+02:00',
        },
        {
          ...morningWeight,
          timestamp: '2026-08-03T07:10:00.000Z',
        },
        eveningWeight,
      ],
      userId,
      actingUserId
    );

    expect(result.errors).toEqual([]);
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 82,
      body_water_mass_kg: 40,
      body_water_percentage: 50,
    });
  });

  it('falls back to retained daily weight when no weight shares the water timestamp', async () => {
    const result = await measurementService.processHealthData(
      [
        morningWeight,
        {
          ...morningWater,
          timestamp: '2026-08-03T07:15:00Z',
        },
        eveningWeight,
      ],
      userId,
      actingUserId
    );

    expect(result.errors).toEqual([]);
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 82,
      body_water_mass_kg: 40,
      body_water_percentage: 48.78,
    });
  });

  it('falls back to retained daily weight when same-timestamp weight has a different source', async () => {
    const result = await measurementService.processHealthData(
      [
        {
          ...morningWeight,
          source: 'Fitbit',
        },
        morningWater,
        eveningWeight,
      ],
      userId,
      actingUserId
    );

    expect(result.errors).toEqual([]);
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 82,
      body_water_mass_kg: 40,
      body_water_percentage: 48.78,
    });
  });

  it('matches same-source weight even when another source also has a weight at that timestamp', async () => {
    const result = await measurementService.processHealthData(
      [
        {
          ...morningWeight,
          value: 75,
          source: 'Fitbit',
        },
        morningWeight,
        morningWater,
        eveningWeight,
      ],
      userId,
      actingUserId
    );

    expect(result.errors).toEqual([]);
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 82,
      body_water_mass_kg: 40,
      body_water_percentage: 50,
    });
  });

  it('falls back to retained daily weight when multiple same-source weights share the timestamp', async () => {
    const result = await measurementService.processHealthData(
      [
        morningWeight,
        {
          ...morningWeight,
          value: 84,
        },
        morningWater,
        eveningWeight,
      ],
      userId,
      actingUserId
    );

    expect(result.errors).toEqual([]);
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 82,
      body_water_mass_kg: 40,
      body_water_percentage: 48.78,
    });
  });

  it('does not treat date-only entries without explicit timestamp as timestamp matches', async () => {
    const result = await measurementService.processHealthData(
      [
        {
          type: 'weight',
          value: 80,
          date: '2026-08-03',
          source: 'Health Connect',
        },
        {
          type: 'BodyWaterMass',
          value: 40,
          date: '2026-08-03',
          source: 'Health Connect',
        },
        eveningWeight,
      ],
      userId,
      actingUserId
    );

    expect(result.errors).toEqual([]);
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 82,
      body_water_mass_kg: 40,
      body_water_percentage: 48.78,
    });
  });

  it('rejects body water mass exceeding its matched timestamped weight even when a later weight is larger', async () => {
    const result = await measurementService.processHealthData(
      [
        morningWeight,
        {
          ...morningWater,
          value: 81,
        },
        {
          ...eveningWeight,
          value: 85,
        },
      ],
      userId,
      actingUserId
    );

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].error).toContain(
      'Body water mass cannot exceed the weight'
    );
    expect(parseInsertedColumnsAndValues()).toEqual({
      weight: 85,
    });
  });
});
