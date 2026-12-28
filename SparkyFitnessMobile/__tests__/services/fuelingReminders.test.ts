import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  __resetFuelingReminderStateForTests,
  cancelFuelingSession,
  getFuelingSession,
  getFuelingStatus,
  startFuelingSession,
  subscribeFuelingSession,
} from '../../src/services/fuelingReminders';
import {
  cancelScheduledNotification,
  scheduleDrinkReminderNotifications,
  scheduleFuelingReminderNotifications,
} from '../../src/services/notifications';

jest.mock('../../src/services/notifications', () => ({
  scheduleDrinkReminderNotifications: jest.fn(),
  scheduleFuelingReminderNotifications: jest.fn(),
  cancelScheduledNotification: jest.fn(),
  dismissDeliveredFuelingNotifications: jest.fn().mockResolvedValue(undefined),
}));

const mockSchedule =
  scheduleFuelingReminderNotifications as jest.MockedFunction<
    typeof scheduleFuelingReminderNotifications
  >;
const mockDrink = scheduleDrinkReminderNotifications as jest.MockedFunction<
  typeof scheduleDrinkReminderNotifications
>;
const mockCancel = cancelScheduledNotification as jest.MockedFunction<
  typeof cancelScheduledNotification
>;

const STORAGE_KEY = '@SparkyFitness/fuelingSession';
const at = (hours: number, minutes = 0) =>
  new Date(2026, 9, 27, hours, minutes, 0, 0);
const NOW = at(6);

const plan = (overrides: Record<string, unknown> = {}) => ({
  startAt: at(7),
  offsetsMin: [30, 60, 90],
  portionGrams: 25,
  productName: 'Energy gel',
  ...overrides,
});

beforeEach(async () => {
  __resetFuelingReminderStateForTests();
  await AsyncStorage.clear();
  mockSchedule.mockReset().mockResolvedValue(['n1', 'n2', 'n3']);
  mockDrink.mockReset().mockResolvedValue(['d1', 'd2']);
  mockCancel.mockReset().mockResolvedValue(undefined);
});

describe('startFuelingSession', () => {
  it('schedules every reminder and remembers the session', async () => {
    const result = await startFuelingSession(plan(), NOW);

    expect(result).toEqual({
      status: 'scheduled',
      reminderCount: 3,
      drinkCount: 0,
    });
    expect(mockSchedule).toHaveBeenCalledWith(
      [at(7, 30), at(8), at(8, 30)],
      25,
      'Energy gel',
      null,
      expect.anything()
    );
    const session = await getFuelingSession(NOW);
    expect(session).toEqual({
      startAtMs: at(7).getTime(),
      portionGrams: 25,
      productName: 'Energy gel',
      food: null,
      drink: null,
      reminderCount: 3,
      notificationIds: ['n1', 'n2', 'n3'],
      endAtMs: at(8, 30).getTime(),
    });
  });

  it('retires the previous session once the new one is saved', async () => {
    await startFuelingSession(plan(), NOW);
    mockSchedule.mockResolvedValueOnce(['m1']);
    await startFuelingSession(plan({ offsetsMin: [30] }), NOW);

    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n1', 'n2', 'n3']);
    expect((await getFuelingSession(NOW))?.notificationIds).toEqual(['m1']);
  });

  it('keeps the previous session when the replacement cannot be scheduled', async () => {
    await startFuelingSession(plan(), NOW);
    mockCancel.mockClear();
    mockSchedule.mockResolvedValueOnce([]);

    const result = await startFuelingSession(plan(), NOW);

    expect(result).toEqual({ status: 'not_permitted' });
    expect(mockCancel).not.toHaveBeenCalled();
    expect((await getFuelingSession(NOW))?.notificationIds).toEqual([
      'n1',
      'n2',
      'n3',
    ]);
  });

  it('reports no session once its last reminder has passed', async () => {
    await startFuelingSession(plan(), NOW);
    expect(await getFuelingSession(at(8, 31))).toBeNull();
  });

  it('keeps the running session when nothing is left to schedule', async () => {
    await startFuelingSession(plan(), NOW);
    mockSchedule.mockClear();
    mockCancel.mockClear();

    const result = await startFuelingSession(
      plan({ startAt: at(1), offsetsMin: [30] }),
      NOW
    );

    expect(result).toEqual({ status: 'nothing_to_schedule' });
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(mockCancel).not.toHaveBeenCalled();
    expect((await getFuelingSession(NOW))?.reminderCount).toBe(3);
  });

  it('reports a missing permission and stores nothing', async () => {
    mockSchedule.mockResolvedValueOnce([]);

    const result = await startFuelingSession(plan(), NOW);

    expect(result).toEqual({ status: 'not_permitted' });
    expect(await AsyncStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('cancels what it scheduled when it cannot save the session', async () => {
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(
      new Error('disk full')
    );

    await expect(startFuelingSession(plan(), NOW)).rejects.toThrow('disk full');
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n1', 'n2', 'n3']);
  });

  it('does not schedule two chains for a double tap', async () => {
    await Promise.all([
      startFuelingSession(plan(), NOW),
      startFuelingSession(plan(), NOW),
    ]);

    expect(mockSchedule).toHaveBeenCalledTimes(2);
    // the second pass cancelled the first one's ids before scheduling
    expect(mockCancel).toHaveBeenCalledTimes(3);
  });
});

describe('a session with a saved food', () => {
  const food = {
    foodId: 'food-1',
    variantId: 'variant-1',
    servingSize: 1,
    servingUnit: 'serving',
  };

  it('passes the food to the reminders and remembers it', async () => {
    await startFuelingSession(plan({ food }), NOW);

    expect(mockSchedule).toHaveBeenCalledWith(
      [at(7, 30), at(8), at(8, 30)],
      25,
      'Energy gel',
      food,
      expect.anything()
    );
    expect((await getFuelingSession(NOW))?.food).toEqual(food);
  });

  it('reads an older session saved without a food', async () => {
    await AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        startAtMs: 1,
        portionGrams: 25,
        productName: 'Energy gel',
        reminderCount: 1,
        notificationIds: ['a'],
      })
    );
    expect((await getFuelingSession(NOW))?.food).toBeNull();
  });
});

