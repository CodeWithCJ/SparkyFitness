import type { PoolClient } from 'pg';
import { labReportOriginSchema } from '@workspace/shared';
import { UnknownLabMarkerError } from '../utils/errors.js';
import {
  withClient,
  withTransaction,
  type TransactionClient,
} from '../db/clientScope.js';
import { getClient } from '../db/poolManager.js';
import {
  LAB_MARKER_PRESETS,
  labMarkerAliasLookups,
  resolveLabMarkerAlias,
  sameLabUnit,
} from '@workspace/shared';
import type {
  CreateLabMarkerBody,
  CreateLabReportBody,
  DeleteLabImportsResponse,
  ImportLabReportBody,
  LabReportDetail,
  ImportLabReportResponse,
  CreateLabResultBody,
  LabMarkerAliasLookup,
  LabMarkerAliasResponse,
  LabMarkerNameResponse,
  LabMarkerRef,
  LabMarkerResponse,
  LabResultListQuery,
  LabResultResponse,
  LabResultSource,
  MergeLabMarkersBody,
  MergeLabMarkersResponse,
  UpdateLabMarkerBody,
  UpdateLabResultBody,
} from '@workspace/shared';

const toIso = (value: unknown): string =>
  new Date(value as string).toISOString();

const toNumberOrNull = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

const toStringOrNull = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

function mapRowToMarker(row: Record<string, unknown>): LabMarkerResponse {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    unit: String(row.unit),
    ref_range_low: toNumberOrNull(row.ref_range_low),
    ref_range_high: toNumberOrNull(row.ref_range_high),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function mapRowToResult(row: Record<string, unknown>): LabResultResponse {
  const entryDate = String(row.entry_date);
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    marker_key: toStringOrNull(row.marker_key),
    custom_marker_id: toStringOrNull(row.custom_marker_id),
    report_id: toStringOrNull(row.report_id),
    ...(row.report_origin === null || row.report_origin === undefined
      ? {}
      : { report_origin: labReportOriginSchema.parse(row.report_origin) }),
    ...(typeof row.report_revision === 'number'
      ? { report_revision: Number(row.report_revision) }
      : {}),
    report_position: toNumberOrNull(row.report_position),
    report_created_at: row.report_created_at
      ? toIso(row.report_created_at)
      : null,
    collected_time: toStringOrNull(row.collected_time)?.slice(0, 5) ?? null,
    entry_date: entryDate.split('T')[0] ?? entryDate,
    value_numeric: toNumberOrNull(row.value_numeric),
    value_text: toStringOrNull(row.value_text),
    unit: String(row.unit),
    ref_range_low: toNumberOrNull(row.ref_range_low),
    ref_range_high: toNumberOrNull(row.ref_range_high),
    lab_name: toStringOrNull(row.lab_name),
    notes: toStringOrNull(row.notes),
    fasting:
      row.fasting === null || row.fasting === undefined
        ? null
        : Boolean(row.fasting),
    source: String(row.source) as LabResultSource,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

/**
 * `SET` clause for a partial update: only the fields the caller sent, so a
 * missing field is kept and an explicit `null` clears it.
 */
function buildUpdate(
  fields: Record<string, unknown>,
  firstParam: number
): { assignments: string; values: unknown[] } {
  const entries = Object.entries(fields).filter(
    ([, value]) => value !== undefined
  );
  return {
    assignments: entries
      .map(([column], index) => `${column} = $${firstParam + index}`)
      .join(', '),
    values: entries.map(([, value]) => value),
  };
}

export async function listLabMarkers(
  userId: string,
  authenticatedUserId?: string
): Promise<LabMarkerResponse[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'SELECT * FROM lab_markers WHERE user_id = $1 ORDER BY lower(name)',
      [userId]
    );
    return result.rows.map(mapRowToMarker);
  } finally {
    client.release();
  }
}

/**
 * A unique-violation error, which the error handler answers with 409: the
 * name is taken by another kind of marker, so no single index catches it.
 */
const nameTakenError = (name: string) =>
  Object.assign(new Error(`A lab marker named "${name}" already exists`), {
    code: '23505',
  });

/**
 * One lock per person for the writes that decide where a marker or name lives:
 * creating or renaming a marker, saving or importing results, and merging.
 * Without it two requests can each pass a name check, or save under a marker a
 * merge is moving away, before either commits. It is released at commit.
 */
async function lockLabMarkers(
  client: TransactionClient,
  userId: string
): Promise<void> {
  if (client.getTransactionStatus() !== 'T') {
    throw new Error('Lab marker locks require an active transaction');
  }
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `lab-markers:${userId}`,
  ]);
}

/** Serialize the name check with built-in renames through the caller's commit. */
async function lockAndCheckCustomMarkerName(
  client: TransactionClient,
  userId: string,
  name: string
): Promise<void> {
  await lockLabMarkers(client, userId);
  const taken = await client.query(
    'SELECT 1 FROM lab_marker_names WHERE user_id = $1 AND lower(display_name) = lower($2)',
    [userId, name]
  );
  if (taken.rowCount) throw nameTakenError(name);
}

