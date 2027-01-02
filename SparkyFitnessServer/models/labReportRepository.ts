import {
  withClient,
  withTransaction,
  type TransactionClient,
} from '../db/clientScope.js';
import type {
  LabReportDetail,
  LabReportListQuery,
  LabReportSummary,
  UpdateLabReportBody,
} from '@workspace/shared';
import { UnknownLabMarkerError, ValidationError } from '../utils/errors.js';
import {
  checkLabReportRevision,
  insertResult,
  loadAliasLookups,
  retireLabReports,
  updatedReferenceBounds,
  mapRowToReport,
  orderedRows,
  reportResults,
  withLabWrite,
} from './labResultRepository.js';

export async function listLabReports(
  userId: string,
  query: LabReportListQuery,
  authenticatedUserId?: string
): Promise<LabReportSummary[]> {
  return withClient(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (client) => {
      const result = await client.query(
        `SELECT p.*, preview.* FROM (
         SELECT * FROM lab_reports h WHERE h.user_id=$1 AND NOT h.retired
           AND EXISTS(SELECT 1 FROM lab_results r WHERE r.report_id=h.id AND r.user_id=h.user_id)
         ORDER BY h.collected_on DESC NULLS LAST,h.collected_time DESC NULLS LAST,date_trunc('milliseconds',h.created_at) DESC,h.id DESC
         LIMIT $2 OFFSET $3
       ) p CROSS JOIN LATERAL (
         SELECT count(*)::int AS result_count,
           (array_agg(COALESCE(r.marker_key,r.custom_marker_id::text)
             ORDER BY r.report_position NULLS LAST,r.created_at,r.id))[1:3] AS marker_ids
         FROM lab_results r WHERE r.report_id=p.id AND r.user_id=p.user_id
       ) preview
       ORDER BY p.collected_on DESC NULLS LAST,p.collected_time DESC NULLS LAST,date_trunc('milliseconds',p.created_at) DESC,p.id DESC`,
        [userId, query.limit, query.offset]
      );
      return result.rows.map((row) => ({
        ...mapRowToReport(row),
        result_count: row.result_count,
        marker_ids: row.marker_ids,
      }));
    }
  );
}

export async function getLabReport(
  userId: string,
  id: string,
  authenticatedUserId?: string
): Promise<LabReportDetail | null> {
  return withTransaction(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (client) => {
      // Read the header and results in one snapshot, even for read-only delegates.
      await client.query(
        'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY'
      );
      const { rows } = await client.query(
        'SELECT * FROM lab_reports WHERE user_id=$1 AND id=$2 AND NOT retired',
        [userId, id]
      );
      const results = rows[0] ? await reportResults(client, userId, id) : [];
      return results.length
        ? { report: mapRowToReport(rows[0]), results }
        : null;
    }
  );
}

async function lockReport(
  client: TransactionClient,
  userId: string,
  id: string,
  revision: number
) {
  const { rows } = await client.query(
    `SELECT p.* FROM lab_reports p WHERE p.user_id=$1 AND p.id=$2 AND NOT p.retired
       AND EXISTS (SELECT 1 FROM lab_results r WHERE r.user_id=$1 AND r.report_id=p.id)
       FOR UPDATE`,
    [userId, id]
  );
  if (!rows[0]) return null;
  const report = mapRowToReport(rows[0]);
  checkLabReportRevision(report.revision, revision);
  return report;
}

export function deleteLabReport(
  userId: string,
  id: string,
  revision: number,
  authenticatedUserId?: string
) {
  return withLabWrite(userId, authenticatedUserId, async (client) => {
    if (!(await lockReport(client, userId, id, revision))) return false;
    // Keep the custom marker library intact on individual report deletion.
    await client.query(
      'DELETE FROM lab_results WHERE user_id=$1 AND report_id=$2',
      [userId, id]
    );
    await retireLabReports(client, userId, [id]);
    return true;
  });
}

