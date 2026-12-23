# Database connections

When changing a query, checkout, transaction or awaited helper in a server database operation, trace the caller and its callees. Mark where each connection is acquired and released, including early returns, retries and error recovery. If every request holds one client and waits for a second, a full pool cannot make progress.

## Choose the owner

- For independent user queries, use `withClient` from [db/clientScope.ts](../SparkyFitnessServer/db/clientScope.ts). End the callback before starting another independent operation.
- For changes that must commit together, use `withTransaction`. Pass its query-only `DatabaseClient` to every participating helper. Await all queries inside the callback. A borrower never releases, starts another transaction or retains the client for later.
- Name the account being accessed as `targetUserId`. Pass the signed-in actor as `actorUserId` when supplied by the caller. Both helpers go through `getClient`, preserving request context, fixed actors, restore checks and acquisition retries. Never replay work on a failed commit.

```ts
const { rows } = await withClient({ targetUserId }, (client) =>
  client.query('SELECT timezone FROM user_preferences WHERE user_id = $1', [targetUserId])
);
```

## Follow the hydration examples

- [logWaterIntakeAmount](../SparkyFitnessServer/services/measurementService.ts) used to fetch totals inside a duplicate-insert catch while still holding the rolled-back client. Catch the specific conflict outside `withTransaction`, then fetch totals. Only the winner emits a webhook.
- In the same service, `updateWaterIntakeLogTime` used a timezone lookup that acquired again and silently fell back to UTC on timeout. Pass the transaction client into `loadUserTimezoneWithClient` and the linked food update. Missing settings can default to UTC. A failed statement must roll back the edit.
- [getWaterTotalsByDateRange](../SparkyFitnessServer/models/measurementRepository.ts) ends the ledger checkout before reading preferences and optional food totals. Those independent reads need no shared transaction.

## Keep special boundaries explicit

Keep intentional system access separate with `getSystemClient`. Preserve a session advisory lock's connection through unlock and discard it if unlock fails. Keep savepoints on their enclosing transaction's client. Check token rotation for serialization and persistence requirements before moving network calls or releasing locks. Preserve specialized ownership where needed and record wider work separately. Limit adoption to the operation being changed.

## Verify

Exercise success and failure, including rollback, early returns and any replay path. Run from `SparkyFitnessServer/` with a disposable, migrated PostgreSQL database and app role configured as in the [database CI job](../.github/workflows/ci-tests.yml). The database name must include a separate `test` component such as `sparky_test`.

```sh
pnpm exec vitest run tests/clientScope.test.ts
REQUIRE_TEST_DB=1 pnpm exec vitest run --no-file-parallelism tests/waterAggregateLock.integration.test.ts
```

For another operation, follow [the hydration suite](../SparkyFitnessServer/tests/waterAggregateLock.integration.test.ts). The [fixture](../SparkyFitnessServer/tests/helpers/singleClientPool.ts) limits the isolated app pool to one connection, bounds checkout time, seeds through a separate owner connection and checks for held clients and waiters after each test. Verify actor isolation on reuse. Add new database suites to the explicit CI list.

In this example, editing a drink to 15:10 UTC also moved the linked food to 07:10 in Los Angeles. After reading history the single application connection was idle and no requests were waiting.

![Stored drink and food times, water history and PostgreSQL pool counters](images/hydration-client-scope.png)
