import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import onboardingRepository, {
  type OnboardingSubmission,
} from '../models/onboardingRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
}));

interface MockDbClient {
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

const payload: OnboardingSubmission = {
  sex: 'female',
  primaryGoal: 'maintain_weight',
  currentWeight: 62,
  height: 168,
  birthDate: '1990-04-12',
  bodyFatRange: null,
  targetWeight: 60,
  mealsPerDay: 3,
  activityLevel: 'light',
  addBurnedCalories: true,
};

const isCycleInsert = (sql: string) => sql.includes('cycle_settings');

describe('onboardingRepository.saveOnboardingData (#3487 step 7)', () => {
  let mockClient: MockDbClient;
  // rowCount the cycle insert reports: 1 when it creates the row, 0 when a
  // row already exists (ON CONFLICT DO NOTHING).
  let cycleRowCount: number;

  beforeEach(() => {
    cycleRowCount = 1;
    mockClient = {
      query: vi.fn((sql: string) =>
        Promise.resolve(
          isCycleInsert(sql)
            ? { rows: [], rowCount: cycleRowCount }
            : { rows: [], rowCount: 1 }
        )
      ),
      release: vi.fn(),
    };
    // @ts-expect-error mock typing
    getClient.mockResolvedValue(mockClient);
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  const sqls = () =>
    mockClient.query.mock.calls.map((call) => String(call[0]).trim());
  const cycleCalls = () =>
    mockClient.query.mock.calls.filter((call) =>
      isCycleInsert(String(call[0]))
    );

  it('turns cycle on inside the onboarding transaction, before COMMIT', async () => {
    const result = await onboardingRepository.saveOnboardingData(
      'user-1',
      payload,
      { turnOnCycle: true }
    );

    expect(result).toEqual({ cycleTurnedOn: true });
    expect(cycleCalls()).toHaveLength(1);
    const order = sqls();
    const cycleIndex = order.findIndex(isCycleInsert);
    expect(cycleIndex).toBeGreaterThan(order.indexOf('BEGIN'));
    expect(cycleIndex).toBeLessThan(order.indexOf('COMMIT'));
  });

  it('only creates a row that is on and not set up, and never changes an existing one', async () => {
    await onboardingRepository.saveOnboardingData('user-1', payload, {
      turnOnCycle: true,
    });

    const [sql, params] = cycleCalls()[0];
    expect(sql).toMatch(/ON CONFLICT \(user_id\) DO NOTHING/);
    expect(sql).toMatch(/enabled\)\s*VALUES \(\$1, TRUE\)/);
    expect(sql).not.toMatch(/onboarded_at|DO UPDATE/);
    expect(params).toEqual(['user-1']);
  });

  it('reports no change when the account already had cycle settings', async () => {
    cycleRowCount = 0;

    const result = await onboardingRepository.saveOnboardingData(
      'user-1',
      payload,
      { turnOnCycle: true }
    );

    expect(result).toEqual({ cycleTurnedOn: false });
    expect(sqls()).toContain('COMMIT');
  });

  it('writes nothing to cycle_settings when cycle is not to be turned on', async () => {
    const result = await onboardingRepository.saveOnboardingData(
      'user-1',
      { ...payload, sex: 'male' },
      { turnOnCycle: false }
    );

    expect(result).toEqual({ cycleTurnedOn: false });
    expect(cycleCalls()).toHaveLength(0);
    expect(sqls()).toContain('COMMIT');
  });

  it('rolls the whole onboarding back when turning cycle on fails', async () => {
    mockClient.query.mockImplementation((sql: string) =>
      isCycleInsert(sql)
        ? Promise.reject(new Error('insert failed'))
        : Promise.resolve({ rows: [], rowCount: 1 })
    );

    await expect(
      onboardingRepository.saveOnboardingData('user-1', payload, {
        turnOnCycle: true,
      })
    ).rejects.toThrow('insert failed');
    expect(sqls()).toContain('ROLLBACK');
    expect(sqls()).not.toContain('COMMIT');
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('never touches cycle settings when onboarding is skipped or reset', async () => {
    await onboardingRepository.setOnboardingSkipped('user-1');
    await onboardingRepository.resetOnboardingStatus('user-1');

    expect(cycleCalls()).toHaveLength(0);
  });
});
