import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  runOutsideAbortScope,
  runWithAbortSignal,
  runWithActivityListener,
} from '../utils/abortScope.js';

const { pools } = vi.hoisted(() => ({
  pools: [] as Array<{
    options: { user?: string };
    connect: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('pg', () => {
  class Pool {
    options: Record<string, unknown>;
    connect = vi.fn();
    on = vi.fn();
    constructor(options: Record<string, unknown>) {
      this.options = options;
      pools.push(this as never);
    }
  }
  const types = {
    setTypeParser: vi.fn(),
    builtins: { NUMERIC: 1700, DATE: 1082 },
  };
  return { default: { Pool, types } };
});
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/restoreLock.js', () => ({
  restoreInProgress: vi.fn(async () => false),
  isWriteRequest: vi.fn(() => false),
  restoredSinceAdmitted: vi.fn(() => false),
}));

process.env.SPARKY_FITNESS_DB_USER = 'owner_user';
process.env.SPARKY_FITNESS_APP_DB_USER = 'app_user';
const { getClient, getSystemClient } = await import('../db/poolManager.js');
const { withTransaction } = await import('../db/clientScope.js');
const [ownerPool, appPool] = pools;
// Mock call history is cleared between tests, so keep what the pool registered.
const appPoolHandlers = [...appPool!.on.mock.calls] as Array<
  [string, (client: unknown) => void]
>;

function fakeClient() {
  return {
    getTransactionStatus: () => 'I',
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  };
}

function connectedAppClient() {
  const client = { ...fakeClient(), on: vi.fn() };
  const query = client.query;
  for (const [event, handler] of appPoolHandlers) {
    if (event === 'connect') handler(client);
  }
  return { client, query };
}

beforeEach(() => {
  ownerPool!.connect.mockReset();
  appPool!.connect.mockReset();
});

describe('connections inside stopped work', () => {
  it('refuses to acquire once the work was stopped', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stopped'));

    await runWithAbortSignal(controller.signal, async () => {
      await expect(getClient('user-1')).rejects.toThrow('stopped');
      await expect(getSystemClient()).rejects.toThrow('stopped');
    });

    expect(appPool!.connect).not.toHaveBeenCalled();
    expect(ownerPool!.connect).not.toHaveBeenCalled();
  });

  it('releases a connection whose acquire outlasted the stop', async () => {
    const controller = new AbortController();
    const client = fakeClient();
    ownerPool!.connect.mockImplementationOnce(async () => {
      controller.abort(new Error('stopped'));
      return client;
    });

    await runWithAbortSignal(controller.signal, async () => {
      await expect(getSystemClient()).rejects.toThrow('stopped');
    });

    expect(client.release).toHaveBeenCalledOnce();
  });

  it('destroys the client immediately when set_app_context stalls and the scope aborts', async () => {
    const controller = new AbortController();
    const client = fakeClient();
    client.query.mockImplementationOnce(() => new Promise(() => undefined));
    appPool!.connect.mockResolvedValueOnce(client);

    const pending = runWithAbortSignal(controller.signal, () =>
      getClient('user-1')
    );
    await vi.waitFor(() => {
      expect(client.query).toHaveBeenCalledWith(
        'SELECT public.set_app_context($1, $2)',
        ['user-1', 'user-1']
      );
    });

    controller.abort(new Error('lookup timed out'));

    await expect(pending).rejects.toThrow('lookup timed out');
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith(true);
  });

  it('rejects immediately when pool.connect stalls and releases a late-arriving client', async () => {
    const controller = new AbortController();
    const client = fakeClient();
    let resolveConnect!: (c: typeof client) => void;
    appPool!.connect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveConnect = resolve;
        })
    );

    const pending = runWithAbortSignal(controller.signal, () =>
      getClient('user-1')
    );
    await vi.waitFor(() => {
      expect(appPool!.connect).toHaveBeenCalledOnce();
    });

    controller.abort(new Error('pool wait aborted'));
    await expect(pending).rejects.toThrow('pool wait aborted');
    expect(client.release).not.toHaveBeenCalled();

    // Late pool acquisition must release back to the pool without running queries.
    resolveConnect(client);
    await Promise.resolve();
    await Promise.resolve();
    expect(client.query).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledWith();
  });

  it('destroys the client if the post-acquire restore check stalls and the scope aborts', async () => {
    const { restoreInProgress } = await import('../services/restoreLock.js');
    const check = vi.mocked(restoreInProgress);
    check.mockReset();
    check
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(() => new Promise(() => undefined));
    const controller = new AbortController();
    const client = fakeClient();
    ownerPool!.connect.mockResolvedValueOnce(client);

    try {
      const pending = runWithAbortSignal(controller.signal, () =>
        getSystemClient()
      );
      await vi.waitFor(() => {
        expect(check).toHaveBeenCalledTimes(2);
      });

      controller.abort(new Error('restore check aborted'));
      await expect(pending).rejects.toThrow('restore check aborted');
      expect(client.release).toHaveBeenCalledTimes(1);
      expect(client.release).toHaveBeenCalledWith(true);
    } finally {
      check.mockReset();
      check.mockResolvedValue(false);
    }
  });

  it('aborts getClient and getSystemClient if the initial restore check stalls', async () => {
    const { restoreInProgress } = await import('../services/restoreLock.js');
    const check = vi.mocked(restoreInProgress);
    check.mockReset();
    check.mockImplementation(() => new Promise(() => undefined));

    try {
      const appController = new AbortController();
      const pendingApp = runWithAbortSignal(appController.signal, () =>
        getClient('user-1')
      );
      await vi.waitFor(() => {
        expect(check).toHaveBeenCalledTimes(1);
      });
      appController.abort(new Error('initial app restore check aborted'));
      await expect(pendingApp).rejects.toThrow(
        'initial app restore check aborted'
      );
      expect(appPool!.connect).not.toHaveBeenCalled();

      const sysController = new AbortController();
      const pendingSys = runWithAbortSignal(sysController.signal, () =>
        getSystemClient()
      );
      await vi.waitFor(() => {
        expect(check).toHaveBeenCalledTimes(2);
      });
      sysController.abort(new Error('initial sys restore check aborted'));
      await expect(pendingSys).rejects.toThrow(
        'initial sys restore check aborted'
      );
      expect(ownerPool!.connect).not.toHaveBeenCalled();
    } finally {
      check.mockReset();
      check.mockResolvedValue(false);
    }
  });

  it('reports activity only for connections handed out', async () => {
    const onActivity = vi.fn();
    const controller = new AbortController();
    ownerPool!.connect.mockResolvedValue(fakeClient());
    appPool!.connect.mockResolvedValue(fakeClient());

    await runWithActivityListener(onActivity, () =>
      runWithAbortSignal(controller.signal, async () => {
        await getClient('user-1');
        await getSystemClient();
        expect(onActivity).toHaveBeenCalledTimes(2);
        controller.abort(new Error('stopped'));
        await expect(getSystemClient()).rejects.toThrow('stopped');
      })
    );

    expect(onActivity).toHaveBeenCalledTimes(2);
  });

  it('reports each query on a held connection as activity', async () => {
    const onActivity = vi.fn();
    const { client, query } = connectedAppClient();
    expect(client.query).not.toBe(query);

    await client.query('SELECT 1');
    expect(onActivity).not.toHaveBeenCalled();
    await runWithActivityListener(onActivity, async () => {
      await client.query('INSERT 1');
      await client.query('INSERT 2');
    });

    expect(onActivity).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledWith('INSERT 2');
  });

  it('checks cancellation after the restore probe but still dispatches rollback', async () => {
    const { client, query } = connectedAppClient();
    appPool!.connect.mockResolvedValueOnce(client);
    const controller = new AbortController();
    const reason = new Error('stopped during restore check');
    const { restoreInProgress } = await import('../services/restoreLock.js');
    const work = runWithAbortSignal(controller.signal, () =>
      withTransaction({ targetUserId: 'user-1' }, async (db) => {
        vi.mocked(restoreInProgress).mockImplementationOnce(async () => {
          controller.abort(reason);
          return false;
        });
        await db.query('UPDATE t SET n=$1', [1]);
      })
    );
    await expect(work).rejects.toBe(reason);
    expect(query.mock.calls.map(([sql]) => sql)).toEqual([
      'SELECT public.set_app_context($1, $2)',
      'BEGIN',
      'ROLLBACK',
    ]);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('allows a manually held client to release a session lock after cancellation', async () => {
    const { client, query } = connectedAppClient();
    const controller = new AbortController();
    await runWithAbortSignal(controller.signal, async () => {
      controller.abort();
      await client.query('SELECT pg_advisory_unlock($1)', [42]);
    });
    expect(query).toHaveBeenCalledExactlyOnceWith(
      'SELECT pg_advisory_unlock($1)',
      [42]
    );
  });

  it('lets cleanup outside the scope connect without counting it as progress', async () => {
    const onActivity = vi.fn();
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const client = fakeClient();
    ownerPool!.connect.mockResolvedValueOnce(client);

    await runWithActivityListener(onActivity, () =>
      runWithAbortSignal(controller.signal, () =>
        runOutsideAbortScope(async () => {
          await expect(getSystemClient()).resolves.toBe(client);
        })
      )
    );

    expect(onActivity).not.toHaveBeenCalled();
  });
});

describe('the restore check after an acquire', () => {
  it('runs on the connection it got, never asking the full pool for another', async () => {
    const { restoreInProgress } = await import('../services/restoreLock.js');
    const check = vi.mocked(restoreInProgress);
    check.mockReset();
    check.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const client = fakeClient();
    ownerPool!.connect.mockResolvedValue(client);

    await expect(
      runWithAbortSignal(new AbortController().signal, () => getSystemClient())
    ).rejects.toThrow(/backup is being restored/);

    expect(check.mock.calls).toEqual([[undefined], [client]]);
    expect(client.release).toHaveBeenCalledOnce();
    check.mockReset();
    check.mockResolvedValue(false);
  });
});
