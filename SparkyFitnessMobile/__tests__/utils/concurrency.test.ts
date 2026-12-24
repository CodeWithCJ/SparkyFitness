import {
  createConcurrencyLimiter,
  runTasksInBatches,
  runTasksWithConcurrency,
  TimeoutError,
  withTimeout,
} from '../../src/utils/concurrency';

describe('createConcurrencyLimiter', () => {
  test('runs tasks up to the concurrency limit simultaneously', async () => {
    const limit = createConcurrencyLimiter(2);
    let running = 0;
    let maxRunning = 0;

    const makeTask = () =>
      limit(async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 50));
        running--;
      });

    await Promise.all([makeTask(), makeTask(), makeTask(), makeTask()]);

    expect(maxRunning).toBe(2);
  });

  test('queued tasks execute as earlier ones complete', async () => {
    const limit = createConcurrencyLimiter(1);
    const order: number[] = [];

    const makeTask = (id: number) =>
      limit(async () => {
        order.push(id);
      });

    await Promise.all([makeTask(1), makeTask(2), makeTask(3)]);

    expect(order).toEqual([1, 2, 3]);
  });

  test('rejected tasks do not block the queue', async () => {
    const limit = createConcurrencyLimiter(1);
    const results: string[] = [];

    const failingTask = limit(async () => {
      throw new Error('fail');
    });

    const succeedingTask = limit(async () => {
      results.push('success');
      return 'ok';
    });

    await expect(failingTask).rejects.toThrow('fail');
    const result = await succeedingTask;

    expect(result).toBe('ok');
    expect(results).toEqual(['success']);
  });

  test('resolves with the task return value', async () => {
    const limit = createConcurrencyLimiter(2);

    const result = await limit(async () => 42);

    expect(result).toBe(42);
  });

  test('handles concurrency of 1 as sequential execution', async () => {
    const limit = createConcurrencyLimiter(1);
    let running = 0;
    let maxRunning = 0;

    const makeTask = () =>
      limit(async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 10));
        running--;
      });

    await Promise.all([makeTask(), makeTask(), makeTask()]);

    expect(maxRunning).toBe(1);
  });

  test('stops launching later batches after a timeout', async () => {
    jest.useFakeTimers();

    const started: number[] = [];
    const runPromise = runTasksInBatches(
      [1, 2, 3, 4],
      2,
      async (value) => {
        started.push(value);
        if (value === 2) {
          return withTimeout(
            new Promise<never>(() => {}),
            50,
            `Metric ${value}`
          );
        }
        return value;
      },
      {
        stopOnError: (error) => error instanceof TimeoutError,
      }
    );

    await jest.advanceTimersByTimeAsync(50);
    const results = await runPromise;

    expect(started).toEqual([1, 2]);
    expect(results[0]).toEqual({ status: 'fulfilled', value: 1 });
    expect(results[1].status).toBe('rejected');
    expect(results[2]).toEqual({ status: 'skipped' });
    expect(results[3]).toEqual({ status: 'skipped' });

    jest.useRealTimers();
  });

  test('continues to later batches for non-timeout failures', async () => {
    const started: number[] = [];

    const results = await runTasksInBatches(
      [1, 2, 3, 4],
      2,
      async (value) => {
        started.push(value);
        if (value === 2) {
          throw new Error('non-timeout failure');
        }
        return value;
      },
      {
        stopOnError: (error) => error instanceof TimeoutError,
      }
    );

    expect(started).toEqual([1, 2, 3, 4]);
    expect(results[2]).toEqual({ status: 'fulfilled', value: 3 });
    expect(results[3]).toEqual({ status: 'fulfilled', value: 4 });
  });
});

describe('runTasksWithConcurrency', () => {
  test('starts the next item as soon as a slot frees up', async () => {
    jest.useFakeTimers();
    try {
      const started: number[] = [];
      const delays: Record<number, number> = { 1: 100, 2: 10, 3: 10, 4: 10 };
      const runPromise = runTasksWithConcurrency([1, 2, 3, 4], 2, (value) => {
        started.push(value);
        return new Promise<number>((resolve) =>
          setTimeout(() => resolve(value), delays[value])
        );
      });

      // Item 1 is still running; with fixed batches 3 would wait for it.
      await jest.advanceTimersByTimeAsync(10);
      expect(started).toEqual([1, 2, 3]);
      await jest.advanceTimersByTimeAsync(10);
      expect(started).toEqual([1, 2, 3, 4]);

      await jest.advanceTimersByTimeAsync(100);
      const results = await runPromise;
      expect(results).toEqual(
        [1, 2, 3, 4].map((value) => ({
          status: 'fulfilled',
          value,
        }))
      );
    } finally {
      jest.useRealTimers();
    }
  });

  test('never exceeds the concurrency limit', async () => {
    let active = 0;
    let maxActive = 0;
    await runTasksWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active--;
    });
    expect(maxActive).toBe(3);
  });

  test('stops starting new items after a matching error', async () => {
    jest.useFakeTimers();
    try {
      const started: number[] = [];
      const runPromise = runTasksWithConcurrency(
        [1, 2, 3, 4],
        2,
        async (value) => {
          started.push(value);
          return withTimeout(
            new Promise<never>(() => {}),
            50,
            `Metric ${value}`
          );
        },
        { stopOnError: (error) => error instanceof TimeoutError }
      );

      await jest.advanceTimersByTimeAsync(50);
      const results = await runPromise;

      expect(started).toEqual([1, 2]);
      expect(results[0].status).toBe('rejected');
      expect(results[1].status).toBe('rejected');
      expect(results[2]).toEqual({ status: 'skipped' });
      expect(results[3]).toEqual({ status: 'skipped' });
    } finally {
      jest.useRealTimers();
    }
  });

  test('keeps going after errors that do not match stopOnError', async () => {
    const results = await runTasksWithConcurrency(
      [1, 2, 3],
      1,
      async (value) => {
        if (value === 2) throw new Error('boom');
        return value;
      },
      { stopOnError: (error) => error instanceof TimeoutError }
    );
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
    ]);
  });

  test('returns an empty list for no items', async () => {
    await expect(
      runTasksWithConcurrency([], 3, async () => 1)
    ).resolves.toEqual([]);
  });
});
