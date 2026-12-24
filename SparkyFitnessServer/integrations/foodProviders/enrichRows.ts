const DEFAULT_CONCURRENCY = 5;

/** A provider saying "slow down": HTTP 429, or FatSecret's codes 11 and 12. */
function isRateLimitError(error: unknown): boolean {
  const { status, fatSecretErrorCode } = (error ?? {}) as {
    status?: unknown;
    fatSecretErrorCode?: unknown;
  };
  return status === 429 || ['11', '12'].includes(String(fatSecretErrorCode));
}

/**
 * Loads full details for every search row, a few at a time and in order. A row
 * whose load fails gets `fallback`, and after a rate limit no further load is
 * started, so the remaining rows get it too.
 */
export async function enrichRows<Row, Result>(
  rows: readonly Row[],
  load: (row: Row) => Promise<Result>,
  fallback: (row: Row, error?: unknown) => Result,
  concurrency = DEFAULT_CONCURRENCY
): Promise<Result[]> {
  const results = new Array<Result>(rows.length);
  let next = 0;
  let rateLimited = false;

  const worker = async () => {
    while (next < rows.length) {
      const index = next++;
      const row = rows[index] as Row;
      if (rateLimited) {
        results[index] = fallback(row);
        continue;
      }
      try {
        results[index] = await load(row);
      } catch (error) {
        rateLimited ||= isRateLimitError(error);
        results[index] = fallback(row, error);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, rows.length) }, worker)
  );
  return results;
}
