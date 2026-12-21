import { tool } from 'ai';
import { z } from 'zod';
import { log } from '../../config/logging.js';
import {
  getClient,
  getSystemClient,
  getPoolStats,
} from '../../db/poolManager.js';
import { resolveIsAdmin } from '../../utils/adminCheck.js';
import {
  ERRORS,
  describeDbError,
  formatZodError,
  toolError,
} from './errors.js';
import { formatSuccess } from './formatting.js';

const inspectSchemaInput = z.object({
  table: z.string().min(1).describe('Name of the database table to inspect'),
});

const queryTableInput = z.object({
  table: z.string().min(1).describe('Name of the database table to query'),
  select: z
    .string()
    .optional()
    .default('*')
    .describe('Columns to select (default "*")'),
  where: z
    .string()
    .optional()
    .describe('Optional WHERE clause (e.g. "entry_date = \'2026-07-28\'")'),
  orderBy: z
    .string()
    .optional()
    .describe('Optional ORDER BY clause (e.g. "created_at DESC")'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .default(20)
    .describe('Max rows to return (1-100, default 20)'),
});

const executeSqlInput = z.object({
  query: z
    .string()
    .min(1)
    .describe('Read-only SELECT or WITH SQL statement to execute'),
});

const emptyInput = z.object({});

import { isDevToolsEnabled } from '../../models/globalSettingsRepository.js';

// Defense-in-depth gate re-checked on every call (the route already gates
// registration). Re-verifies the env flag and admin role via the DB lookup,
// since the handler closes over only a userId. Returns an ERRORS.* string when
// denied, null when allowed.
async function assertDevAccess(userId: string): Promise<string | null> {
  const isEnabled =
    (await isDevToolsEnabled()) || process.env.DEV_TOOLS_ENABLED === 'true';
  if (!isEnabled) {
    return ERRORS.FORBIDDEN('Dev tools are disabled');
  }
  if (!(await resolveIsAdmin(undefined, userId))) {
    return ERRORS.FORBIDDEN('Admin access required');
  }
  return null;
}

// Read-only enforcement for the SQL-running dev tools. They run as the
// non-owner app role with the admin's own RLS context (getClient(userId)), so
// Postgres refuses file and server functions (pg_read_file, pg_ls_dir,
// lo_import) and writes by role privileges. BEGIN READ ONLY blocks writes even
// for the app role, and statement_timeout caps runaway queries. The query text
// itself is never blocklisted. The tools are admin-only troubleshooting: the
// RLS context is set for the admin's own id, but arbitrary SQL can rewrite that
// context and some tables (user, session, account) carry no RLS, so results can
// include other accounts' data. Treat the output as sensitive.
const READ_ONLY_STATEMENT_TIMEOUT = '10s';

// Refusals the dev SQL tools are expected to meet: the app role lacks the
// privilege (server file functions, tables without app grants), the read-only
// transaction refused a write, or the statement timeout stopped the query.
// They are logged as one line and worded so the model can tell the user why.
const DEV_SQL_REFUSALS: Record<
  string,
  { code: string; message: string; suggestion: string }
> = {
  '42501': {
    code: 'FORBIDDEN',
    message:
      'The database refused this: the dev SQL tools run read-only with the non-owner app role, so writes, server files and functions and tables without app grants are not available.',
    suggestion:
      'Do NOT retry. Tell the user this query needs permissions these tools do not have.',
  },
  '25006': {
    code: 'DB_ERROR',
    message: 'These tools are read-only: the database refused a write.',
    suggestion: 'Do NOT retry the write. Use a SELECT instead.',
  },
  '57014': {
    code: 'DB_ERROR',
    message: `The query ran longer than ${READ_ONLY_STATEMENT_TIMEOUT} and was stopped.`,
    suggestion:
      'Narrow the query (a WHERE clause or a smaller LIMIT) before trying again.',
  },
};

/** The tool answer for a failed dev SQL query; exported for unit testing. */
export function devSqlError(tool: string, error: unknown): string {
  const sqlState =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const refusal = DEV_SQL_REFUSALS[sqlState];
  if (refusal) {
    const reason = error instanceof Error ? error.message : sqlState;
    log('warn', `[Dev Tool] ${tool} refused (SQLSTATE ${sqlState}): ${reason}`);
    return toolError(refusal.code, refusal.message, refusal.suggestion);
  }
  log('error', `[Dev Tool] ${tool} error:`, error);
  const detail = describeDbError(error);
  return toolError(
    'DB_ERROR',
    detail
      ? `The database rejected this query (${detail}).`
      : 'A database error occurred.',
    'Fix the query before trying again.'
  );
}

async function runReadOnlyQuery(
  userId: string,
  sql: string,
  params: unknown[] = []
): Promise<Record<string, unknown>[]> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(
      `SET LOCAL statement_timeout = '${READ_ONLY_STATEMENT_TIMEOUT}'`
    );
    // Explicitly force node-postgres to use the extended query protocol
    // (Parse/Bind/Execute), which Postgres restricts to exactly ONE statement.
    // Multi-statement input like `SELECT 1; COMMIT; DROP TABLE x; --` is rejected
    // by Postgres itself at parse time with 42601.
    const result = await client.query({
      text: sql,
      values: params,
      queryMode: 'extended',
    } as unknown as import('pg').QueryConfig);
    await client.query('ROLLBACK');
    return result.rows;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Connection already unusable; releasing below is all we can do.
    }
    throw error;
  } finally {
    if (client && typeof client.release === 'function') {
      client.release();
    }
  }
}

