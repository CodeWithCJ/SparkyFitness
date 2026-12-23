import type pg from 'pg';

export interface QueryDeadlineOptions {
  /** Absolute epoch-ms deadline bounding each SQL statement via SET LOCAL statement_timeout. */
  deadlineMs?: number;
  /** Optional abort signal checked before starting each statement. */
  signal?: AbortSignal;
}

export class QueryDeadlineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueryDeadlineError';
  }
}

export function isQueryDeadlineError(error: unknown): boolean {
  if (error instanceof QueryDeadlineError) return true;
  const code =
    error && typeof error === 'object' && 'code' in error
      ? (error as { code?: unknown }).code
      : undefined;
  return code === '57014';
}

type QueryRunner = (
  text: string,
  values?: unknown[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
) => Promise<pg.QueryResult<any>>;

interface ReleasableQueryClient {
  query: QueryRunner;
  release: (destroy?: boolean) => void;
}

const MAX_PG_STATEMENT_TIMEOUT_MS = 2_147_483_647;

function remainingStatementTimeoutMs(
  options: QueryDeadlineOptions
): number | null {
  if (options.signal?.aborted) {
    throw new QueryDeadlineError('Database query aborted');
  }
  if (options.deadlineMs === undefined) return null;
  const remainingMs = options.deadlineMs - Date.now();
  if (remainingMs <= 0) {
    throw new QueryDeadlineError('Database query deadline exceeded');
  }
  return Math.max(
    1,
    Math.min(MAX_PG_STATEMENT_TIMEOUT_MS, Math.ceil(remainingMs))
  );
}

async function runBoundedQuery<T>(
  queryPromise: Promise<T>,
  remainingMs: number | null,
  signal: AbortSignal | undefined
): Promise<T> {
  // Always observe late rejections on the started query promise in case a
  // deadline/abort race settles first and client.release(true) closes the
  // socket underneath it.
  queryPromise.catch(() => {});

  if (signal?.aborted) {
    throw new QueryDeadlineError('Database query aborted');
  }
  if (remainingMs !== null && remainingMs <= 0) {
    throw new QueryDeadlineError('Database query deadline exceeded');
  }
  if (remainingMs === null && !signal) {
    return queryPromise;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      queryPromise,
      new Promise<never>((_resolve, reject) => {
        const fail = (message: string) => {
          reject(new QueryDeadlineError(message));
        };
        if (signal) {
          onAbort = () => fail('Database query aborted');
          signal.addEventListener('abort', onAbort, { once: true });
        }
        if (remainingMs !== null) {
          timer = setTimeout(
            () => fail('Database query deadline exceeded'),
            remainingMs
          );
        }
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort && signal) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Runs read-only statements on an already-acquired PoolClient and always
 * releases the client. When a deadline is supplied, statements run inside a
 * READ ONLY transaction with `SET LOCAL statement_timeout` updated to the
 * remaining budget before each query so PostgreSQL cancels runaway queries and
 * frees the pooled client on time, and each wire round trip is raced against
 * the deadline and abort signal so a stalled socket destroys the client via
 * `release(true)` instead of holding a pool slot. Without options, runs zero
 * extra queries.
 */
export async function runReadOnlyWithDeadline<T>(
  client: ReleasableQueryClient,
  options: QueryDeadlineOptions | undefined,
  work: (query: QueryRunner) => Promise<T>
): Promise<T> {
  if (!options || (options.deadlineMs === undefined && !options.signal)) {
    try {
      return await work((text, values) =>
        values === undefined ? client.query(text) : client.query(text, values)
      );
    } finally {
      client.release();
    }
  }

  let inTransaction = false;
  let destroy = false;
  const runWire = async <R>(start: () => Promise<R>): Promise<R> => {
    const remainingMs = remainingStatementTimeoutMs(options);
    const queryPromise = start();
    try {
      return await runBoundedQuery(queryPromise, remainingMs, options.signal);
    } catch (error) {
      if (error instanceof QueryDeadlineError) {
        // The underlying query may still be active on a stalled socket; mark
        // the client for destruction so release(true) closes the socket and
        // frees the pool slot immediately without blocking on ROLLBACK.
        destroy = true;
      }
      throw error;
    }
  };
  try {
    const initialMs = remainingStatementTimeoutMs(options);
    if (initialMs !== null) {
      await runWire(() => client.query('BEGIN READ ONLY'));
      inTransaction = true;
    }
    const query: QueryRunner = async (text, values) => {
      const remainingMs = remainingStatementTimeoutMs(options);
      if (remainingMs !== null) {
        await runWire(() =>
          client.query(`SET LOCAL statement_timeout = '${remainingMs}ms'`)
        );
        remainingStatementTimeoutMs(options);
      }
      return runWire(() =>
        values === undefined ? client.query(text) : client.query(text, values)
      );
    };
    const result = await work(query);
    if (inTransaction) {
      await runWire(() => client.query('COMMIT'));
      inTransaction = false;
    }
    return result;
  } catch (error) {
    if (inTransaction && !destroy) {
      try {
        await runWire(() => client.query('ROLLBACK'));
      } catch {
        destroy = true;
      }
    }
    throw error;
  } finally {
    if (destroy) {
      client.release(true);
    } else {
      client.release();
    }
  }
}