export async function createLabMarker(
  userId: string,
  data: CreateLabMarkerBody,
  authenticatedUserId?: string
): Promise<LabMarkerResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    await lockAndCheckCustomMarkerName(client, userId, data.name);
    const result = await client.query(
      `INSERT INTO lab_markers (
        user_id, name, unit, ref_range_low, ref_range_high,
        created_by_user_id, updated_by_user_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $6)
      RETURNING *`,
      [
        userId,
        data.name,
        data.unit,
        data.ref_range_low ?? null,
        data.ref_range_high ?? null,
        authenticatedUserId ?? userId,
      ]
    );
    await dropNameAlias(client, userId, data.name);
    await client.query('COMMIT');
    return mapRowToMarker(result.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function updateLabMarker(
  userId: string,
  markerId: string,
  data: UpdateLabMarkerBody,
  authenticatedUserId?: string
): Promise<LabMarkerResponse | null> {
  const context = { targetUserId: userId, actorUserId: authenticatedUserId };
  return withTransaction(context, async (client) => {
    const { assignments, values } = buildUpdate(
      {
        name: data.name,
        unit: data.unit,
        ref_range_low: data.ref_range_low,
        ref_range_high: data.ref_range_high,
      },
      4
    );
    if (data.name !== undefined) {
      await lockAndCheckCustomMarkerName(client, userId, data.name);
    }
    const result = await client.query(
      `UPDATE lab_markers
       SET ${assignments ? `${assignments}, ` : ''}updated_by_user_id = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [markerId, userId, authenticatedUserId ?? userId, ...values]
    );
    if (result.rows[0] && data.name !== undefined) {
      await dropNameAlias(client, userId, data.name);
    }
    return result.rows[0] ? mapRowToMarker(result.rows[0]) : null;
  });
}

// The marker lock must precede report and row locks, including on bulk writes.
export async function withLabWrite<T>(
  userId: string,
  authenticatedUserId: string | undefined,
  work: (client: TransactionClient, actor: string) => Promise<T>
): Promise<T> {
  const context = { targetUserId: userId, actorUserId: authenticatedUserId };
  // Roll back provisional parent revisions when a result is missing.
  const missing = new Error('Missing lab write target');
  let result: T;
  try {
    return await withTransaction(context, async (client) => {
      await lockLabMarkers(client, userId);
      result = await work(client, authenticatedUserId ?? userId);
      if (result === null || result === false) throw missing;
      return result;
    });
  } catch (error) {
    if (error === missing) return result!;
    throw error;
  }
}

export function checkLabReportRevision(
  current: number | undefined,
  expected: number
) {
  if (current !== expected) {
    throw Object.assign(
      new Error('Lab report has changed. Reload it before saving.'),
      { status: 409 }
    );
  }
}

// Always lock parents first, in the same order as import deletion. Every
// change made outside the report editor invalidates open report drafts.
async function reviseParents(
  client: TransactionClient,
  userId: string,
  actor: string,
  field: 'id' | 'custom_marker_id' | 'marker_key',
  value: string,
  expectedRevision?: number
) {
  const changed = await client.query<{ id: string; previous_revision: number }>(
    `WITH affected AS MATERIALIZED (
     SELECT p.id, p.revision FROM lab_reports p WHERE p.user_id=$1
       AND EXISTS(SELECT 1 FROM lab_results r WHERE r.report_id=p.id AND r.user_id=$1 AND r.${field}=$2)
     ORDER BY p.id FOR UPDATE
    )
    UPDATE lab_reports p SET revision=p.revision+1, updated_at=NOW(), updated_by_user_id=$3
    FROM affected WHERE p.id=affected.id AND p.user_id=$1
    RETURNING p.id, affected.revision AS previous_revision`,
    [userId, value, actor]
  );
  // Only an individual edit supplies this precondition. Throwing rolls
  // back the provisional increment, including when the result vanished.
  if (expectedRevision !== undefined) {
    checkLabReportRevision(
      changed.rows[0]?.previous_revision,
      expectedRevision
    );
  }
  return changed.rows.map(({ id }) => id);
}

// Deleting the last row must have the same privacy and retry semantics as
// deleting the report directly. reviseParents already locked these headers.
async function retireEmptyReports(
  client: TransactionClient,
  userId: string,
  ids: string[]
) {
  if (!ids.length) return;
  const empty = await client.query<{ id: string }>(
    `SELECT p.id FROM lab_reports p WHERE p.user_id=$1 AND p.id=ANY($2::uuid[]) AND NOT p.retired
  AND NOT EXISTS (SELECT 1 FROM lab_results r WHERE r.user_id=$1 AND r.report_id=p.id)`,
    [userId, ids]
  );
  if (empty.rows.length)
    await retireLabReports(
      client,
      userId,
      empty.rows.map(({ id }) => id)
    );
}
/** Deleting a marker also deletes its results (ON DELETE CASCADE). */
export function deleteLabMarker(
  userId: string,
  markerId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  return withLabWrite(userId, authenticatedUserId, async (client, actor) => {
    const parents = await reviseParents(
      client,
      userId,
      actor,
      'custom_marker_id',
      markerId
    );
    const result = await client.query(
      'DELETE FROM lab_markers WHERE id=$1 AND user_id=$2',
      [markerId, userId]
    );
    await retireEmptyReports(client, userId, parents);
    return (result.rowCount ?? 0) > 0;
  });
}

// Known collection times sort ahead of date-only entries. PostgreSQL now()
// is constant inside a transaction, so repeated markers need a row position.
const resultColumns =
  'r.*, p.collected_time, p.created_at AS report_created_at, p.revision AS report_revision, p.origin AS report_origin';
const resultFrom = `FROM lab_results r
  LEFT JOIN lab_reports p ON p.id = r.report_id AND p.user_id = r.user_id`;
const resultOrder = `r.entry_date DESC, p.collected_time DESC NULLS LAST,
  date_trunc('milliseconds', COALESCE(p.created_at,r.created_at)) DESC,
  COALESCE(p.id,r.id) DESC, r.report_position DESC NULLS LAST, r.id DESC`;

export async function listLabResults(
  userId: string,
  query: LabResultListQuery,
  authenticatedUserId?: string
): Promise<LabResultResponse[]> {
  return queryLabResults(userId, query, authenticatedUserId, mapRowToResult);
}

// Only the importer needs to distinguish legacy rows. Keep source keys
// and their presence out of public result payloads.
export function listClinicalImportCandidates(
  userId: string,
  query: LabResultListQuery,
  authenticatedUserId: string
) {
  return queryLabResults(userId, query, authenticatedUserId, (row) => ({
    ...mapRowToResult(row),
    hasClinicalSource: typeof row.clinical_source_key === 'string',
  }));
}

async function queryLabResults<T>(
  userId: string,
  query: LabResultListQuery,
  authenticatedUserId: string | undefined,
  mapRow: (row: Record<string, unknown>) => T
): Promise<T[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const conditions = ['r.user_id = $1'];
    const params: unknown[] = [userId];
    const add = (condition: string, value: unknown) => {
      params.push(value);
      conditions.push(condition.replace('?', `$${params.length}`));
    };
    if (query.markerKey) add('marker_key = ?', query.markerKey);
    if (query.markerId) add('custom_marker_id = ?', query.markerId);
    if (query.startDate) add('entry_date >= ?', query.startDate);
    if (query.endDate) add('entry_date <= ?', query.endDate);
    params.push(query.limit);
    const result = await client.query(
      `SELECT ${resultColumns} ${resultFrom}
       WHERE ${conditions.join(' AND ')}
       ORDER BY ${resultOrder}
       LIMIT $${params.length}`,
      params
    );
    return result.rows.map(mapRow);
  } finally {
    client.release();
  }
}

/** The most recent result of every marker the user has results for. */
export async function listLatestLabResults(
  userId: string,
  authenticatedUserId?: string
): Promise<LabResultResponse[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `WITH history AS (
         SELECT ${resultColumns},
                COALESCE(marker_key, custom_marker_id::text) AS marker,
                row_number() OVER (ORDER BY ${resultOrder}) AS recency,
                CASE WHEN r.value_numeric IS NOT NULL AND r.unit ~ '[^[:space:]]'
                     THEN btrim(r.unit) END AS numeric_unit
         ${resultFrom}
         WHERE r.user_id = $1
       )
       SELECT DISTINCT ON (marker) *,
              bool_or(unit ~ '[^[:space:]]') OVER (PARTITION BY marker) AS has_unit_history,
              first_value(numeric_unit) OVER (
                PARTITION BY marker ORDER BY numeric_unit IS NULL, recency
              ) AS latest_numeric_unit
       FROM history
       ORDER BY marker, recency`,
      [userId]
    );
    return result.rows.map((row: Record<string, unknown>) => ({
      ...mapRowToResult(row),
      latest_numeric_unit: toStringOrNull(row.latest_numeric_unit),
      has_unit_history: row.has_unit_history === true,
    }));
  } finally {
    client.release();
  }
}

export async function getLabResultById(
  userId: string,
  resultId: string,
  authenticatedUserId?: string
): Promise<LabResultResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT ${resultColumns} ${resultFrom} WHERE r.id = $1 AND r.user_id = $2`,
      [resultId, userId]
    );
    return result.rows[0] ? mapRowToResult(result.rows[0]) : null;
  } finally {
    client.release();
  }
}

type QueryClient = TransactionClient;

/**
 * The id of the user's marker with this name (any case), creating it with the
 * given unit and range when there is none. Two saves racing to create the same
 * name both end up with the one marker the unique index allowed.
 */
async function findOrCreateMarker(
  client: QueryClient,
  userId: string,
  marker: {
    name: string;
    unit: string;
    ref_range_low: number | null;
    ref_range_high: number | null;
  },
  actor: string
): Promise<string> {
  // A marker found by name can be deleted by another request before it is
  // read back; the next round then creates it, so a few rounds always settle.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const created = await client.query(
      `INSERT INTO lab_markers (
        user_id, name, unit, ref_range_low, ref_range_high,
        created_by_user_id, updated_by_user_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $6)
      ON CONFLICT (user_id, lower(name)) DO NOTHING
      RETURNING id`,
      [
        userId,
        marker.name,
        marker.unit,
        marker.ref_range_low,
        marker.ref_range_high,
        actor,
      ]
    );
    if (created.rows[0]) return String(created.rows[0].id);
    // A rename changes the expression index on lower(name). A key-share
    // lock alone would let a repeated name resolve to two IDs in one save.
    const found = await client.query(
      'SELECT id FROM lab_markers WHERE user_id = $1 AND lower(name) = lower($2) FOR SHARE',
      [userId, marker.name]
    );
    if (found.rows[0]) return String(found.rows[0].id);
  }
  throw new Error(`Could not find or create the lab marker "${marker.name}"`);
}

