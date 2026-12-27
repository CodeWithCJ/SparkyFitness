import { getClient } from '../db/poolManager.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';
import { CUSTOM_REPORT_MAX_REPORTS } from '@workspace/shared';
import type {
  CustomReportResponse,
  SaveCustomReportBody,
} from '@workspace/shared';

const COLUMNS = 'id, user_id, name, config, created_at, updated_at';
export const CUSTOM_REPORT_NAME_INDEX = 'idx_custom_reports_user_name';

/** Another of the person's reports already has this name (compared without regard to case). */
export class CustomReportNameTakenError extends Error {
  constructor() {
    super('A report with that name already exists');
  }
}

/** The person has saved as many reports as are allowed. */
export class CustomReportLimitError extends Error {
  constructor() {
    super(`You can save up to ${CUSTOM_REPORT_MAX_REPORTS} reports`);
  }
}

function toIso(value: unknown): string {
  return new Date(value as string | Date).toISOString();
}

function mapRow(row: Record<string, unknown>): CustomReportResponse {
  return {
    id: String(row.id),
    name: String(row.name),
    config: row.config as CustomReportResponse['config'],
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export async function listCustomReports(
  userId: string,
  authenticatedUserId?: string
): Promise<CustomReportResponse[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT ${COLUMNS} FROM custom_reports WHERE user_id = $1
       ORDER BY lower(name), created_at`,
      [userId]
    );
    return result.rows.map(mapRow);
  } finally {
    client.release();
  }
}

/** Saves a new report unless the person is at the limit or already has one of that name. */
export async function createCustomReport(
  userId: string,
  data: SaveCustomReportBody,
  authenticatedUserId?: string
): Promise<CustomReportResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    // One person's creates run one at a time. Without this two requests can both count 49
    // reports before either insert commits and the person ends up with 51.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `custom_reports:${userId}`,
    ]);
    const result = await client.query(
      `INSERT INTO custom_reports (user_id, name, config)
       SELECT $1, $2, $3::jsonb
       WHERE (SELECT count(*) FROM custom_reports WHERE user_id = $1) < $4
       RETURNING ${COLUMNS}`,
      [
        userId,
        data.name,
        JSON.stringify(data.config),
        CUSTOM_REPORT_MAX_REPORTS,
      ]
    );
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      throw new CustomReportLimitError();
    }
    await client.query('COMMIT');
    return mapRow(result.rows[0]);
  } catch (error) {
    if (!(error instanceof CustomReportLimitError)) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    if (isUniqueViolationOn(error, CUSTOM_REPORT_NAME_INDEX)) {
      throw new CustomReportNameTakenError();
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Replaces a report's name and definition; null when the person has no such report. An
 * app from before medication markers sends no `medicationIds`, so an omitted key keeps
 * the stored ones; an empty list clears them.
 */
export async function updateCustomReport(
  userId: string,
  id: string,
  data: SaveCustomReportBody,
  authenticatedUserId?: string
): Promise<CustomReportResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `UPDATE custom_reports
       SET name = $3,
           config = CASE
             WHEN $4::jsonb ? 'medicationIds' OR NOT config ? 'medicationIds'
               THEN $4::jsonb
             ELSE $4::jsonb
               || jsonb_build_object('medicationIds', config->'medicationIds')
           END,
           updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING ${COLUMNS}`,
      [id, userId, data.name, JSON.stringify(data.config)]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  } catch (error) {
    if (isUniqueViolationOn(error, CUSTOM_REPORT_NAME_INDEX)) {
      throw new CustomReportNameTakenError();
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteCustomReport(
  userId: string,
  id: string,
  authenticatedUserId?: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'DELETE FROM custom_reports WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    return result.rowCount !== null && result.rowCount > 0;
  } finally {
    client.release();
  }
}