describe('a session with drink reminders', () => {
  const drink = { offsetsMin: [20, 40], mlPerDrink: 150 };

  it('schedules both chains and stops both together', async () => {
    const result = await startFuelingSession(plan({ drink }), NOW);

    expect(result).toEqual({
      status: 'scheduled',
      reminderCount: 3,
      drinkCount: 2,
    });
    expect(mockDrink).toHaveBeenCalledWith(
      [at(7, 20), at(7, 40)],
      150,
      expect.anything()
    );
    const session = await getFuelingSession(NOW);
    expect(session?.drink).toEqual({ reminderCount: 2, mlPerDrink: 150 });
    expect(session?.notificationIds).toEqual(['n1', 'n2', 'n3', 'd1', 'd2']);

    await cancelFuelingSession();
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual([
      'n1',
      'n2',
      'n3',
      'd1',
      'd2',
    ]);
  });

  it('can run on drink reminders alone', async () => {
    const result = await startFuelingSession(
      plan({ offsetsMin: [], drink }),
      NOW
    );

    expect(result).toEqual({
      status: 'scheduled',
      reminderCount: 0,
      drinkCount: 2,
    });
    expect(mockSchedule).not.toHaveBeenCalled();
    expect((await getFuelingSession(NOW))?.notificationIds).toEqual([
      'd1',
      'd2',
    ]);
  });

  it('cancels the carbohydrate reminders if the drink ones cannot be set', async () => {
    mockDrink.mockResolvedValueOnce([]);

    const result = await startFuelingSession(plan({ drink }), NOW);

    expect(result).toEqual({ status: 'not_permitted' });
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n1', 'n2', 'n3']);
    expect(await getFuelingSession(NOW)).toBeNull();
  });

  it('has nothing to schedule when neither chain has a reminder left', async () => {
    const result = await startFuelingSession(
      plan({
        startAt: at(1),
        offsetsMin: [30],
        drink: { ...drink, offsetsMin: [20] },
      }),
      NOW
    );
    expect(result).toEqual({ status: 'nothing_to_schedule' });
  });

  it('reads a session saved before drink reminders existed', async () => {
    await AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        startAtMs: 1,
        portionGrams: 25,
        productName: 'Energy gel',
        reminderCount: 1,
        notificationIds: ['a'],
      })
    );
    expect((await getFuelingSession(NOW))?.drink).toBeNull();
  });
});

