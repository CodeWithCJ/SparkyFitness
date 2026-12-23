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

/**
 * Runs read-only statements on an already-acquired PoolClient and always
 * releases the client. When a deadline is supplied, statements run inside a
 * READ ONLY transaction with `SET LOCAL statement_timeout` updated to the
 * remaining budget before each query so PostgreSQL cancels runaway queries and
 * frees the pooled client on time. Without options, runs zero extra queries.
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
  try {
    const initialMs = remainingStatementTimeoutMs(options);
    if (initialMs !== null) {
      await client.query('BEGIN READ ONLY');
      inTransaction = true;
    }
    const query: QueryRunner = async (text, values) => {
      const remainingMs = remainingStatementTimeoutMs(options);
      if (remainingMs !== null) {
        await client.query(`SET LOCAL statement_timeout = '${remainingMs}ms'`);
        remainingStatementTimeoutMs(options);
      }
      return values === undefined
        ? client.query(text)
        : client.query(text, values);
    };
    const result = await work(query);
    if (inTransaction) {
      await client.query('COMMIT');
      inTransaction = false;
    }
    return result;
  } catch (error) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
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
