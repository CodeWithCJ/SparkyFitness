import { vi, beforeEach, describe, expect, it } from 'vitest';
import goalPresetRepository from '../models/goalPresetRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));

const PRESET_ID = 'preset-1';
const USER_ID = 'user-1';
const ADDED_SUGARS_VALUE_INDEX = 40;
const ADDED_SUGARS_PRESENT_INDEX = 41;

const mockClient = { query: vi.fn(), release: vi.fn() };

async function updateAndCapture(presetData: Record<string, unknown>) {
  await goalPresetRepository.updateGoalPreset(PRESET_ID, {
    user_id: USER_ID,
    preset_name: 'Cut',
    ...presetData,
  });
  const [sql, params] = mockClient.query.mock.calls[0] as [string, unknown[]];
  return { sql, params };
}

describe('goalPresetRepository.updateGoalPreset added_sugars', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getClient).mockResolvedValue(
      mockClient as unknown as Awaited<ReturnType<typeof getClient>>
    );
    mockClient.query.mockResolvedValue({ rows: [{ id: PRESET_ID }] });
  });

  it('keeps the stored goal when a client omits added_sugars', async () => {
    const { sql, params } = await updateAndCapture({ calories: 2000 });

    expect(sql).toContain(
      'added_sugars = CASE WHEN $42::boolean THEN $41 ELSE added_sugars END'
    );
    expect(params[ADDED_SUGARS_PRESENT_INDEX]).toBe(false);
  });

  it('clears the goal on an explicit null and writes a sent value', async () => {
    const cleared = await updateAndCapture({ added_sugars: null });
    expect(cleared.params[ADDED_SUGARS_VALUE_INDEX]).toBeNull();
    expect(cleared.params[ADDED_SUGARS_PRESENT_INDEX]).toBe(true);

    mockClient.query.mockClear();
    const set = await updateAndCapture({ added_sugars: 25 });
    expect(set.params[ADDED_SUGARS_VALUE_INDEX]).toBe(25);
    expect(set.params[ADDED_SUGARS_PRESENT_INDEX]).toBe(true);
  });
});