describe('cancelFuelingSession', () => {
  it('cancels every notification and forgets the session', async () => {
    await startFuelingSession(plan(), NOW);
    await cancelFuelingSession();

    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n1', 'n2', 'n3']);
    expect(await getFuelingSession(NOW)).toBeNull();
  });

  it('does nothing when no session is running', async () => {
    await cancelFuelingSession();
    expect(mockCancel).not.toHaveBeenCalled();
  });
});

describe('getFuelingSession', () => {
  it('ignores a malformed stored value', async () => {
    await AsyncStorage.setItem(STORAGE_KEY, '{"startAtMs":"x"}');
    expect(await getFuelingSession(NOW)).toBeNull();
  });
});

describe('reminders that will not cancel', () => {
  const PENDING_KEY = '@SparkyFitness/fuelingPendingCancel';
  const failFor =
    (...stuck: string[]) =>
    (id: string) =>
      stuck.includes(id)
        ? Promise.reject(new Error('cancel refused'))
        : Promise.resolve();
  const readPending = async () =>
    JSON.parse((await AsyncStorage.getItem(PENDING_KEY)) ?? 'null');
  const failReadOf = (key: string) => {
    const getItem = AsyncStorage.getItem as jest.Mock;
    const real = getItem.getMockImplementation()!;
    getItem.mockImplementation((k: string, ...rest: unknown[]) =>
      k === key ? Promise.reject(new Error('read failed')) : real(k, ...rest)
    );
    return () => getItem.mockImplementation(real);
  };

  it('sets the new plan and reports the old reminders it could not stop', async () => {
    await startFuelingSession(plan(), NOW);
    mockCancel.mockImplementation(failFor('n2'));
    mockSchedule.mockResolvedValueOnce(['m1']);

    const result = await startFuelingSession(plan({ offsetsMin: [30] }), NOW);

    expect(result).toEqual({
      status: 'scheduled',
      reminderCount: 1,
      drinkCount: 0,
      previousNotStopped: true,
    });
    expect(await readPending()).toEqual(['n2']);
    expect((await getFuelingSession(NOW))?.notificationIds).toEqual(['m1']);
  });

  it('does not fail a committed start when clearing the stopped list fails', async () => {
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(['old']));
    (AsyncStorage.removeItem as jest.Mock).mockRejectedValueOnce(
      new Error('disk busy')
    );

    const result = await startFuelingSession(plan(), NOW);

    expect(result.status).toBe('scheduled');
    expect(mockCancel.mock.calls.map(([id]) => id)).toContain('old');
    // the list is kept, so stopping is simply tried again
    expect(await readPending()).toEqual(['old']);
  });

  it('keeps the running plan when the old reminders cannot be recorded', async () => {
    await startFuelingSession(plan(), NOW);
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(['old']));
    mockSchedule.mockResolvedValueOnce(['m1', 'm2']);
    const restore = failReadOf(PENDING_KEY);

    await expect(startFuelingSession(plan(), NOW)).rejects.toThrow();
    restore();

    // the new reminders are undone and the old plan keeps running
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['m1', 'm2']);
    expect((await getFuelingSession(NOW))?.notificationIds).toEqual([
      'n1',
      'n2',
      'n3',
    ]);
    expect(await readPending()).toEqual(['old']);
  });

  it('records the old reminders before the new session replaces them', async () => {
    await startFuelingSession(plan(), NOW);
    mockSchedule.mockResolvedValueOnce(['m1']);
    const setItem = AsyncStorage.setItem as jest.Mock;
    const order: string[] = [];
    const real = setItem.getMockImplementation()!;
    setItem.mockImplementation((key: string, value: string) => {
      order.push(key);
      return real(key, value);
    });

    await startFuelingSession(plan({ offsetsMin: [30] }), NOW);
    setItem.mockImplementation(real);

    expect(order.slice(0, 2)).toEqual([PENDING_KEY, STORAGE_KEY]);
  });

  it('gives the old reminders back when the new session cannot be saved', async () => {
    await startFuelingSession(plan(), NOW);
    mockSchedule.mockResolvedValueOnce(['m1']);
    const setItem = AsyncStorage.setItem as jest.Mock;
    const real = setItem.getMockImplementation()!;
    setItem.mockImplementation((key: string, value: string) =>
      key === STORAGE_KEY
        ? Promise.reject(new Error('disk full'))
        : real(key, value)
    );

    await expect(
      startFuelingSession(plan({ offsetsMin: [30] }), NOW)
    ).rejects.toThrow('disk full');
    setItem.mockImplementation(real);

    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['m1']);
    expect((await getFuelingSession(NOW))?.notificationIds).toEqual([
      'n1',
      'n2',
      'n3',
    ]);
    // the running plan's ids are not left to be cancelled by a later retry
    expect(await AsyncStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it('retries ids held in memory while the stored list cannot be read', async () => {
    const restore = failReadOf(PENDING_KEY);
    mockDrink.mockResolvedValueOnce([]);
    mockCancel.mockImplementation(failFor('n3'));
    await startFuelingSession(
      plan({ drink: { offsetsMin: [20], mlPerDrink: 150 } }),
      NOW
    );

    mockCancel.mockReset().mockResolvedValue(undefined);
    await expect(cancelFuelingSession()).rejects.toThrow();
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n3']);
    restore();

    // once cancelled it is not tried again
    mockCancel.mockClear();
    await cancelFuelingSession();
    expect(mockCancel).not.toHaveBeenCalled();
  });

  it('still cancels the reminders when Stop cannot remove the session', async () => {
    await startFuelingSession(plan(), NOW);
    mockCancel.mockClear();
    (AsyncStorage.removeItem as jest.Mock).mockRejectedValueOnce(
      new Error('disk busy')
    );

    await expect(cancelFuelingSession()).rejects.toThrow('disk busy');
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n1', 'n2', 'n3']);
  });

  it('does not replace a running plan it cannot read', async () => {
    await startFuelingSession(plan(), NOW);
    mockSchedule.mockClear();
    const restore = failReadOf(STORAGE_KEY);

    await expect(startFuelingSession(plan(), NOW)).rejects.toThrow();
    restore();

    expect(mockSchedule).not.toHaveBeenCalled();
    expect((await getFuelingSession(NOW))?.notificationIds).toEqual([
      'n1',
      'n2',
      'n3',
    ]);
  });

  it('reports a failed Stop when the session cannot be read', async () => {
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(['old']));
    const restore = failReadOf(STORAGE_KEY);

    await expect(cancelFuelingSession()).rejects.toThrow();
    restore();

    // what was already pending is still tried
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['old']);
  });

  it('cancels the old reminders even when the list cannot be read again', async () => {
    await startFuelingSession(plan(), NOW);
    mockCancel.mockClear();
    mockSchedule.mockResolvedValueOnce(['m1']);
    const getItem = AsyncStorage.getItem as jest.Mock;
    const real = getItem.getMockImplementation()!;
    let pendingReads = 0;
    getItem.mockImplementation((key: string, ...rest: unknown[]) => {
      if (key === PENDING_KEY && ++pendingReads === 2) {
        return Promise.reject(new Error('read failed'));
      }
      return real(key, ...rest);
    });

    const result = await startFuelingSession(plan({ offsetsMin: [30] }), NOW);
    getItem.mockImplementation(real);

    expect(result.status).toBe('scheduled');
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n1', 'n2', 'n3']);
  });

  it('says when reminders of an earlier plan still wait to be stopped', async () => {
    await startFuelingSession(plan(), NOW);
    mockCancel.mockImplementation(failFor('n2'));
    await expect(cancelFuelingSession()).rejects.toThrow();
    expect((await getFuelingStatus(NOW)).unstopped).toBe(true);

    mockCancel.mockReset().mockResolvedValue(undefined);
    await cancelFuelingSession();
    expect((await getFuelingStatus(NOW)).unstopped).toBe(false);
  });

  it('records the ids for cleanup before Stop removes the session', async () => {
    await startFuelingSession(plan(), NOW);
    const writes: string[] = [];
    const setItem = AsyncStorage.setItem as jest.Mock;
    const real = setItem.getMockImplementation()!;
    setItem.mockImplementation((key: string, value: string) => {
      if (key === PENDING_KEY) writes.push(value);
      return real(key, value);
    });
    // The process stops before any cancellation answers.
    mockCancel.mockImplementation(() => new Promise<void>(() => undefined));

    void cancelFuelingSession();
    await new Promise((resolve) => setTimeout(resolve, 0));
    setItem.mockImplementation(real);

    expect(writes.map((value) => JSON.parse(value))).toEqual([
      ['n1', 'n2', 'n3'],
    ]);
  });

  it('keeps Stop on offer while the session cannot be read', async () => {
    await startFuelingSession(plan(), NOW);
    const restore = failReadOf(STORAGE_KEY);
    expect(await getFuelingStatus(NOW)).toEqual({
      session: null,
      unstopped: true,
    });
    restore();
  });

  it('reads the plan and what waits to be stopped together', async () => {
    await startFuelingSession(plan(), NOW);
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(['old']));

    const status = await getFuelingStatus(NOW);

    expect(status.session?.notificationIds).toEqual(['n1', 'n2', 'n3']);
    expect(status.unstopped).toBe(true);
  });

  it('keeps the plan when Stop cannot record its reminders and one will not cancel', async () => {
    await startFuelingSession(plan(), NOW);
    mockCancel.mockImplementation(failFor('n2'));
    const restore = failReadOf(PENDING_KEY);

    await expect(cancelFuelingSession()).rejects.toThrow();
    restore();

    // the plan is still the record of its reminders, so Stop stays on offer
    expect((await getFuelingSession(NOW))?.notificationIds).toEqual([
      'n1',
      'n2',
      'n3',
    ]);
    mockCancel.mockReset().mockResolvedValue(undefined);
    await cancelFuelingSession();
    expect(await getFuelingSession(NOW)).toBeNull();
  });

  it('removes the plan once all its reminders cancel, even unrecorded', async () => {
    await startFuelingSession(plan(), NOW);
    const restore = failReadOf(PENDING_KEY);

    // the pending list itself could not be read, so Stop still reports it
    await expect(cancelFuelingSession()).rejects.toThrow();
    restore();

    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n1', 'n2', 'n3']);
    expect(await getFuelingSession(NOW)).toBeNull();
  });

  it('tells listeners when a Stop or a start changes the plan', async () => {
    const listener = jest.fn();
    const unsubscribe = subscribeFuelingSession(listener);

    await startFuelingSession(plan(), NOW);
    await cancelFuelingSession();
    unsubscribe();
    await cancelFuelingSession();

    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps reminders a scheduler could not roll back', async () => {
    mockSchedule.mockImplementationOnce(
      async (_times, _grams, _name, _food, options) => {
        options?.onUncancelled?.(['x1']);
        return [];
      }
    );

    const result = await startFuelingSession(plan(), NOW);

    expect(result).toEqual({ status: 'not_permitted' });
    expect(await readPending()).toEqual(['x1']);
  });

  it('reports a failed Stop when the stopped list cannot be read', async () => {
    await startFuelingSession(plan(), NOW);
    const restore = failReadOf(PENDING_KEY);

    await expect(cancelFuelingSession()).rejects.toThrow();
    restore();
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n1', 'n2', 'n3']);
  });

  it('leaves an unreadable stopped list alone and reports the Stop', async () => {
    await AsyncStorage.setItem(PENDING_KEY, 'not json');

    await expect(cancelFuelingSession()).rejects.toThrow();
    expect(await AsyncStorage.getItem(PENDING_KEY)).toBe('not json');
  });

  it('keeps carbohydrate reminders it could not roll back when drinks fail', async () => {
    mockDrink.mockResolvedValueOnce([]);
    mockCancel.mockImplementation(failFor('n3'));

    const result = await startFuelingSession(
      plan({ drink: { offsetsMin: [20], mlPerDrink: 150 } }),
      NOW
    );

    expect(result).toEqual({ status: 'not_permitted' });
    expect(await readPending()).toEqual(['n3']);

    mockCancel.mockReset().mockResolvedValue(undefined);
    await cancelFuelingSession();
    expect(mockCancel.mock.calls.map(([id]) => id)).toEqual(['n3']);
  });

  it('keeps reminders it could not roll back when the session cannot be saved', async () => {
    mockCancel.mockImplementation(failFor('n1'));
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(
      new Error('disk full')
    );

    await expect(startFuelingSession(plan(), NOW)).rejects.toThrow('disk full');
    expect(await readPending()).toEqual(['n1']);
  });
});