// The admin/debug tools, kept out of buildChatbotTools so the chatbot never
// sees them; registered only for an admin when DEV_TOOLS_ENABLED=true. Each
// execute() returns a plain string — registerToolMap does the MCP wrapping.
export function buildDevTools(userId: string) {
  return {
    sparky_inspect_schema: tool({
      description:
        'Inspect the database schema to understand available tables and columns. Runs read-only with the non-owner app role. Admin-only: treat results as sensitive. Requires admin access and DEV_TOOLS_ENABLED=true.',
      inputSchema: inspectSchemaInput,
      execute: async (rawArgs) => {
        const denied = await assertDevAccess(userId);
        if (denied) return denied;

        const parsed = inspectSchemaInput.safeParse(rawArgs);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const { table } = parsed.data;

        let schema = 'public';
        let tableName = table;
        if (table.includes('.')) {
          const parts = table.split('.');
          schema = parts[0];
          tableName = parts[1];
        }

        try {
          const rows = await runReadOnlyQuery(
            userId,
            `SELECT column_name, data_type, is_nullable, column_default, table_schema
             FROM information_schema.columns
             WHERE table_name = $1 AND table_schema = $2
             ORDER BY ordinal_position`,
            [tableName, schema]
          );

          if (rows.length === 0) {
            return ERRORS.NOT_FOUND('Table', table);
          }

          const columns = rows.map((row) => {
            const value = row as unknown as {
              column_name: string;
              data_type: string;
              is_nullable: string;
              column_default: string | null;
            };
            return {
              column: value.column_name,
              type: value.data_type,
              nullable: value.is_nullable === 'YES',
              default: value.column_default,
            };
          });

          return formatSuccess(
            { table, columns, column_count: columns.length },
            `Schema: ${table}`
          );
        } catch (error) {
          return devSqlError('inspectSchema', error);
        }
      },
    }),

    sparky_get_user_info: tool({
      description:
        'Get information about the current authenticated user. Requires admin access and DEV_TOOLS_ENABLED=true.',
      inputSchema: emptyInput,
      execute: async () => {
        const denied = await assertDevAccess(userId);
        if (denied) return denied;

        const client = await getSystemClient();
        try {
          const result = await client.query(
            `SELECT id, name, email, role, created_at, updated_at
             FROM "user"
             WHERE id = $1`,
            [userId]
          );

          if (result.rows.length === 0) {
            return ERRORS.NOT_FOUND('User', userId);
          }

          const user = result.rows[0];
          return formatSuccess(
            { user_id: userId, ...user },
            'Current User Info'
          );
        } catch (error) {
          log('error', '[Dev Tool] getUserInfo error:', error);
          return ERRORS.DB_ERROR(error);
        } finally {
          if (client && typeof client.release === 'function') {
            client.release();
          }
        }
      },
    }),

    sparky_get_db_stats: tool({
      description:
        'Get current database connection pool statistics. Requires admin access and DEV_TOOLS_ENABLED=true.',
      inputSchema: emptyInput,
      execute: async () => {
        const denied = await assertDevAccess(userId);
        if (denied) return denied;

        try {
          return formatSuccess(getPoolStats(), 'Database Pool Stats');
        } catch (error) {
          log('error', '[Dev Tool] getDbStats error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_query_table: tool({
      description:
        'Execute a read-only query on a database table for troubleshooting. Runs read-only with the non-owner app role. Admin-only: results can include data from other accounts. Requires admin access and DEV_TOOLS_ENABLED=true.',
      inputSchema: queryTableInput,
      execute: async (rawArgs) => {
        const denied = await assertDevAccess(userId);
        if (denied) return denied;

        const parsed = queryTableInput.safeParse(rawArgs);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const { table, select, where, orderBy, limit } = parsed.data;

        if (!/^[a-zA-Z0-9_.]+$/i.test(table)) {
          return ERRORS.VALIDATION('Invalid table name');
        }

        const sqlParts = [
          `SELECT ${select} FROM "${table.replace(/"/g, '""')}"`,
        ];
        if (where) sqlParts.push(`WHERE ${where}`);
        if (orderBy) sqlParts.push(`ORDER BY ${orderBy}`);
        sqlParts.push(`LIMIT ${limit}`);

        const querySql = sqlParts.join(' ');
        try {
          const rows = await runReadOnlyQuery(userId, querySql);
          return formatSuccess(
            { table, rows, row_count: rows.length },
            `Query Table: ${table}`
          );
        } catch (error) {
          return devSqlError('queryTable', error);
        }
      },
    }),

    sparky_execute_read_only_sql: tool({
      description:
        'Execute a custom read-only SQL query (SELECT or WITH statements) against Postgres for troubleshooting. Runs read-only with the non-owner app role. Admin-only: results can include data from other accounts. Requires admin access and DEV_TOOLS_ENABLED=true.',
      inputSchema: executeSqlInput,
      execute: async (rawArgs) => {
        const denied = await assertDevAccess(userId);
        if (denied) return denied;

        const parsed = executeSqlInput.safeParse(rawArgs);
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const { query } = parsed.data;
        const trimmedQuery = query.trim();

        if (!/^(SELECT|WITH)\b/i.test(trimmedQuery)) {
          return ERRORS.FORBIDDEN(
            'Query must be a read-only SELECT or WITH statement'
          );
        }

        try {
          const rows = await runReadOnlyQuery(userId, trimmedQuery);
          return formatSuccess(
            {
              query: trimmedQuery,
              rows,
              row_count: rows.length,
            },
            'Execute Read-Only SQL'
          );
        } catch (error) {
          return devSqlError('executeReadOnlySql', error);
        }
      },
    }),
  };
}
