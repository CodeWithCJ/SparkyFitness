import { getClient } from '../db/poolManager.js';
import { MedicationEntryReferenceError } from '../utils/medicationEntryErrors.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';
import {
  isDuplicateOfSyncedDose,
  isManualDuplicateOfSyncedDose,
  SYNCED_MEDICATION_SOURCE,
  type DoseForDuplicateCheck,
} from '@workspace/shared';
import type {
  CreateMedicationEntryBody,
  UpdateMedicationEntryBody,
} from '../schemas/medicationSchemas.js';

const ENTRY_COLS = `id, medication_id, schedule_id, user_id, status, taken_at, scheduled_for, entry_date,
  med_name_snapshot, dose_amount_snapshot, dose_unit_snapshot, notes, source, custom_fields, created_at, updated_at,
  nutrients_snapshot, source_id, client_id`;

const CLIENT_ID_INDEX = 'idx_medication_entries_user_client_id';

/**
 * True while a dose still has the time it was given because only its day was
 * known (`custom_fields.assumed_taken_at`). Such a time says nothing about
 * which imported dose it is, so it is never matched to one. Setting a real
 * time ends this.
 */
function hasAssumedTime(dose: {
  taken_at?: string | Date | null;
  custom_fields?: Record<string, unknown> | null;
}): boolean {
  const assumed = dose.custom_fields?.assumed_taken_at;
  return (
    typeof assumed === 'string' &&
    !!dose.taken_at &&
    new Date(assumed).getTime() === new Date(dose.taken_at).getTime()
  );
}

/**
 * The dose an earlier request with the same client id already created, if any.
 * Lets the mobile offline queue replay a log without recording it twice.
 */