export async function insertResult(
  client: TransactionClient,
  userId: string,
  actor: string,
  data: CreateLabResultBody & { explicit_marker?: boolean },
  group?: {
    id: string;
    position: number;
    time: string | null;
    createdAt: string;
    revision: number;
    origin: LabReportDetail['report']['origin'];
    clinicalSourceKey?: string;
    timestampSourceKey?: string;
  },
  aliases?: readonly LabMarkerAliasLookup[]
): Promise<LabResultResponse | null> {
  const alias =
    data.custom_marker_id || data.explicit_marker
      ? null
      : resolveLabMarkerAlias(
          aliases ?? (await loadAliasLookups(client, userId)),
          data.custom_marker_name,
          data.marker_key
        );
  const markerKey = alias ? alias.marker_key : data.marker_key;
  let customMarkerId = alias?.custom_marker_id ?? data.custom_marker_id ?? null;
  if (customMarkerId) {
    const owned = await client.query(
      'SELECT 1 FROM lab_markers WHERE id = $1 AND user_id = $2 FOR KEY SHARE',
      [customMarkerId, userId]
    );
    if (owned.rowCount === 0) {
      return null;
    }
  } else if (!alias && data.custom_marker_name) {
    // An explicit choice can bypass merge aliases, but cannot claim a
    // name that the user has reserved for a built-in marker.
    if (data.explicit_marker)
      await lockAndCheckCustomMarkerName(
        client,
        userId,
        data.custom_marker_name
      );
    // Created with the result, so a failed save leaves no empty marker.
    customMarkerId = await findOrCreateMarker(
      client,
      userId,
      {
        name: data.custom_marker_name,
        unit: data.unit,
        ref_range_low: data.ref_range_low ?? null,
        ref_range_high: data.ref_range_high ?? null,
      },
      actor
    );
  }
  const result = await client.query(
    `INSERT INTO lab_results (
        user_id, marker_key, custom_marker_id, entry_date, value_numeric,
        value_text, unit, ref_range_low, ref_range_high, lab_name, notes,
        source, created_by_user_id, updated_by_user_id, report_id, report_position, fasting, clinical_source_key, clinical_timestamp_key
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10, $11,
        $12, $13, $13, $14, $15, $16, $17, $18
      )
      RETURNING *`,
    [
      userId,
      markerKey ?? null,
      customMarkerId,
      data.entry_date,
      data.value_numeric ?? null,
      data.value_text ?? null,
      data.unit,
      data.ref_range_low ?? null,
      data.ref_range_high ?? null,
      data.lab_name ?? null,
      data.notes ?? null,
      data.source,
      actor,
      group?.id ?? null,
      group?.position ?? null,
      data.fasting ?? null,
      group?.clinicalSourceKey ?? null,
      group?.timestampSourceKey ?? null,
    ]
  );

  return mapRowToResult({
    ...result.rows[0],
    collected_time: group?.time,
    report_created_at: group?.createdAt,
    report_revision: group?.revision,
    report_origin: group?.origin,
  });
}

/**
 * Null when `custom_marker_id` is not one of this user's markers, so a result
 * can never point at another person's marker.
 */
export async function createLabResult(
  userId: string,
  data: CreateLabResultBody,
  authenticatedUserId?: string
): Promise<LabResultResponse | null> {
  return withLabWrite(userId, authenticatedUserId, (client, actor) =>
    insertResult(client, userId, actor, data)
  );
}

