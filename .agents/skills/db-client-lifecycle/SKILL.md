---
name: db-client-lifecycle
description: Use when adding, changing or reviewing a SparkyFitnessServer query, pool checkout, transaction or awaited helper in a database operation. Trace connection ownership and test the affected operation under pool pressure.
---

# Database client lifecycle

Read [Database connections](../../../agent-docs/database-connections.md). Start at the changed operation's caller and trace every await until release, including error recovery. Identify the target, actor and transaction owner.

For implementation work, use the scoped helpers where safe within that operation. For reviews, report the failing path and a focused regression test. Flag wider changes separately, especially when a session lock or privilege boundary is involved. Leave unrelated functions and comment-only edits alone.
