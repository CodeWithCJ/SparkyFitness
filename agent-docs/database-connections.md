# Database connections

When changing a query, checkout, transaction or awaited helper in a server database operation, trace the caller and its callees.
Mark where each connection is acquired and released, including early returns, retries and error recovery.

If every request holds one client and waits for a second, a full pool cannot make progress.

**Never acquire another connection from the same pool while holding one.**
Pass the existing client to dependent operations or release it before starting independent work.

## Choose the owner

- For independent user queries, use `withClient` from [db/clientScope.ts](../SparkyFitnessServer/db/clientScope.ts).
  - End the callback before starting another independent operation.
- For changes that must commit together, use `withTransaction`. Pass its `TransactionClient` to every participating helper.
  - Accept `DatabaseClient` in helpers that also work outside a transaction.
  - Require `TransactionClient` for transaction-scoped locks and check `client.getTransactionStatus() === 'T'` before taking them. An explicitly managed client also satisfies the type, even before `BEGIN`. In autocommit mode the lock expires as soon as the statement finishes.
  - **Never replay a transaction after a failed commit.** The database may have committed the changes even if the response was lost.

```ts
const { rows } = await withClient({ targetUserId }, (client) =>
  client.query('SELECT timezone FROM user_preferences WHERE user_id = $1', [targetUserId])
);
```

```ts
await withTransaction({ targetUserId, actorUserId }, async (client) => {
  await updateEntry(client, entry);
  await recomputeAggregate(client, entry.date);
});

// Fetch totals independently after the transaction releases its client.
return getTotals(targetUserId, actorUserId, entry.date);
```

## Keep work inside the callback

- Use `await client.query(sql, values)` with SQL text and an optional array of values. Callback queries, streams and cursors need their own lifecycle.
- Await each operation before starting the next on the same client. With `Promise.all` or `Promise.race`, one branch can finish the callback while a sibling still intends to write.
- Never retain the client or its query function, start detached work, release the connection or issue `BEGIN`, `COMMIT` or `ROLLBACK` yourself.

`getClient` checks that the connection is idle before setting the target and actor, including for callers that manage their own transactions.
If a previous caller left a transaction open, it logs an error, discards the connection and rejects the checkout.
PostgreSQL accepts a second `BEGIN` with a warning, so continuing could commit the previous caller's work.

The helpers check for cancellation before each borrowed query and again after any asynchronous restore check, just before dispatch.
They reject overlapping queries and close the borrowed client when the callback settles.
They wait for pending SQL before cleanup and reject an otherwise successful callback that returned early.
Only a transaction can roll back writes already sent to PostgreSQL.

## Preserve the caller's identity

- `targetUserId` identifies the account being accessed.
- `actorUserId` identifies the authenticated person performing the operation. Pass it when the caller supplies it.
- Both helpers use `getClient`, which preserves the row-level security context, honors fixed actors, checks for restores and retries connection acquisition.

## Follow the hydration examples

- [logWaterIntakeAmount](../SparkyFitnessServer/services/measurementService.ts) used to fetch totals inside a duplicate-insert catch while still holding the rolled-back client.
  - Catch the specific conflict outside `withTransaction`, then fetch totals. Only the winner emits a webhook.
- In the same service, `updateWaterIntakeLogTime` used a timezone lookup that acquired again and silently fell back to UTC on timeout.
  - Pass the transaction client into `loadUserTimezoneWithClient` and the linked food update. Missing settings can default to UTC. **A failed statement must roll back the edit.**
- [getWaterTotalsByDateRange](../SparkyFitnessServer/models/measurementRepository.ts) ends the ledger checkout before reading preferences and optional food totals. It skips both reads unless the range has both dates.
  - Those independent reads need no shared transaction.

## Keep special boundaries explicit

- Keep intentional system access separate with `getSystemClient`.

- Preserve a session advisory lock's connection through unlock and discard it if unlock fails.

- Keep savepoints on their enclosing transaction's client.

- Check token rotation for serialization and persistence requirements before moving network calls or releasing locks.

- Preserve specialized ownership where needed and record wider work separately.
  - Limit adoption to the operation being changed.

## Verify

Exercise success and failure, including rollback, early returns and any replay path.

Run from `SparkyFitnessServer/` with a disposable, migrated PostgreSQL database and app role configured as in the [database CI job](../.github/workflows/ci-tests.yml).

The database name must include a separate `test` component such as `sparky_test`.

```sh
pnpm exec vitest run tests/clientScope.test.ts
REQUIRE_TEST_DB=1 pnpm exec vitest run --no-file-parallelism tests/waterAggregateLock.integration.test.ts
```

For another operation, follow [the hydration suite](../SparkyFitnessServer/tests/waterAggregateLock.integration.test.ts).
The [fixture](../SparkyFitnessServer/tests/helpers/singleClientPool.ts) limits the isolated app pool to one connection, bounds checkout time, seeds through a separate owner connection and checks for held clients and waiters after each test.

Verify actor isolation after success and rollback. Change both the target and the actor and assert their session settings on each side of the handoff.
Compare `pg_backend_pid()` across checkouts to prove PostgreSQL reused the same connection. A pool limited to one connection can still replace it.

**Register each new database integration test file in two places in [ci-tests.yml](../.github/workflows/ci-tests.yml).**

1. Add its repository-relative path to the `migrations` filter so changes to the file trigger the database job.
2. Add its server-relative path to the explicit Vitest command in `migration-check` so the job runs the tests.