async function findEntryByClientId(
  userId: string,
  clientId: string,
  held?: Awaited<ReturnType<typeof getClient>>
) {
  const client = held ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT ${ENTRY_COLS} FROM medication_entries
        WHERE user_id = $1 AND client_id = $2`,
      [userId, clientId]
    );
    return result.rows[0] ?? null;
  } finally {
    if (!held) client.release();
  }
}

async function createEntry(userId: string, data: CreateMedicationEntryBody) {
  // PostgreSQL returns lowercase UUIDs. Normalize once so the duplicate check
  // and the lock key compare the same string the stored row carries.
  const medicationId = data.medication_id?.toLowerCase() ?? null;
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // A manual log and an import can both see no copy of the same intake and
    // both write one. The import path takes the same per-medication lock, so
    // the duplicate check and the write below cannot interleave with it.
    if (medicationId) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `medication_entries:${userId}:${medicationId}`,
      ]);
    }

    // Fetch medication snapshot details. We always look the medication up (when a
    // medication_id is present) because — beyond filling in any missing name/dose
    // snapshots — we must capture the per-dose nutrient payload for supplements.
    let nameSnapshot = data.med_name_snapshot;
    let doseAmountSnapshot = data.dose_amount_snapshot;
    let doseUnitSnapshot = data.dose_unit_snapshot;
    // Strictly server-derived from the looked-up medication; never read from the
    // request body. Non-supplement entries leave this NULL.
    let nutrientsSnapshot: unknown = null;

    if (medicationId) {
      const medResult = await client.query(
        `SELECT m.name, m.display_name,
                COALESCE(ms.dose_amount, m.dose_amount) AS dose_amount,
                m.dose_unit, m.is_supplement, m.nutrients,
                ms.id AS schedule_found
           FROM medications m
           LEFT JOIN medication_schedules ms
             ON ms.id = $3 AND ms.medication_id = m.id AND ms.user_id = m.user_id
          WHERE m.id = $1 AND m.user_id = $2`,
        [medicationId, userId, data.schedule_id ?? null]
      );
      const med = medResult.rows[0];
      // The medication must be the caller's: RLS only checks the entry's own
      // user_id and the foreign keys ignore it, so without this an entry could
      // point at another account's medication.
      if (!med) throw new MedicationEntryReferenceError('medication_not_found');
      if (data.schedule_id && !med.schedule_found) {
        throw new MedicationEntryReferenceError('schedule_mismatch');
      }
      nameSnapshot ||= med.display_name || med.name;
      // For a supplement the snapshot is what the report multiplies the per-dose payload
      // by, so it MUST be the authoritative schedule/medication dose count — never a
      // client-supplied value, which could be stale, zero or negative and skew every
      // nutrient in the report. Non-supplement entries keep the existing behaviour of
      // honouring a caller-provided snapshot and falling back to the medication dose.
      if (med.is_supplement) {
        doseAmountSnapshot = med.dose_amount;
      } else if (
        doseAmountSnapshot === undefined ||
        doseAmountSnapshot === null
      ) {
        doseAmountSnapshot = med.dose_amount;
      }
      doseUnitSnapshot ||= med.dose_unit;
      // Snapshot the per-dose nutrient payload for supplements so historical daily
      // totals stay immutable even if the medication's nutrients are edited later.
      // Non-supplement entries (incl. GLP-1 injections) leave this NULL.
      nutrientsSnapshot = med.is_supplement ? (med.nutrients ?? null) : null;
    }

    // A dose logged by hand within ten minutes of an imported one is the same
    // intake. Update the imported row instead of adding a second one, so a
    // supplement's nutrients are never counted twice. Imported medications
    // start without a schedule, so this is the usual way a person logs them.
    if (
      medicationId &&
      data.source !== SYNCED_MEDICATION_SOURCE &&
      !hasAssumedTime(data)
    ) {
      const takenAt = data.taken_at ? new Date(data.taken_at) : new Date();
      if (Number.isFinite(takenAt.getTime())) {
        const nearby = await client.query(
          `SELECT id, medication_id, status, taken_at, source, client_id
             FROM medication_entries
            WHERE user_id = $1 AND medication_id = $2 AND source = $3
              AND taken_at BETWEEN $4::timestamptz - interval '10 minutes'
                                AND $4::timestamptz + interval '10 minutes'`,
          [
            userId,
            medicationId,
            SYNCED_MEDICATION_SOURCE,
            takenAt.toISOString(),
          ]
        );
        const status = data.status ?? 'taken';
        const duplicate = (
          nearby.rows as (DoseForDuplicateCheck & {
            id: string;
            client_id?: string | null;
          })[]
        ).find((row) => {
          // A row already answering to another replay key keeps it; taking it
          // over would let that request's retry insert a second dose.
          if (
            row.client_id &&
            data.client_id &&
            row.client_id !== data.client_id
          ) {
            return false;
          }
          return isManualDuplicateOfSyncedDose(
            {
              medication_id: medicationId,
              status,
              taken_at: takenAt,
              source: data.source ?? 'manual',
            },
            [row]
          );
        });
        if (duplicate) {
          // The manual log takes ownership of the row: both save orders then
          // leave a manual dose in place when Apple undoes its sample, instead
          // of deleting the notes that were merged into an imported row. The
          // consumed sample id stays in custom_fields so a later re-sync still
          // recognises this dose after the person moves it. A field the request
          // omits keeps its stored value; the imported snapshots and nutrients
          // win when they already exist.
          const updated = await client.query(
            `UPDATE medication_entries SET
               status = $2,
               source = COALESCE($12, 'manual'),
               source_id = NULL,
               notes = COALESCE($4, notes),
               custom_fields = COALESCE($5::jsonb, custom_fields, '{}'::jsonb)
                 || jsonb_build_object('consumed_source_id', source_id),
               schedule_id = COALESCE($6, schedule_id),
               scheduled_for = COALESCE($7, scheduled_for),
               med_name_snapshot = COALESCE(med_name_snapshot, $8),
               dose_amount_snapshot = COALESCE(dose_amount_snapshot, $9),
               dose_unit_snapshot = COALESCE(dose_unit_snapshot, $10),
               nutrients_snapshot = COALESCE(nutrients_snapshot, $11::jsonb),
               client_id = COALESCE($13::uuid, client_id),
               updated_at = NOW()
              WHERE id = $1 AND user_id = $3
              RETURNING ${ENTRY_COLS}`,
            [
              duplicate.id,
              status,
              userId,
              data.notes ?? null,
              data.custom_fields ? JSON.stringify(data.custom_fields) : null,
              data.schedule_id ?? null,
              data.scheduled_for ?? null,
              nameSnapshot ?? null,
              doseAmountSnapshot ?? null,
              doseUnitSnapshot ?? null,
              nutrientsSnapshot !== null && nutrientsSnapshot !== undefined
                ? JSON.stringify(nutrientsSnapshot)
                : null,
              data.source ?? null,
              data.client_id ?? null,
            ]
          );
          if (updated.rows[0]) {
            await client.query('COMMIT');
            return updated.rows[0];
          }
          // Apple undo can delete the imported row between the lookup and the
          // update. Fall through and insert the manual dose instead of losing
          // it; the route would otherwise answer 201 with nothing stored.
        }
      }
    }

    const result = await client.query(
      `INSERT INTO medication_entries (
         medication_id, schedule_id, user_id, status, taken_at, scheduled_for, entry_date,
         med_name_snapshot, dose_amount_snapshot, dose_unit_snapshot, notes, source, custom_fields,
         client_id, nutrients_snapshot)
       VALUES ($1, $2, $3, COALESCE($4, 'taken'), COALESCE($5, NOW()), $6, COALESCE($7, CURRENT_DATE),
         $8, $9, $10, $11, COALESCE($12, 'manual'), COALESCE($13, '{}'::jsonb), $14, $15)
       RETURNING ${ENTRY_COLS}`,
      [
        medicationId,
        data.schedule_id ?? null,
        userId,
        data.status ?? null,
        data.taken_at ?? null,
        data.scheduled_for ?? null,
        data.entry_date ?? null,
        nameSnapshot ?? null,
        doseAmountSnapshot ?? null,
        doseUnitSnapshot ?? null,
        data.notes ?? null,
        data.source ?? null,
        data.custom_fields ? JSON.stringify(data.custom_fields) : null,
        data.client_id ?? null,
        nutrientsSnapshot !== null && nutrientsSnapshot !== undefined
          ? JSON.stringify(nutrientsSnapshot)
          : null,
      ]
    );
    await client.query('COMMIT');
    return result.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    // Two copies of one replayed request raced: the other committed first.
    if (data.client_id && isUniqueViolationOn(err, CLIENT_ID_INDEX)) {
      const winner = await findEntryByClientId(userId, data.client_id, client);
      if (winner) return winner;
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function getEntryById(
  userId: string,
  id: string
): Promise<Record<string, unknown> | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT ${ENTRY_COLS} FROM medication_entries WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

async function listEntries(
  userId: string,
  opts: { fromDate?: string; toDate?: string; medicationId?: string } = {}
) {
  const client = await getClient(userId);
  try {
    const params: Array<string | number> = [userId];
    const where: string[] = ['user_id = $1'];

    if (opts.fromDate) {
      params.push(opts.fromDate);
      where.push(`entry_date >= $${params.length}`);
    }
    if (opts.toDate) {
      params.push(opts.toDate);
      where.push(`entry_date <= $${params.length}`);
    }
    if (opts.medicationId) {
      params.push(opts.medicationId);
      where.push(`medication_id = $${params.length}`);
    }

    const result = await client.query(
      `SELECT ${ENTRY_COLS} FROM medication_entries
       WHERE ${where.join(' AND ')}
       ORDER BY taken_at DESC`,
      params
    );
    return result.rows;
  } finally {
    client.release();
  }
}

/**
 * Adherence entries merged with GLP-1 injection logs, so shots logged through the
 * injection endpoint show up in the same feed. Injection rows are mapped to the entry
 * shape and discriminated by entry_type ('entry' | 'injection'); their ids are injection
 * ids, so deletes for them must go through DELETE /injections/:id. Kept separate from
 * listEntries because reportService fetches entries and injections independently and
 * would double-count merged rows.
 */
async function listEntriesWithInjections(
  userId: string,
  opts: { fromDate?: string; toDate?: string; medicationId?: string } = {}
) {
  const client = await getClient(userId);
  try {
    const params: Array<string | number> = [userId];
    const where: string[] = ['user_id = $1'];

    if (opts.fromDate) {
      params.push(opts.fromDate);
      where.push(`entry_date >= $${params.length}`);
    }
    if (opts.toDate) {
      params.push(opts.toDate);
      where.push(`entry_date <= $${params.length}`);
    }
    if (opts.medicationId) {
      params.push(opts.medicationId);
      where.push(`medication_id = $${params.length}`);
    }

    const entryWhere = where.join(' AND ');
    const injectionWhere = where.map((w) => `i.${w}`).join(' AND ');

    const result = await client.query(
      `SELECT ${ENTRY_COLS}, NULL::varchar AS site, 'entry'::text AS entry_type
         FROM medication_entries
        WHERE ${entryWhere}
       UNION ALL
       SELECT i.id, i.medication_id, NULL::uuid AS schedule_id, i.user_id,
              'taken'::text AS status, i.injected_at AS taken_at,
              NULL::timestamptz AS scheduled_for, i.entry_date,
              COALESCE(m.display_name, m.name) AS med_name_snapshot,
              i.dose_mg AS dose_amount_snapshot, 'mg'::text AS dose_unit_snapshot,
              i.notes, i.source, i.custom_fields, i.created_at, i.updated_at,
              NULL::jsonb AS nutrients_snapshot, NULL::varchar AS source_id,
              i.client_id,
              i.site, 'injection'::text AS entry_type
         FROM injection_entries i
         LEFT JOIN medications m ON m.id = i.medication_id
        WHERE ${injectionWhere}
       ORDER BY taken_at DESC`,
      params
    );
    return result.rows;
  } finally {
    client.release();
  }
}

/**
 * A dose imported from a health store, written by exact provider record id.
 *
 * `source_id` is unique per (user, source), so re-syncing the same sample
 * updates its row (status corrected later in Apple Health included) instead of
 * adding a second dose. Separate from `createEntry` on purpose: that path
 * serves manual logs and derives snapshots from the medication, while this one
 * carries the health store's own dose and timeframe. `schedule_id` stays NULL:
 * imported rows are matched to a Sparky slot by time when the person later
 * adds times, and Apple never shares its schedule.
 */
export interface SyncedMedicationEntryInput {
  medication_id: string;
  status: string;
  taken_at: string;
  scheduled_for: string | null;
  entry_date: string;
  med_name_snapshot: string | null;
  dose_amount_snapshot: number | null;
  /** True when the provider sent a positive quantity, so a re-sync may correct it. */
  dose_amount_from_provider: boolean;
  dose_unit_snapshot: string | null;
  /** True when the provider sent its own unit, not the medication default. */
  dose_unit_from_provider: boolean;
  nutrients_snapshot: Record<string, unknown> | null;
  notes: string | null;
  source: string;
  source_id: string;
}

async function upsertSyncedEntry(
  userId: string,
  data: SyncedMedicationEntryInput
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Same lock as createEntry: the manual log's duplicate check and write
    // cannot interleave with this import's check and write.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `medication_entries:${userId}:${data.medication_id}`,
    ]);

    // Re-check under the lock. The handler checked before calling, but a
    // manual dose can land in between; keep its row instead of adding a
    // second one. An existing imported row is updated by the upsert below.
    // A manual log that merged with this sample owns the row and has no
    // source_id any more. Match the consumed sample id too, so a later time
    // edit cannot make the same provider dose import a second time.
    const existing = await client.query(
      `SELECT ${ENTRY_COLS} FROM medication_entries
        WHERE user_id = $1
          AND ((source = $2 AND source_id = $3)
               OR custom_fields->>'consumed_source_id' = $3)`,
      [userId, data.source, data.source_id]
    );
    const existingRow = existing.rows[0] as
      (Record<string, unknown> & { source_id: string | null }) | undefined;
    if (existingRow) {
      if (existingRow.source_id !== data.source_id) {
        // The person's manual log owns this sample. Keep its time, status and
        // notes as they set them, and add no second dose.
        await client.query('COMMIT');
        return existingRow;
      }
    } else {
      const nearby = await client.query(
        `SELECT id, medication_id, status, taken_at, source, custom_fields
           FROM medication_entries
          WHERE user_id = $1 AND medication_id = $2
            AND (source IS NULL OR source <> $3)
            AND custom_fields->>'consumed_source_id' IS NULL
            AND taken_at BETWEEN $4::timestamptz - interval '10 minutes'
                              AND $4::timestamptz + interval '10 minutes'`,
        [userId, data.medication_id, data.source, data.taken_at]
      );
      const duplicate = (
        nearby.rows as (DoseForDuplicateCheck & {
          id: string;
          custom_fields?: Record<string, unknown> | null;
        })[]
      ).find(
        (row) =>
          !hasAssumedTime(row) &&
          isDuplicateOfSyncedDose(
            {
              medication_id: data.medication_id,
              status: data.status,
              taken_at: data.taken_at,
              source: data.source,
            },
            [row]
          )
      );
      if (duplicate) {
        // Keep the manual row and record the Apple sample on it. The marker
        // lets a later re-sync recognise the sample after the person moves
        // the dose, so it is never imported a second time. The WHERE rechecks
        // the row the nearby SELECT saw: an unclaimed dose that still has the
        // status it had then (the shared matcher already accepted its status
        // family, so a manual `taken` matches an Apple `prn_taken`), and the
        // same medication and time. Claimed doses are left out of the SELECT,
        // so another unclaimed dose nearby is tried first; a dose edited
        // during the sync falls through to the INSERT instead.
        const kept = await client.query(
          `UPDATE medication_entries
              SET custom_fields = COALESCE(custom_fields, '{}'::jsonb)
                || jsonb_build_object('consumed_source_id', $3::text),
                  updated_at = NOW()
            WHERE id = $1 AND user_id = $2
              AND custom_fields->>'consumed_source_id' IS NULL
              AND status = $4
              AND medication_id = $5
              AND (source IS NULL OR source <> $6)
              AND taken_at BETWEEN $7::timestamptz - interval '10 minutes'
                                AND $7::timestamptz + interval '10 minutes'
            RETURNING ${ENTRY_COLS}`,
          [
            duplicate.id,
            userId,
            data.source_id,
            duplicate.status,
            data.medication_id,
            data.source,
            data.taken_at,
          ]
        );
        if (kept.rows.length > 0) {
          await client.query('COMMIT');
          return kept.rows[0];
        }
      }
    }

    const result = await client.query(
      `INSERT INTO medication_entries (
         medication_id, schedule_id, user_id, status, taken_at, scheduled_for, entry_date,
         med_name_snapshot, dose_amount_snapshot, dose_unit_snapshot, notes, source, custom_fields,
         nutrients_snapshot, source_id)
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
         '{}'::jsonb, $12, $13)
       ON CONFLICT (user_id, source, source_id)
         WHERE source IS NOT NULL AND source_id IS NOT NULL
       DO UPDATE SET
         medication_id = EXCLUDED.medication_id,
         status = EXCLUDED.status,
         taken_at = EXCLUDED.taken_at,
         scheduled_for = EXCLUDED.scheduled_for,
         entry_date = EXCLUDED.entry_date,
         med_name_snapshot = EXCLUDED.med_name_snapshot,
         -- A provider quantity is a real correction. Without one the handler
         -- fills the medication's current default, which must not rewrite the
         -- dose count a past supplement total was computed from.
         dose_amount_snapshot = CASE
           WHEN $14::boolean THEN EXCLUDED.dose_amount_snapshot
           ELSE medication_entries.dose_amount_snapshot
         END,
         -- Keep the unit with the amount it was imported with; a provider
         -- quantity updates both, a fallback default updates neither.
         dose_unit_snapshot = CASE
           WHEN $15::boolean THEN EXCLUDED.dose_unit_snapshot
           ELSE medication_entries.dose_unit_snapshot
         END,
         -- A supplement's nutrient payload is per serving. Keep the one the
         -- dose was first imported with, so editing the supplement later does
         -- not rewrite historical nutrition totals.
         nutrients_snapshot = COALESCE(
           medication_entries.nutrients_snapshot,
           EXCLUDED.nutrients_snapshot
         ),
         -- The sync never carries notes; keep a note the person added.
         notes = COALESCE(medication_entries.notes, EXCLUDED.notes),
         updated_at = NOW()
       RETURNING ${ENTRY_COLS}`,
      [
        data.medication_id,
        userId,
        data.status,
        data.taken_at,
        data.scheduled_for,
        data.entry_date,
        data.med_name_snapshot,
        data.dose_amount_snapshot,
        data.dose_unit_snapshot,
        data.notes,
        data.source,
        data.nutrients_snapshot
          ? JSON.stringify(data.nutrients_snapshot)
          : null,
        data.source_id,
        data.dose_amount_from_provider,
        data.dose_unit_from_provider,
      ]
    );
    await client.query('COMMIT');
    return result.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Removes an imported dose the health store no longer counts (Apple's
 * "not logged" status, from undoing a logged dose). Scoped by provider id so
 * it can never delete a manual row.
 */
async function deleteSyncedEntry(
  userId: string,
  source: string,
  sourceId: string
): Promise<boolean> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `DELETE FROM medication_entries
        WHERE user_id = $1 AND source = $2 AND source_id = $3
        RETURNING id`,
      [userId, source, sourceId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

async function updateEntry(
  userId: string,
  id: string,
  data: UpdateMedicationEntryBody
) {
  const client = await getClient(userId);
  try {
    const updates: string[] = [];
    const values: unknown[] = [id, userId];
    let index = 3;

    const fields: (keyof UpdateMedicationEntryBody)[] = [
      'schedule_id',
      'status',
      'taken_at',
      'scheduled_for',
      'entry_date',
      'notes',
      'custom_fields',
    ];

    // A schedule must belong to the entry's own medication (and the caller):
    // the foreign key ignores RLS, so it would otherwise accept any schedule id.
    if (data.schedule_id) {
      const owned = await client.query(
        `SELECT 1
           FROM medication_entries me
           JOIN medication_schedules ms
             ON ms.id = $3 AND ms.medication_id = me.medication_id AND ms.user_id = me.user_id
          WHERE me.id = $1 AND me.user_id = $2`,
        [id, userId, data.schedule_id]
      );
      if ((owned.rowCount ?? 0) === 0) {
        const exists = await client.query(
          'SELECT 1 FROM medication_entries WHERE id = $1 AND user_id = $2',
          [id, userId]
        );
        // Unknown entry stays a plain not-found; a known one gets the bad schedule.
        if ((exists.rowCount ?? 0) === 0) return null;
        throw new MedicationEntryReferenceError('schedule_mismatch');
      }
    }

    let customFields = 'custom_fields';
    let takenAtParam: number | null = null;
    for (const key of fields) {
      if (data[key] !== undefined) {
        if (key === 'custom_fields') {
          values.push(
            data.custom_fields ? JSON.stringify(data.custom_fields) : '{}'
          );
          // The consumed-sample id is a sync association, not person data.
          // Keep it when a full custom-field replacement arrives, or the next
          // import would add the same Apple sample a second time. The assumed
          // time says how to read taken_at, so it stays as well.
          customFields = `$${index}::jsonb
            || CASE WHEN custom_fields->>'consumed_source_id' IS NOT NULL
                 THEN jsonb_build_object('consumed_source_id', custom_fields->>'consumed_source_id')
                 ELSE '{}'::jsonb END
            || CASE WHEN custom_fields->>'assumed_taken_at' IS NOT NULL
                 THEN jsonb_build_object('assumed_taken_at', custom_fields->>'assumed_taken_at')
                 ELSE '{}'::jsonb END`;
        } else {
          if (key === 'taken_at') takenAtParam = index;
          updates.push(`${key} = $${index}`);
          values.push(data[key]);
        }
        index++;
      }
    }
    // A time the person changed is no longer assumed, even if it is later set
    // back to the same instant.
    if (takenAtParam !== null) {
      customFields = `CASE WHEN taken_at IS DISTINCT FROM $${takenAtParam}::timestamptz
          THEN (${customFields}) - 'assumed_taken_at'
          ELSE ${customFields} END`;
    }
    if (customFields !== 'custom_fields') {
      updates.push(`custom_fields = ${customFields}`);
    }

    if (updates.length === 0) {
      const current = await client.query(
        `SELECT ${ENTRY_COLS} FROM medication_entries WHERE id = $1 AND user_id = $2`,
        [id, userId]
      );
      return current.rows[0] ?? null;
    }

    const result = await client.query(
      `UPDATE medication_entries SET
         ${updates.join(',\n')},
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING ${ENTRY_COLS}`,
      values
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

async function deleteEntry(userId: string, id: string): Promise<boolean> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'DELETE FROM medication_entries WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

export {
  createEntry,
  listEntries,
  listEntriesWithInjections,
  updateEntry,
  deleteEntry,
  upsertSyncedEntry,
  deleteSyncedEntry,
};
export default {
  findEntryByClientId,
  createEntry,
  listEntries,
  listEntriesWithInjections,
  updateEntry,
  deleteEntry,
  upsertSyncedEntry,
  deleteSyncedEntry,
};