/** Omitted reference bounds are meaningful only in the recorded unit. */
export function updatedReferenceBounds(
  old: Pick<
    LabResultResponse,
    'unit' | 'marker_key' | 'ref_range_low' | 'ref_range_high'
  >,
  change: Pick<
    UpdateLabResultBody,
    'unit' | 'ref_range_low' | 'ref_range_high'
  > & {
    marker_key?: string | null;
    custom_marker_id?: string | null;
  }
) {
  // Equivalence can depend on the marker (e.g. sodium vs magnesium).
  const destination = change.custom_marker_id
    ? null
    : (change.marker_key ?? old.marker_key);
  const keep =
    change.unit === undefined ||
    (sameLabUnit(change.unit, old.unit, old.marker_key) &&
      sameLabUnit(change.unit, old.unit, destination));
  return {
    low:
      change.ref_range_low === undefined
        ? keep
          ? old.ref_range_low
          : null
        : change.ref_range_low,
    high:
      change.ref_range_high === undefined
        ? keep
          ? old.ref_range_high
          : null
        : change.ref_range_high,
  };
}

/**
 * Null when the result is not found, or when `custom_marker_id` (moving the
 * result to one of the user's own markers) is not one of this user's markers.
 */
export async function updateLabResult(
  userId: string,
  resultId: string,
  data: UpdateLabResultBody,
  authenticatedUserId?: string
): Promise<LabResultResponse | null> {
  return withLabWrite(userId, authenticatedUserId, async (client, actor) => {
    await reviseParents(
      client,
      userId,
      actor,
      'id',
      resultId,
      data.report_revision
    );
    // Existing clients can send unchanged metadata with value-only edits.
    // Imports can have per-result corrections. Manual reports share the header.
    const existing = await client.query(
      `SELECT ${resultColumns},r.entry_date::text ${resultFrom}
       WHERE r.id = $1 AND r.user_id = $2 FOR UPDATE OF r`,
      [resultId, userId]
    );
    if (!existing.rows[0]) return null;
    const row = mapRowToResult(existing.rows[0]);
    const sharedCollection = row.report_origin === 'manual';
    if (
      sharedCollection &&
      ((data.entry_date !== undefined && data.entry_date !== row.entry_date) ||
        (data.lab_name !== undefined &&
          (data.lab_name || null) !== (row.lab_name || null)))
    ) {
      throw Object.assign(
        new Error('Change collection details on the whole report'),
        { status: 409 }
      );
    }
    if (data.custom_marker_id !== undefined) {
      const owned = await client.query(
        'SELECT 1 FROM lab_markers WHERE id = $1 AND user_id = $2',
        [data.custom_marker_id, userId]
      );
      if (owned.rowCount === 0) {
        return null;
      }
    }
    // Moving a result sets one side of the marker and clears the other.
    const marker =
      data.marker_key !== undefined
        ? { marker_key: data.marker_key, custom_marker_id: null }
        : data.custom_marker_id !== undefined
          ? { marker_key: null, custom_marker_id: data.custom_marker_id }
          : {};
    const bounds = updatedReferenceBounds(row, data);
    const { assignments, values } = buildUpdate(
      {
        ...marker,
        entry_date: sharedCollection ? undefined : data.entry_date,
        value_numeric: data.value_numeric,
        value_text: data.value_text,
        unit: data.unit,
        ref_range_low: bounds.low,
        ref_range_high: bounds.high,
        lab_name: sharedCollection ? undefined : data.lab_name,
        notes: data.notes,
        fasting: data.fasting,
      },
      4
    );
    const result = await client.query(
      `UPDATE lab_results
       SET ${assignments ? `${assignments}, ` : ''}updated_by_user_id = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [resultId, userId, authenticatedUserId ?? userId, ...values]
    );
    // A result moved back to a built-in marker that was merged away: that
    // marker is in use again, so it stops being an alias of the other one.
    if (result.rows[0] && data.marker_key) {
      await dropKeyAlias(client, userId, data.marker_key);
    }
    return result.rows[0]
      ? mapRowToResult({
          ...result.rows[0],
          collected_time: row.collected_time,
          report_created_at: row.report_created_at,
          report_revision: row.report_revision,
          report_origin: row.report_origin,
        })
      : null;
  });
}

export function deleteLabResult(
  userId: string,
  resultId: string,
  authenticatedUserId?: string
) {
  return withLabWrite(userId, authenticatedUserId, async (client, actor) => {
    const parents = await reviseParents(client, userId, actor, 'id', resultId);
    const result = await client.query(
      'DELETE FROM lab_results WHERE id=$1 AND user_id=$2',
      [resultId, userId]
    );
    await retireEmptyReports(client, userId, parents);
    return (result.rowCount ?? 0) > 0;
  });
}

export function mapRowToReport(
  row: Record<string, unknown>
): LabReportDetail['report'] {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    lab_name: toStringOrNull(row.lab_name),
    collected_time: toStringOrNull(row.collected_time)?.slice(0, 5) ?? null,
    origin: labReportOriginSchema.parse(row.origin),
    revision: Number(row.revision),
    collected_on: toStringOrNull(row.collected_on)?.split('T')[0] ?? null,
    created_at: toIso(row.created_at),
  };
}

export async function reportResults(
  client: TransactionClient,
  userId: string,
  reportId: string
) {
  const rows = await client.query(
    `SELECT ${resultColumns} ${resultFrom} WHERE r.user_id=$1 AND r.report_id=$2
         ORDER BY r.report_position NULLS LAST,r.created_at,r.id`,
    [userId, reportId]
  );
  return rows.rows.map(mapRowToResult);
}

export function orderedRows<
  T extends {
    custom_marker_id?: string | null;
    custom_marker_name?: string | null;
  },
>(rows: T[]) {
  // Consistent marker lock order across overlapping batches, while keeping
  // the original position of every row in storage and the response.
  return rows
    .map((row, position) => ({
      row,
      position,
      key: row.custom_marker_id ?? row.custom_marker_name?.toLowerCase() ?? '',
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

type ReportInput = Omit<CreateLabReportBody, 'client_request_id'> & {
  client_request_id?: string | null;
};

/** Before per-preview request IDs, the file key itself was the retry key. */
export async function existingClinicalRequestIds(
  userId: string,
  keys: string[],
  authenticatedUserId?: string
): Promise<Set<string>> {
  return withClient(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (client) => {
      const { rows } = await client.query<{ client_request_id: string }>(
        `SELECT p.client_request_id FROM lab_reports p
       WHERE p.user_id=$1 AND p.origin='imported' AND NOT p.retired
         AND p.client_request_id=ANY($2::uuid[])
         AND NOT EXISTS (SELECT 1 FROM lab_results r WHERE r.user_id=$1
           AND r.report_id=p.id AND r.clinical_source_key IS NOT NULL)`,
        [userId, keys]
      );
      return new Set(rows.map((row) => row.client_request_id));
    }
  );
}

type ClinicalBatch = Omit<CreateLabReportBody, 'results'> & {
  results: (CreateLabReportBody['results'][number] & {
    clinicalSourceKey: string;
    timestampSourceKey?: string;
  })[];
};

// The same owner lock protects the source lookup, any new rows and the
// request receipt. A second preview may have saved some rows since parsing.
export function importClinicalLabBatch(
  userId: string,
  data: ClinicalBatch,
  authenticatedUserId?: string
): Promise<{ imported: number; reportId?: string }> {
  return withLabWrite(userId, authenticatedUserId, async (client, actor) => {
    let results = data.results;
    if (results.length) {
      // Older clients send a timestamp-only key. Check it against both
      // stored forms, but never match two identified rows by timestamp.
      const keys = results.map((row) => row.clinicalSourceKey);
      const timestampOnly: string[] = [];
      for (const row of results) {
        if (row.timestampSourceKey) keys.push(row.timestampSourceKey);
        else timestampOnly.push(row.clinicalSourceKey);
      }
      const existing = await client.query<{
        clinical_source_key: string;
        clinical_timestamp_key: string | null;
      }>(
        `SELECT clinical_source_key, clinical_timestamp_key FROM lab_results
         WHERE user_id=$1 AND (clinical_source_key=ANY($2::uuid[])
           OR clinical_timestamp_key=ANY($3::uuid[]))`,
        [userId, keys, timestampOnly]
      );
      const seen = new Set(existing.rows.map((row) => row.clinical_source_key));
      const timestamps = new Set(
        existing.rows.map((row) => row.clinical_timestamp_key)
      );
      results = results.filter(({ clinicalSourceKey, timestampSourceKey }) => {
        if (seen.has(clinicalSourceKey)) return false;
        if (
          timestampSourceKey
            ? seen.has(timestampSourceKey)
            : timestamps.has(clinicalSourceKey)
        )
          return false;
        seen.add(clinicalSourceKey);
        return true;
      });
    }
    if (!results.length) {
      // Even a no-op succeeded. Retrying it after deletion must not create
      // a new report. The winning request may already own this key.
      await client.query(
        `INSERT INTO lab_reports (user_id, origin, client_request_id, retired)
         VALUES ($1, 'imported', $2, true)
         ON CONFLICT (user_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING`,
        [userId, data.client_request_id]
      );
      return { imported: 0 };
    }
    const saved = await writeReport(
      client,
      userId,
      actor,
      { ...data, results },
      'imported'
    );
    return saved.replayed
      ? { imported: 0 }
      : { imported: saved.results.length, reportId: saved.report.id };
  });
}

export async function importLabReport(
  userId: string,
  data: ImportLabReportBody,
  authenticatedUserId?: string
): Promise<ImportLabReportResponse> {
  const grouped = {
    ...data,
    results: data.results.map(({ marker_name, ...row }) => ({
      ...row,
      custom_marker_name: marker_name,
      fasting: row.fasting === undefined ? data.fasting : row.fasting,
    })),
  };
  const saved = await saveReport(
    userId,
    grouped,
    'imported',
    authenticatedUserId
  );
  return { report: saved.report, results: saved.results };
}

export function createLabReport(
  userId: string,
  data: CreateLabReportBody,
  authenticatedUserId?: string
) {
  return saveReport(userId, data, 'manual', authenticatedUserId);
}

async function saveReport(
  userId: string,
  data: ReportInput,
  origin: 'manual' | 'imported',
  authenticatedUserId?: string
) {
  return withLabWrite(userId, authenticatedUserId, (client, actor) =>
    writeReport(client, userId, actor, data, origin)
  );
}

async function writeReport(
  client: TransactionClient,
  userId: string,
  actor: string,
  data: Omit<ReportInput, 'results'> & {
    results: (ReportInput['results'][number] & {
      clinicalSourceKey?: string;
      timestampSourceKey?: string;
    })[];
  },
  origin: 'manual' | 'imported'
): Promise<ImportLabReportResponse & { replayed: boolean }> {
  const inserted = await client.query(
    `INSERT INTO lab_reports (user_id,lab_name,collected_on,client_request_id,created_by_user_id,updated_by_user_id,origin,collected_time)
  VALUES ($1,$2,$3,$4,$5,$5,$6,$7)
  ON CONFLICT DO NOTHING
  RETURNING *`,
    [
      userId,
      data.lab_name ?? null,
      data.entry_date,
      data.client_request_id ?? null,
      actor,
      origin,
      data.collected_time ?? null,
    ]
  );
  if (!inserted.rows[0]) {
    // A key belongs to one operation. Never replay another origin's results.
    const existing = await client.query(
      `SELECT * FROM lab_reports p WHERE p.user_id=$1 AND p.origin=$3 AND NOT p.retired
           AND p.client_request_id=$2
           AND EXISTS (SELECT 1 FROM lab_results r WHERE r.user_id=$1 AND r.report_id=p.id)
         FOR SHARE`,
      [userId, data.client_request_id, origin]
    );
    if (!existing.rows[0])
      throw Object.assign(new Error('Report request key unavailable'), {
        status: 409,
      });
    const report = mapRowToReport(existing.rows[0]);
    return {
      report,
      results: await reportResults(client, userId, report.id),
      replayed: true,
    };
  }
  const report = mapRowToReport(inserted.rows[0]);
  const results: LabResultResponse[] = [];
  const aliases = await loadAliasLookups(client, userId);
  for (const { row, position } of orderedRows(data.results)) {
    const saved = await insertResult(
      client,
      userId,
      actor,
      {
        ...row,
        entry_date: data.entry_date,
        lab_name: data.lab_name,
        source: origin === 'manual' ? 'manual' : 'report',
      },
      {
        id: report.id,
        position,
        time: data.collected_time ?? null,
        createdAt: report.created_at,
        revision: report.revision,
        origin: report.origin,
        clinicalSourceKey: row.clinicalSourceKey,
        timestampSourceKey: row.timestampSourceKey,
      },
      aliases
    );
    if (!saved) throw new UnknownLabMarkerError(position);
    results[position] = saved;
  }
  return { report, results, replayed: false };
}

// Call only with locked report IDs, after removing the results. A keyed
// report stays as a scrubbed retry receipt, including after bulk deletion.
export async function retireLabReports(
  client: TransactionClient,
  userId: string,
  ids: string[]
) {
  const params = [userId, ids];
  const retired = await client.query(
    `UPDATE lab_reports SET retired=true,lab_name=NULL,collected_on=NULL,collected_time=NULL,
       created_by_user_id=NULL,updated_by_user_id=NULL,updated_at=NOW()
     WHERE user_id=$1 AND id=ANY($2::uuid[]) AND NOT retired AND client_request_id IS NOT NULL`,
    params
  );
  const removed = await client.query(
    'DELETE FROM lab_reports WHERE user_id=$1 AND id=ANY($2::uuid[]) AND client_request_id IS NULL',
    params
  );
  if ((retired.rowCount ?? 0) + (removed.rowCount ?? 0) !== ids.length)
    throw new Error('Incomplete report deletion');
}

/**
 * Deletes imported lab reports with the results they saved: all imports of the
 * user, or just `reportId`. A custom marker that the delete leaves with no
 * results is deleted too; a marker the user keeps results in is left alone.
 * Null when `reportId` is not one of the user's imports.
 */
export async function deleteLabReports(
  userId: string,
  reportId: string | null,
  authenticatedUserId?: string
): Promise<DeleteLabImportsResponse | null> {
  return withLabWrite(userId, authenticatedUserId, async (client) => {
    // Serialize bulk deletion with writes spanning multiple custom markers.
    const eligible = await client.query<{ id: string }>(
      `SELECT id FROM lab_reports
       WHERE user_id = $1 AND NOT retired AND origin IN ('imported', 'csv')
         AND ($2::uuid IS NULL OR id = $2)
       ORDER BY id FOR UPDATE`,
      [userId, reportId]
    );
    const ids = eligible.rows.map(({ id }) => id);
    if (ids.length === 0) {
      return reportId === null ? { reports: 0, results: 0, markers: 0 } : null;
    }
    // Lock markers before touching their results, in the same order as
    // cascading marker deletion. Wait for pending FK references to settle.
    await client.query(
      `SELECT id FROM lab_markers WHERE user_id=$1 AND id IN (
         SELECT custom_marker_id FROM lab_results WHERE user_id=$1 AND report_id=ANY($2::uuid[])
       ) ORDER BY id FOR UPDATE`,
      [userId, ids]
    );
    const affected = await client.query<{ custom_marker_id: string | null }>(
      `DELETE FROM lab_results WHERE user_id = $1 AND report_id = ANY($2::uuid[])
       RETURNING custom_marker_id`,
      [userId, ids]
    );
    await retireLabReports(client, userId, ids);

    const markerIds = [
      ...new Set(
        affected.rows.flatMap(({ custom_marker_id: id }) => (id ? [id] : []))
      ),
    ];
    let removedMarkers = 0;
    if (markerIds.length) {
      // A fresh snapshot sees any insert that committed while we waited.
      const emptied = await client.query(
        `DELETE FROM lab_markers m
         WHERE m.user_id = $1 AND m.id = ANY($2::uuid[])
           AND NOT EXISTS (
             SELECT 1 FROM lab_results r WHERE r.custom_marker_id = m.id
           )`,
        [userId, markerIds]
      );
      removedMarkers = emptied.rowCount ?? 0;
    }
    return {
      reports: ids.length,
      results: affected.rowCount ?? 0,
      markers: removedMarkers,
    };
  });
}

/** Deletes every result the user has for one built-in marker. */
export async function deleteResultsForMarkerKey(
  userId: string,
  markerKey: string,
  authenticatedUserId?: string
): Promise<number> {
  return withLabWrite(userId, authenticatedUserId, async (client, actor) => {
    const parents = await reviseParents(
      client,
      userId,
      actor,
      'marker_key',
      markerKey
    );
    const result = await client.query(
      'DELETE FROM lab_results WHERE user_id = $1 AND marker_key = $2',
      [userId, markerKey]
    );
    await retireEmptyReports(client, userId, parents);
    return result.rowCount ?? 0;
  });
}

function mapRowToAlias(row: Record<string, unknown>): LabMarkerAliasResponse {
  return {
    id: String(row.id),
    alias_name: toStringOrNull(row.alias_name),
    alias_marker_key: toStringOrNull(row.alias_marker_key),
    marker_key: toStringOrNull(row.marker_key),
    custom_marker_id: toStringOrNull(row.custom_marker_id),
    created_at: toIso(row.created_at),
  };
}

async function loadAliases(
  client: QueryClient,
  userId: string
): Promise<LabMarkerAliasResponse[]> {
  const result = await client.query(
    'SELECT * FROM lab_marker_aliases WHERE user_id = $1',
    [userId]
  );
  return result.rows.map(mapRowToAlias);
}

function mapRowToName(row: Record<string, unknown>): LabMarkerNameResponse {
  return {
    marker_key: String(row.marker_key),
    display_name: String(row.display_name),
    updated_at: toIso(row.updated_at),
  };
}

async function loadNames(
  client: QueryClient,
  userId: string
): Promise<LabMarkerNameResponse[]> {
  const result = await client.query(
    'SELECT * FROM lab_marker_names WHERE user_id = $1',
    [userId]
  );
  return result.rows.map(mapRowToName);
}

/** The merge aliases, and the names the user gave built-in markers. */
export async function loadAliasLookups(
  client: QueryClient,
  userId: string
): Promise<LabMarkerAliasLookup[]> {
  return labMarkerAliasLookups(
    await loadAliases(client, userId),
    await loadNames(client, userId)
  );
}

/** The user's own names for built-in markers. */
export async function listLabMarkerNames(
  userId: string,
  authenticatedUserId?: string
): Promise<LabMarkerNameResponse[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT * FROM lab_marker_names WHERE user_id = $1
       ORDER BY lower(display_name)`,
      [userId]
    );
    return result.rows.map(mapRowToName);
  } finally {
    client.release();
  }
}

/**
 * Names a built-in marker for this user. A name one of the user's own markers
 * already has is refused (409), as is one another built-in marker has; the
 * name stops being an alias of another marker, as when a marker is renamed.
 */
export async function setLabMarkerName(
  userId: string,
  markerKey: string,
  displayName: string,
  authenticatedUserId?: string
): Promise<LabMarkerNameResponse> {
  const client = await getClient(userId, authenticatedUserId);
  const actor = authenticatedUserId ?? userId;
  try {
    await client.query('BEGIN');
    await lockLabMarkers(client, userId);
    const custom = await client.query(
      'SELECT 1 FROM lab_markers WHERE user_id = $1 AND lower(name) = lower($2)',
      [userId, displayName]
    );
    if (custom.rowCount) throw nameTakenError(displayName);
    const result = await client.query(
      `INSERT INTO lab_marker_names (
         user_id, marker_key, display_name, created_by_user_id, updated_by_user_id
       ) VALUES ($1, $2, $3, $4, $4)
       ON CONFLICT (user_id, marker_key)
         DO UPDATE SET display_name = EXCLUDED.display_name,
           updated_by_user_id = EXCLUDED.updated_by_user_id,
           updated_at = NOW()
       RETURNING *`,
      [userId, markerKey, displayName, actor]
    );
    await dropNameAlias(client, userId, displayName);
    await dropKeyAlias(client, userId, markerKey);
    await client.query('COMMIT');
    return mapRowToName(result.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Goes back to the catalog name. False when the marker had no name of the user's. */
export async function deleteLabMarkerName(
  userId: string,
  markerKey: string,
  authenticatedUserId?: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'DELETE FROM lab_marker_names WHERE user_id = $1 AND marker_key = $2',
      [userId, markerKey]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

/** A built-in marker in use again is no longer merged into another marker. */
async function dropKeyAlias(
  client: QueryClient,
  userId: string,
  markerKey: string
): Promise<void> {
  await client.query(
    'DELETE FROM lab_marker_aliases WHERE user_id = $1 AND alias_marker_key = $2',
    [userId, markerKey]
  );
}

/**
 * A marker now really has this name, so the name is no longer another
 * marker's alias: what the person named on purpose wins.
 */
async function dropNameAlias(
  client: TransactionClient,
  userId: string,
  name: string
): Promise<void> {
  await client.query(
    `DELETE FROM lab_marker_aliases
     WHERE user_id = $1 AND alias_name IS NOT NULL
       AND lower(alias_name) = lower($2)`,
    [userId, name]
  );
}

/** The other names the user's markers have, saved by merges. */
export async function listLabMarkerAliases(
  userId: string,
  authenticatedUserId?: string
): Promise<LabMarkerAliasResponse[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT * FROM lab_marker_aliases WHERE user_id = $1
       ORDER BY lower(COALESCE(alias_name, alias_marker_key))`,
      [userId]
    );
    return result.rows.map(mapRowToAlias);
  } finally {
    client.release();
  }
}

/** Forgets one alias; the results already merged stay where they are. */
export async function deleteLabMarkerAlias(
  userId: string,
  aliasId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'DELETE FROM lab_marker_aliases WHERE id = $1 AND user_id = $2',
      [aliasId, userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

const refKey = (ref: LabMarkerRef): string =>
  ref.marker_key ? `key:${ref.marker_key}` : `id:${ref.custom_marker_id}`;

/**
 * Moves every result of the source markers onto the target, in one
 * transaction. The user's own source markers are deleted, and each source is
 * remembered as an alias of the target (its name, or its built-in key), so a
 * later import of the same name lands on the target. Aliases that pointed at
 * a source now point at the target. Units are not converted: results in
 * another unit are counted in `unit_conflicts`. With `dry_run` nothing
 * changes. Null when a custom marker in the request is not the user's.
 */
export async function mergeLabMarkers(
  userId: string,
  body: MergeLabMarkersBody,
  authenticatedUserId?: string
): Promise<MergeLabMarkersResponse | null> {
  const client: PoolClient = await getClient(userId, authenticatedUserId);
  const actor = authenticatedUserId ?? userId;
  const target = body.target;
  const seen = new Set<string>([refKey(target)]);
  const sources = body.sources.filter((source) => {
    const key = refKey(source);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const sourceKeys = sources
    .map((s) => s.marker_key)
    .filter((key): key is string => typeof key === 'string');
  const sourceIds = sources
    .map((s) => s.custom_marker_id)
    .filter((id): id is string => typeof id === 'string');

  try {
    await client.query('BEGIN');
    await lockLabMarkers(client, userId);
    const customIds = [
      ...sourceIds,
      ...(target.custom_marker_id ? [target.custom_marker_id] : []),
    ];
    const owned = customIds.length
      ? await client.query(
          `SELECT id, name, unit FROM lab_markers
           WHERE user_id = $1 AND id = ANY($2::uuid[])
           FOR UPDATE`,
          [userId, customIds]
        )
      : { rows: [] };
    if (owned.rows.length !== customIds.length) {
      await client.query('ROLLBACK');
      return null;
    }
    const markerById = new Map(
      (owned.rows as Record<string, unknown>[]).map((row) => [
        String(row.id),
        { name: String(row.name), unit: String(row.unit) },
      ])
    );

    const sourcePredicate =
      'user_id = $1 AND (marker_key = ANY($2::text[]) OR custom_marker_id = ANY($3::uuid[]))';
    const targetPredicate =
      'r.user_id = $1 AND r.marker_key IS NOT DISTINCT FROM $2 AND r.custom_marker_id IS NOT DISTINCT FROM $3::uuid';
    const targetParams = [
      userId,
      target.marker_key ?? null,
      target.custom_marker_id ?? null,
    ];

    const moving = await client.query(
      `SELECT entry_date::text AS entry_date, unit FROM lab_results
       WHERE ${sourcePredicate}`,
      [userId, sourceKeys, sourceIds]
    );
    const staying = await client.query(
      `SELECT r.entry_date::text AS entry_date, r.unit ${resultFrom}
       WHERE ${targetPredicate}
       ORDER BY ${resultOrder}`,
      targetParams
    );

    // The target's unit: that of its newest result with one, else its own.
    const targetDefaultUnit = target.marker_key
      ? (LAB_MARKER_PRESETS.find((p) => p.key === target.marker_key)?.unit ??
        '')
      : (markerById.get(target.custom_marker_id as string)?.unit ?? '');
    const targetUnit =
      (staying.rows as { unit: string }[]).find((r) => r.unit.trim() !== '')
        ?.unit ?? targetDefaultUnit;

    const conflicts = new Map<string, number>();
    for (const row of moving.rows as { unit: string }[]) {
      if (row.unit.trim() === '' || targetUnit.trim() === '') continue;
      if (sameLabUnit(row.unit, targetUnit, target.marker_key)) continue;
      conflicts.set(row.unit, (conflicts.get(row.unit) ?? 0) + 1);
    }

    const perDay = new Map<string, number>();
    const movedDays = new Set<string>();
    for (const row of moving.rows as { entry_date: string }[]) {
      perDay.set(row.entry_date, (perDay.get(row.entry_date) ?? 0) + 1);
      movedDays.add(row.entry_date);
    }
    for (const row of staying.rows as { entry_date: string }[]) {
      perDay.set(row.entry_date, (perDay.get(row.entry_date) ?? 0) + 1);
    }

    const summary: MergeLabMarkersResponse = {
      dry_run: body.dry_run,
      moved: moving.rowCount ?? moving.rows.length,
      deleted_markers: sourceIds.length,
      unit_conflicts: [...conflicts.entries()]
        .map(([unit, count]) => ({ unit, count }))
        .sort((a, b) => b.count - a.count),
      same_day: [...perDay.entries()]
        .filter(([day, count]) => count > 1 && movedDays.has(day))
        .map(([entry_date, count]) => ({ entry_date, count }))
        .sort((a, b) => b.entry_date.localeCompare(a.entry_date)),
    };

    if (body.dry_run) {
      await client.query('ROLLBACK');
      return summary;
    }

    const moved = await client.query<{ report_id: string | null }>(
      `UPDATE lab_results
       SET marker_key = $4, custom_marker_id = $5::uuid,
           updated_by_user_id = $6, updated_at = NOW()
       WHERE ${sourcePredicate} RETURNING report_id`,
      [
        userId,
        sourceKeys,
        sourceIds,
        target.marker_key ?? null,
        target.custom_marker_id ?? null,
        actor,
      ]
    );

    // A merge can touch several rows of one report. Invalidate its editor once.
    await client.query(
      `UPDATE lab_reports SET revision = revision + 1, updated_by_user_id = $2, updated_at = NOW()
       WHERE user_id = $1 AND id = ANY($3::uuid[])`,
      [
        userId,
        actor,
        [...new Set(moved.rows.map((row) => row.report_id).filter(Boolean))],
      ]
    );
    // The target is no longer an alias of anything: it is the marker itself.
    if (target.marker_key) {
      await client.query(
        'DELETE FROM lab_marker_aliases WHERE user_id = $1 AND alias_marker_key = $2',
        [userId, target.marker_key]
      );
    } else {
      const targetName = markerById.get(target.custom_marker_id as string)
        ?.name as string;
      await dropNameAlias(client, userId, targetName);
    }

    // Aliases of a source now lead to the target.
    await client.query(
      `UPDATE lab_marker_aliases
       SET marker_key = $4, custom_marker_id = $5::uuid,
           updated_by_user_id = $6, updated_at = NOW()
       WHERE user_id = $1
         AND (marker_key = ANY($2::text[]) OR custom_marker_id = ANY($3::uuid[]))`,
      [
        userId,
        sourceKeys,
        sourceIds,
        target.marker_key ?? null,
        target.custom_marker_id ?? null,
        actor,
      ]
    );

    for (const source of sources) {
      const params = [
        userId,
        source.marker_key ?? null,
        source.custom_marker_id
          ? (markerById.get(source.custom_marker_id)?.name ?? null)
          : null,
        target.marker_key ?? null,
        target.custom_marker_id ?? null,
        actor,
      ];
      if (source.marker_key) {
        await client.query(
          `INSERT INTO lab_marker_aliases (
             user_id, alias_marker_key, alias_name, marker_key,
             custom_marker_id, created_by_user_id, updated_by_user_id
           ) VALUES ($1, $2, $3, $4, $5::uuid, $6, $6)
           ON CONFLICT (user_id, alias_marker_key)
             WHERE alias_marker_key IS NOT NULL
             DO UPDATE SET marker_key = EXCLUDED.marker_key,
               custom_marker_id = EXCLUDED.custom_marker_id,
               updated_by_user_id = EXCLUDED.updated_by_user_id,
               updated_at = NOW()`,
          params
        );
      } else {
        await client.query(
          `INSERT INTO lab_marker_aliases (
             user_id, alias_marker_key, alias_name, marker_key,
             custom_marker_id, created_by_user_id, updated_by_user_id
           ) VALUES ($1, $2, $3, $4, $5::uuid, $6, $6)
           ON CONFLICT (user_id, lower(alias_name))
             WHERE alias_name IS NOT NULL
             DO UPDATE SET marker_key = EXCLUDED.marker_key,
               custom_marker_id = EXCLUDED.custom_marker_id,
               updated_by_user_id = EXCLUDED.updated_by_user_id,
               updated_at = NOW()`,
          params
        );
      }
    }

    // A built-in source the user had named: the name now leads to the target
    // (unless the target is the marker that has it), and the source goes
    // back to its catalog name.
    if (sourceKeys.length) {
      const named = await client.query(
        `DELETE FROM lab_marker_names
         WHERE user_id = $1 AND marker_key = ANY($2::text[])
         RETURNING display_name`,
        [userId, sourceKeys]
      );
      const targetName = target.custom_marker_id
        ? markerById.get(target.custom_marker_id)?.name.toLowerCase()
        : undefined;
      for (const row of named.rows as { display_name: string }[]) {
        if (row.display_name.toLowerCase() === targetName) continue;
        await client.query(
          `INSERT INTO lab_marker_aliases (
             user_id, alias_name, marker_key, custom_marker_id,
             created_by_user_id, updated_by_user_id
           ) VALUES ($1, $2, $3, $4::uuid, $5, $5)
           ON CONFLICT (user_id, lower(alias_name))
             WHERE alias_name IS NOT NULL
             DO UPDATE SET marker_key = EXCLUDED.marker_key,
               custom_marker_id = EXCLUDED.custom_marker_id,
               updated_by_user_id = EXCLUDED.updated_by_user_id,
               updated_at = NOW()`,
          [
            userId,
            row.display_name,
            target.marker_key ?? null,
            target.custom_marker_id ?? null,
            actor,
          ]
        );
      }
    }

    if (sourceIds.length) {
      await client.query(
        'DELETE FROM lab_markers WHERE user_id = $1 AND id = ANY($2::uuid[])',
        [userId, sourceIds]
      );
    }

    await client.query('COMMIT');
    return summary;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