export function updateLabReport(
  userId: string,
  id: string,
  data: UpdateLabReportBody,
  authenticatedUserId?: string
): Promise<LabReportDetail | null> {
  return withLabWrite(userId, authenticatedUserId, async (client, actor) => {
    const previous = await lockReport(client, userId, id, data.revision);
    if (!previous) return null;
    const existing = await reportResults(client, userId, id);
    if (!existing.length) return null;
    const byId = new Map(existing.map((result) => [result.id, result]));
    const day = data.entry_date ?? previous.collected_on;
    const lab = data.lab_name === undefined ? previous.lab_name : data.lab_name;
    const time =
      data.collected_time === undefined
        ? previous.collected_time
        : data.collected_time;
    const kept: string[] = [];
    for (const row of data.results) {
      if (!row.id) continue;
      const old = byId.get(row.id.toLowerCase());
      if (
        !old ||
        old.marker_key !== (row.marker_key ?? null) ||
        old.custom_marker_id !== (row.custom_marker_id?.toLowerCase() ?? null)
      ) {
        throw new ValidationError(
          'Retained results must belong to this report and keep their original marker'
        );
      }
      kept.push(old.id);
    }
    const removed = await client.query(
      'DELETE FROM lab_results WHERE user_id=$1 AND report_id=$2 AND NOT(id=ANY($3::uuid[]))',
      [userId, id, kept]
    );
    if (removed.rowCount !== existing.length - kept.length)
      throw new Error('Incomplete report removal');
    // Resolve every implicit addition against the same set of merge aliases.
    const aliases = data.results.some(
      (row) => !row.id && !row.custom_marker_id && !row.explicit_marker
    )
      ? await loadAliasLookups(client, userId)
      : [];
    for (const { row, position } of orderedRows(data.results)) {
      if (row.id) {
        // Some older imports have individual date/lab corrections. Leave each
        // one in place unless the corresponding header field actually changed.
        const old = byId.get(row.id.toLowerCase());
        if (!old) throw new ValidationError('Unknown report row');
        // A retained number may carry a qualifier such as "<". Omission
        // preserves it for the same number. Explicit null clears it.
        const valueText =
          row.value_text === undefined &&
          row.value_numeric === old.value_numeric
            ? old.value_text
            : (row.value_text ?? null);
        const { low, high } = updatedReferenceBounds(old, row);
        if (low !== null && high !== null && low > high)
          throw new ValidationError('Invalid reference range');
        const updated = await client.query(
          `UPDATE lab_results SET report_position=$4, value_numeric=$5, value_text=$6, unit=$7,
          ref_range_low=$8,ref_range_high=$9,notes=$10,
          entry_date=CASE WHEN $11 THEN $12::date ELSE entry_date END,
          lab_name=CASE WHEN $13 THEN $14 ELSE lab_name END,
          updated_by_user_id=$15,updated_at=NOW(), fasting=$16
          WHERE user_id=$1 AND report_id=$2 AND id=$3`,
          [
            userId,
            id,
            row.id,
            position,
            row.value_numeric ?? null,
            valueText,
            row.unit ?? old.unit,
            low,
            high,
            row.notes === undefined ? old.notes : row.notes,
            day !== previous.collected_on,
            day,
            lab !== previous.lab_name,
            lab,
            actor,
            row.fasting === undefined ? old.fasting : row.fasting,
          ]
        );
        if (updated.rowCount !== 1) throw new Error('Incomplete report update');
      } else {
        if (!day)
          throw new ValidationError(
            'A collection date is required to add results'
          );
        const saved = await insertResult(
          client,
          userId,
          actor,
          {
            ...row,
            unit: row.unit ?? '',
            entry_date: day,
            lab_name: lab,
            source: previous.origin === 'manual' ? 'manual' : 'report',
          },
          {
            id,
            position,
            time,
            createdAt: previous.created_at,
            revision: previous.revision + 1,
            origin: previous.origin,
          },
          aliases
        );
        if (!saved) throw new UnknownLabMarkerError(position);
      }
    }
    const { rows } = await client.query(
      `UPDATE lab_reports SET revision=revision+1,collected_on=$3,lab_name=$4,collected_time=$5,updated_by_user_id=$6,updated_at=NOW()
      WHERE user_id=$1 AND id=$2 RETURNING *`,
      [userId, id, day, lab, time, actor]
    );
    if (!rows[0]) throw new Error('Incomplete report update');
    return {
      report: mapRowToReport(rows[0]),
      results: await reportResults(client, userId, id),
    };
  });
}
