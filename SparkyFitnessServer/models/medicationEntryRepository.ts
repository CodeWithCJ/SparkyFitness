import { getClient, signedInUserIdOr } from '../db/poolManager.js';
import {
  MedicationEntryConflictError,
  MedicationEntryDiaryAccessError,
  MedicationEntryReferenceError,
} from '../utils/medicationEntryErrors.js';
import { isBareSlotDecision } from '../utils/supplementNutritionAccess.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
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
  nutrients_snapshot, source_id, client_id, strength_value_snapshot, strength_unit_snapshot`;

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
    // Also server-derived: the strength of one unit now, so a later change of
    // tablet strength shows in the log.
    let strengthValueSnapshot: number | string | null = null;
    let strengthUnitSnapshot: string | null = null;
    // The medication's current supplement flag, captured for the diary
    // guard on the snooze transition: the historical test (current flag OR
    // the stored row's snapshot) is the one the route's slot gate applies
    // to the row the write completes.
    let medicationIsSupplement = false;
    // The named schedule's type, resolved server-side in the lookup below.
    // The replay gate keys on it rather than the submitted status: a caller
    // can name a prn schedule while omitting the status, which defaults to
    // taken, and a prn intake is never a retry of another.
    let scheduleType: string | null = null;

    if (medicationId) {
      const medResult = await client.query(
        `SELECT m.name, m.display_name,
                COALESCE(ms.dose_amount, m.dose_amount) AS dose_amount,
                m.dose_unit, m.is_supplement, m.nutrients,
                m.strength_value, m.strength_unit,
                ms.id AS schedule_found,
                ms.schedule_type_id AS schedule_type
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
      scheduleType = med.schedule_type ?? null;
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
      strengthValueSnapshot = med.strength_value ?? null;
      strengthUnitSnapshot = med.strength_unit ?? null;
      // Snapshot the per-dose nutrient payload for supplements so historical daily
      // totals stay immutable even if the medication's nutrients are edited later.
      // Non-supplement entries (incl. GLP-1 injections) leave this NULL.
      medicationIsSupplement = med.is_supplement === true;
      nutrientsSnapshot = med.is_supplement ? (med.nutrients ?? null) : null;
    }

    // The diary boundary for supplement nutrition lives in the shared
    // write, not only in the route middleware: the assistant's log tool,
    // MCP and reminder callers reach createEntry directly. Any create on
    // a supplement medication stores its nutrient snapshot (counted once
    // the row turns terminal), so resolve the actor's diary access once
    // here - before any statement that could store or complete it. The
    // snooze-transition check below still applies the historical test
    // (stored snapshot) for a reclassified medication.
    if (medicationIsSupplement) {
      const diaryAllowed = await canAccessUserData(
        userId,
        'diary',
        signedInUserIdOr(userId),
        client
      );
      if (!diaryAllowed) {
        throw new MedicationEntryDiaryAccessError();
      }
    }

    // A bare slot decision: the create only asks for the slot's status. It
    // is computed here because every check below keys on it - the slot
    // decision is established before any import association is changed or
    // any snooze is completed.
    const bareSlotDecision = isBareSlotDecision(data);
    const isScheduledBareDecision =
      medicationId !== null &&
      Boolean(data.schedule_id) &&
      bareSlotDecision &&
      scheduleType !== 'prn';

    // Establish the slot decision first: the shared adherence matcher
    // governs a slot by its terminal entry, so a bare decision for a slot
    // that already carries one (a named skip, or a taken dose recorded
    // after this writer's snapshot) returns that entry untouched. It must
    // not claim a nearby imported row, and it must not complete a
    // coexisting newer snooze over the terminal decision the day already
    // has - either would write a second terminal decision the matcher
    // never acknowledges.
    if (isScheduledBareDecision) {
      const decided = await client.query(
        `SELECT ${ENTRY_COLS}
           FROM medication_entries
          WHERE user_id = $1 AND medication_id = $2 AND schedule_id = $3
            AND entry_date = COALESCE($4::date, CURRENT_DATE)
            AND status IN ('taken', 'skipped')
            AND (source IS NULL OR source <> $5)
          ORDER BY created_at DESC
          LIMIT 1`,
        [
          userId,
          medicationId,
          data.schedule_id,
          data.entry_date ?? null,
          SYNCED_MEDICATION_SOURCE,
        ]
      );
      if (decided.rows[0]) {
        await client.query('COMMIT');
        return decided.rows[0];
      }
    }

    // A dose logged by hand within ten minutes of an imported one is the same
    // intake. Update the imported row instead of adding a second one, so a
    // supplement's nutrients are never counted twice. Imported medications
    // start without a schedule, so this is the usual way a person logs them.
    //
    // The window is on taken_at alone, and a batch marking a past day stamps
    // taken_at with the current time: the entry_date guard below keeps such a
    // mark from taking ownership of a current-day import. A mark for another
    // day falls through to its own insert, leaving the import untouched.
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
                                AND $4::timestamptz + interval '10 minutes'
              AND entry_date = COALESCE($5::date, CURRENT_DATE)`,
          [
            userId,
            medicationId,
            SYNCED_MEDICATION_SOURCE,
            takenAt.toISOString(),
            data.entry_date ?? null,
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
          // win when they already exist. The strength is never filled in: the
          // import's time stays, and the medication's strength now is not the
          // one that dose was taken at.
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
                AND status = $14
                AND taken_at BETWEEN $15::timestamptz - interval '10 minutes'
                                  AND $15::timestamptz + interval '10 minutes'
                AND entry_date = COALESCE($16::date, CURRENT_DATE)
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
              // Recheck the candidate the nearby read saw: a concurrent
              // edit that moved the day, the time or the status wins the
              // race, and the manual dose falls through to its own insert
              // instead of claiming the edited row.
              duplicate.status,
              takenAt.toISOString(),
              data.entry_date ?? null,
            ]
          );
          if (updated.rows[0]) {
            await client.query('COMMIT');
            return updated.rows[0];
          }
          // Apple undo can delete the imported row between the lookup and
          // the update - or the recheck above failed because a concurrent
          // edit moved it. Fall through and insert the manual dose instead
          // of losing it; the route would otherwise answer 201 with nothing
          // stored.
        }
      }
    }

    // Repeat-safe scheduled writes: a manual log and a batch (or a second
    // device acting on a stale snapshot) can both decide the same slot is
    // pending and both reach the INSERT. Under the per-medication lock above,
    // replay the stored row instead of adding a second one for the same
    // (medication, schedule, day): the retry gets the entry it asked for and
    // the day keeps a single dose.
    //
    // Scope: only bare slot-decision creates replay. A submission carrying
    // notes or dose details is a distinct write and keeps the base insert
    // behaviour. PRN never replays: a second intake the same day is a
    // distinct dose, not a retry, so the gate checks the schedule's own type
    // (resolved in the lookup above) instead of only the submitted status -
    // a caller can name a prn schedule while omitting the status, which
    // defaults to taken. Stored prn_taken rows never match either. Imported
    // rows are handled by the merge above; schedule-less logs have no slot
    // to collide on. Order terminal rows first, mirroring the governing
    // check: a skip or taken dose committed between the two reads still
    // governs the slot, so the replay returns it untouched instead of
    // completing a newer coexisting snooze into a second terminal
    // decision. With no terminal row the read is the newest snooze, which
    // a bare terminal request completes under a guard.
    if (isScheduledBareDecision) {
      const replaySelect = `SELECT ${ENTRY_COLS}
           FROM medication_entries
          WHERE user_id = $1 AND medication_id = $2 AND schedule_id = $3
            AND entry_date = COALESCE($4::date, CURRENT_DATE)
            AND status <> 'prn_taken'
            AND (source IS NULL OR source <> $5)
          ORDER BY (status IN ('taken', 'skipped')) DESC, created_at DESC
          LIMIT 1`;
      const replayParams = [
        userId,
        medicationId,
        data.schedule_id,
        data.entry_date ?? null,
        SYNCED_MEDICATION_SOURCE,
      ];
      const existingSlot = await client.query(replaySelect, replayParams);
      if (existingSlot.rows[0]) {
        const stored = existingSlot.rows[0] as {
          id: string;
          status: string;
          nutrients_snapshot?: unknown;
        };
        const requestedStatus = data.status ?? 'taken';
        if (
          stored.status === 'snoozed' &&
          (requestedStatus === 'taken' || requestedStatus === 'skipped')
        ) {
          // Completing a deferred dose also moves its nutrients into the
          // account's report, so the diary boundary must hold in the shared
          // write, not only in the route middleware: the assistant's log
          // tool, MCP and reminder callers reach createEntry directly. The
          // historical test (the medication's current supplement flag OR
          // the row's stored snapshot) is the one the route's slot gate
          // applies to the row this write completes.
          const storedSnapshot = stored.nutrients_snapshot;
          if (
            medicationIsSupplement ||
            (storedSnapshot !== undefined && storedSnapshot !== null)
          ) {
            const diaryAllowed = await canAccessUserData(
              userId,
              'diary',
              signedInUserIdOr(userId),
              client
            );
            if (!diaryAllowed) {
              throw new MedicationEntryDiaryAccessError();
            }
          }
          // Guarded snooze -> terminal transition: a bare decision (a batch
          // mark, a reminder POST, a retry) completes a deferred dose
          // instead of replaying the snooze as the result - the caller
          // would believe it logged the dose while the stored row keeps it
          // snoozed. The WHERE rechecks the row the read saw, so a
          // concurrent edit wins; the refreshed read then returns the
          // stored truth instead of the stale snooze.
          const completed = await client.query(
            `UPDATE medication_entries
                SET status = $2,
                    taken_at = COALESCE($3::timestamptz, NOW()),
                    -- A dose taken now has the strength of now (unknown when the
                    -- medication has none), not the one the snooze saw; a skipped
                    -- one keeps it. A pair, so a value never sits beside another
                    -- unit.
                    strength_value_snapshot = CASE
                      WHEN $7::boolean THEN $8::numeric
                      ELSE strength_value_snapshot
                    END,
                    strength_unit_snapshot = CASE
                      WHEN $7::boolean THEN $9::varchar
                      ELSE strength_unit_snapshot
                    END,
                    updated_at = NOW()
               WHERE id = $1 AND user_id = $4 AND status = 'snoozed'
                 AND entry_date = COALESCE($5::date, CURRENT_DATE)
                 AND schedule_id = $6
               RETURNING ${ENTRY_COLS}`,
            [
              stored.id,
              requestedStatus,
              data.taken_at ?? null,
              userId,
              data.entry_date ?? null,
              data.schedule_id,
              requestedStatus === 'taken',
              strengthValueSnapshot,
              strengthUnitSnapshot,
            ]
          );
          if (completed.rows[0]) {
            await client.query('COMMIT');
            return completed.rows[0];
          }
          const refreshed = await client.query(replaySelect, replayParams);
          if (refreshed.rows[0]) {
            const fresh = refreshed.rows[0] as { status: string };
            if (fresh.status === 'taken' || fresh.status === 'skipped') {
              // Another writer decided the slot while this transition
              // raced: the terminal-first read returns the governing
              // row - a definitive result the caller can acknowledge.
              await client.query('COMMIT');
              return refreshed.rows[0];
            }
            // The slot still holds a snooze this write did not complete
            // (the selected row moved, or another remained, under
            // concurrent edits). Resolving with it would report a
            // decision the day does not have - the reminder caller
            // would retire the action while the dose stays snoozed and
            // queue replay could never finish it. Answer the conflict
            // so the caller keeps the action.
            throw new MedicationEntryConflictError('status_conflict');
          }
          // The row moved to another day or slot, or was removed, under
          // the transition: the slot holds no matching dose now. Fall
          // through and insert the requested decision instead of
          // resolving with a stale snooze that no longer matches it.
        } else {
          await client.query('COMMIT');
          return existingSlot.rows[0];
        }
      }
    }

    const result = await client.query(
      `INSERT INTO medication_entries (
         medication_id, schedule_id, user_id, status, taken_at, scheduled_for, entry_date,
         med_name_snapshot, dose_amount_snapshot, dose_unit_snapshot, notes, source, custom_fields,
         client_id, nutrients_snapshot, strength_value_snapshot, strength_unit_snapshot)
       VALUES ($1, $2, $3, COALESCE($4, 'taken'), COALESCE($5, NOW()), $6, COALESCE($7, CURRENT_DATE),
         $8, $9, $10, $11, COALESCE($12, 'manual'), COALESCE($13, '{}'::jsonb), $14, $15,
         $16, $17)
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
        strengthValueSnapshot,
        strengthUnitSnapshot,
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
              NULL::numeric AS strength_value_snapshot,
              NULL::varchar AS strength_unit_snapshot,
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
                              AND $4::timestamptz + interval '10 minutes'
            AND entry_date = COALESCE($5::date, CURRENT_DATE)`,
        [
          userId,
          data.medication_id,
          data.source,
          data.taken_at,
          data.entry_date ?? null,
        ]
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
        // same medication, time and day - a timestamp match alone must not
        // associate an intake with a manual row kept for another date. A
        // genuine cross-day intake is deliberately not coalesced: each day
        // keeps its own row (the provider's sample on the day it belongs
        // to, the person's mark on the day they selected), and the
        // consumed-source marker keeps a re-sync from importing the sample
        // a second time. Claimed doses are left out of the SELECT, so
        // another unclaimed dose nearby is tried first; a dose edited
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
              AND entry_date = COALESCE($8::date, CURRENT_DATE)
            RETURNING ${ENTRY_COLS}`,
          [
            duplicate.id,
            userId,
            data.source_id,
            duplicate.status,
            data.medication_id,
            data.source,
            data.taken_at,
            data.entry_date ?? null,
          ]
        );
        if (kept.rows.length > 0) {
          await client.query('COMMIT');
          return kept.rows[0];
        }
      }
    }

    // Supplement diary boundary on the sync path - the same check the
    // manual writers apply. The health-data route authenticates like any
    // other request, so a delegate who context-switched into the owner's
    // account (any medications grant allows it) reaches this writer as
    // the owner. An upsert that creates or keeps a counted dose with
    // nutrients writes the owner's diary totals, and one that moves a
    // counted supplement row out of the counted state takes nutrients
    // back out of them; both are diary writes. The ON CONFLICT updates
    // the row the read above found (same provider id), so its stored
    // status and snapshot decide the "before" side.
    const countsAfterWrite =
      data.status === 'taken' || data.status === 'prn_taken';
    const storedNutrients = existingRow
      ? (existingRow.nutrients_snapshot as Record<string, unknown> | null)
      : undefined;
    const nutrientsAfterWrite = storedNutrients ?? data.nutrients_snapshot;
    const countedStateChanges =
      existingRow !== undefined &&
      (existingRow.status === 'taken' || existingRow.status === 'prn_taken') !==
        countsAfterWrite;
    if (
      nutrientsAfterWrite !== null &&
      (countsAfterWrite || countedStateChanges)
    ) {
      const diaryAllowed = await canAccessUserData(
        userId,
        'diary',
        signedInUserIdOr(userId),
        client
      );
      if (!diaryAllowed) {
        throw new MedicationEntryDiaryAccessError();
      }
    }

    const result = await client.query(
      `INSERT INTO medication_entries (
         medication_id, schedule_id, user_id, status, taken_at, scheduled_for, entry_date,
         med_name_snapshot, dose_amount_snapshot, dose_unit_snapshot, notes, source, custom_fields,
         nutrients_snapshot, source_id, strength_value_snapshot, strength_unit_snapshot)
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
         '{}'::jsonb, $12, $13,
         (SELECT CASE WHEN strength_changed_at <= $4::timestamptz THEN strength_value END
            FROM medications WHERE id = $1 AND user_id = $2),
         (SELECT CASE WHEN strength_changed_at <= $4::timestamptz THEN strength_unit END
            FROM medications WHERE id = $1 AND user_id = $2))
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
         -- The strength is the one the dose was first imported with; one older
         -- than the medication's last strength change got none (see the insert). Only a
         -- row the provider moved to another medication takes that one's.
         strength_value_snapshot = CASE
           WHEN medication_entries.medication_id IS DISTINCT FROM EXCLUDED.medication_id
             THEN EXCLUDED.strength_value_snapshot
           ELSE medication_entries.strength_value_snapshot
         END,
         strength_unit_snapshot = CASE
           WHEN medication_entries.medication_id IS DISTINCT FROM EXCLUDED.medication_id
             THEN EXCLUDED.strength_unit_snapshot
           ELSE medication_entries.strength_unit_snapshot
         END,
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
    // Deleting a counted supplement dose takes its nutrients out of the
    // owner's totals, so the sync path carries deleteEntry's diary
    // boundary: the health-data route reaches this writer through a
    // context switch any medications grant allows, and the gate read and
    // the DELETE share one critical section under the same per-medication
    // advisory lock, so a concurrent write cannot make the row counted
    // between the check and the delete.
    const keyRead = await client.query(
      `SELECT medication_id FROM medication_entries
        WHERE user_id = $1 AND source = $2 AND source_id = $3`,
      [userId, source, sourceId]
    );
    const medicationId = (
      keyRead.rows[0] as { medication_id?: string } | undefined
    )?.medication_id;
    await client.query('BEGIN');
    if (medicationId) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `medication_entries:${userId}:${medicationId}`,
      ]);
    }
    const guardRead = await client.query(
      `SELECT me.status, me.nutrients_snapshot, m.is_supplement
         FROM medication_entries me
         LEFT JOIN medications m ON m.id = me.medication_id
        WHERE me.user_id = $1 AND me.source = $2 AND me.source_id = $3`,
      [userId, source, sourceId]
    );
    const row = guardRead.rows[0] as
      | {
          status: string;
          nutrients_snapshot: unknown;
          is_supplement: boolean | null;
        }
      | undefined;
    if (row) {
      const counts = row.status === 'taken' || row.status === 'prn_taken';
      const carriesNutrition =
        row.is_supplement === true ||
        (row.nutrients_snapshot !== undefined &&
          row.nutrients_snapshot !== null);
      if (counts && carriesNutrition) {
        const diaryAllowed = await canAccessUserData(
          userId,
          'diary',
          signedInUserIdOr(userId),
          client
        );
        if (!diaryAllowed) {
          throw new MedicationEntryDiaryAccessError();
        }
      }
    }
    const result = await client.query(
      `DELETE FROM medication_entries
        WHERE user_id = $1 AND source = $2 AND source_id = $3
        RETURNING id`,
      [userId, source, sourceId]
    );
    const ok = (result.rowCount ?? 0) > 0;
    await client.query('COMMIT');
    return ok;
  } catch (error) {
    // Roll the transaction back before the error leaves; a failed
    // rollback (the connection is already gone) must not mask it.
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection may already be gone; releasing it resets.
    }
    throw error;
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
  // A write that sets a decision or moves the row's slot (date/schedule)
  // can race another terminal decision on the destination slot: the
  // governing check and the UPDATE must be one critical section, so take
  // the same per-medication advisory lock createEntry takes. The lock key
  // needs the entry's medication, which is immutable, so a pre-read is
  // safe; writes that change neither the decision nor the slot need none.
  const guarded =
    data.status !== undefined ||
    data.entry_date !== undefined ||
    data.schedule_id !== undefined;
  try {
    if (guarded) {
      const medRow = await client.query(
        'SELECT medication_id FROM medication_entries WHERE id = $1 AND user_id = $2',
        [id, userId]
      );
      const medicationId = medRow.rows[0]?.medication_id as string | undefined;
      await client.query('BEGIN');
      if (medicationId) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `medication_entries:${userId}:${medicationId}`,
        ]);
      }
    }
    // Exit helpers: a guarded write runs in a transaction, so every
    // return commits (success) or rolls back (early exit) explicitly;
    // thrown errors are rolled back by the catch below.
    const commitAnd = async <T>(value: T): Promise<T> => {
      if (guarded) await client.query('COMMIT');
      return value;
    };
    const rollback = async (): Promise<void> => {
      if (guarded) await client.query('ROLLBACK');
    };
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
        if ((exists.rowCount ?? 0) === 0) {
          await rollback();
          return null;
        }
        throw new MedicationEntryReferenceError('schedule_mismatch');
      }
    }

    // A write that sets a decision or moves the row's slot can move this
    // row's nutrients into the owner's report, or land its decision on a
    // governed destination slot, so resolve the diary boundary and the
    // governing decision here - before the UPDATE - for every caller,
    // including the chat tools that bypass the gated REST route.
    if (guarded) {
      const guardRead = await client.query(
        `SELECT me.medication_id, me.schedule_id, me.entry_date, me.status,
                me.nutrients_snapshot, m.is_supplement
           FROM medication_entries me
           LEFT JOIN medications m ON m.id = me.medication_id
          WHERE me.id = $1 AND me.user_id = $2`,
        [id, userId]
      );
      const current = guardRead.rows[0] as
        | {
            medication_id: string;
            schedule_id: string | null;
            entry_date: string | null;
            status: string;
            nutrients_snapshot: unknown;
            is_supplement: boolean | null;
          }
        | undefined;
      if (current) {
        // The decision the row holds after the write: the requested
        // status, or the stored one when the request omits it.
        const effectiveStatus = data.status ?? current.status;
        const carriesNutrition =
          current.is_supplement === true ||
          (current.nutrients_snapshot !== undefined &&
            current.nutrients_snapshot !== null);
        const countsAfterWrite =
          effectiveStatus === 'taken' || effectiveStatus === 'prn_taken';
        const countsBeforeWrite =
          current.status === 'taken' || current.status === 'prn_taken';
        // A stored counted dose moving slot changes which day it counts
        // toward: the chat update_entry tool reaches this function
        // without the REST gate, so the boundary must fire on the move.
        const slotMoved =
          (data.entry_date !== undefined &&
            data.entry_date !== current.entry_date) ||
          (data.schedule_id !== undefined &&
            data.schedule_id !== current.schedule_id);
        // Moving out of the counted state is as much a diary write as
        // moving into it: marking a taken supplement dose skipped takes
        // its nutrients back out of the owner's totals.
        const countedStateChanges =
          data.status !== undefined && countsBeforeWrite !== countsAfterWrite;
        if (
          carriesNutrition &&
          (countedStateChanges ||
            (countsAfterWrite && (data.status !== undefined || slotMoved)))
        ) {
          // Storing a counted supplement dose belongs to the food diary:
          // a medications-only delegate must not move the owner's
          // nutrition totals, whatever the current supplement flag says.
          const diaryAllowed = await canAccessUserData(
            userId,
            'diary',
            signedInUserIdOr(userId),
            client
          );
          if (!diaryAllowed) {
            throw new MedicationEntryDiaryAccessError();
          }
        }
        // An explicit null detaches the entry from its schedule, so only
        // an omitted field keeps the current one - `??` would swallow the
        // null and guard the OLD slot the write is leaving.
        const effectiveScheduleId =
          data.schedule_id !== undefined
            ? data.schedule_id
            : current.schedule_id;
        // A move (date/schedule) of an already-terminal row lands that
        // decision on the destination slot and must not pile onto it.
        const movesSlot =
          data.entry_date !== undefined || data.schedule_id !== undefined;
        if (
          (effectiveStatus === 'taken' || effectiveStatus === 'skipped') &&
          effectiveScheduleId !== null &&
          (data.status !== undefined || movesSlot)
        ) {
          // A PRN schedule legitimately holds several intakes in one day,
          // so a second terminal row there is not an ambiguous slot
          // decision: resolve the schedule's type and keep conflict
          // protection for scheduled doses only.
          const schedType = await client.query(
            `SELECT schedule_type_id
               FROM medication_schedules
              WHERE id = $1 AND user_id = $2`,
            [effectiveScheduleId, userId]
          );
          const scheduleType = schedType.rows[0]?.schedule_type_id as
            string | undefined;
          if (scheduleType !== 'prn') {
            // A terminal decision on a scheduled row: if another writer has
            // since recorded a terminal decision for the same slot, the day
            // would hold two governing entries in different creation and
            // intake orders. Reject the ambiguity instead of writing the
            // second one - the read model picks one, and the caller would
            // be acknowledged with the other.
            const governed = await client.query(
              `SELECT 1
               FROM medication_entries
              WHERE user_id = $1 AND medication_id = $2 AND schedule_id = $3
                AND entry_date = COALESCE($4::date, CURRENT_DATE)
                AND status IN ('taken', 'skipped')
                AND (source IS NULL OR source <> $5)
                AND id <> $6
              LIMIT 1`,
              [
                userId,
                current.medication_id,
                effectiveScheduleId,
                data.entry_date ?? current.entry_date ?? null,
                SYNCED_MEDICATION_SOURCE,
                id,
              ]
            );
            if ((governed.rowCount ?? 0) > 0) {
              throw new MedicationEntryConflictError('status_conflict');
            }
          }
        }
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

    // A caller that read the row before writing can state what it observed
    // (`expected_*`). The WHERE below rechecks each at commit time, so a
    // group action can neither overwrite a decision another writer recorded
    // between the read and the write, nor act on a row that has since moved
    // to another day or slot.
    const whereExtra: string[] = [];
    if (data.expected_status !== undefined) {
      values.push(data.expected_status);
      whereExtra.push(`status = $${index}`);
      index++;
    }
    if (data.expected_entry_date !== undefined) {
      values.push(data.expected_entry_date);
      whereExtra.push(`entry_date IS NOT DISTINCT FROM $${index}`);
      index++;
    }
    if (data.expected_schedule_id !== undefined) {
      values.push(data.expected_schedule_id);
      whereExtra.push(`schedule_id IS NOT DISTINCT FROM $${index}`);
      index++;
    }

    if (updates.length === 0) {
      // Nothing to change, but a stated expectation still guards the read:
      // the SELECT carries the same clauses the UPDATE would, so a stale
      // expectation answers 409 here exactly as it would on the write path
      // instead of returning the row as a success.
      const whereSql =
        whereExtra.length > 0 ? ` AND ${whereExtra.join(' AND ')}` : '';
      const current = await client.query(
        `SELECT ${ENTRY_COLS} FROM medication_entries WHERE id = $1 AND user_id = $2${whereSql}`,
        values
      );
      // Await before returning: a bare `return commitAnd(...)` runs the
      // finally (client.release()) while COMMIT is still pending, and a
      // COMMIT rejection would then bypass the rollback handler below.
      if (current.rows[0]) return await commitAnd(current.rows[0]);
      if (whereExtra.length > 0) {
        const exists = await client.query(
          'SELECT 1 FROM medication_entries WHERE id = $1 AND user_id = $2',
          [id, userId]
        );
        if ((exists.rowCount ?? 0) > 0) {
          throw new MedicationEntryConflictError('status_conflict');
        }
      }
      await rollback();
      return null;
    }

    const result = await client.query(
      `UPDATE medication_entries SET
         ${updates.join(',\n')},
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2${
         whereExtra.length > 0 ? ` AND ${whereExtra.join(' AND ')}` : ''
       }
       RETURNING ${ENTRY_COLS}`,
      values
    );
    if (result.rows[0])
      return await commitAnd(result.rows[0] as Record<string, unknown>);
    if (whereExtra.length > 0) {
      // The precondition rejected the write. Distinguish the row having
      // vanished (plain not-found, as before) from its status having changed
      // under us (conflict, so the route answers 409 instead of 404).
      const exists = await client.query(
        'SELECT 1 FROM medication_entries WHERE id = $1 AND user_id = $2',
        [id, userId]
      );
      if ((exists.rowCount ?? 0) > 0) {
        throw new MedicationEntryConflictError('status_conflict');
      }
    }
    await rollback();
    return null;
  } catch (error) {
    // A guarded write rolls its transaction back before the error leaves;
    // an unguarded one never opened one.
    if (guarded) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // The connection may already be gone; releasing it resets.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

async function deleteEntry(userId: string, id: string): Promise<boolean> {
  const client = await getClient(userId);
  try {
    // Deleting a counted supplement dose takes its nutrients out of the
    // owner's totals, so the diary boundary has to hold here too - the
    // chat delete tool reaches this function without the REST gate. The
    // gate read and the DELETE share one critical section under the same
    // per-medication advisory lock updateEntry takes, so a concurrent
    // write cannot make the row counted between the check and the delete.
    const keyRead = await client.query(
      'SELECT medication_id FROM medication_entries WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    const medicationId = (
      keyRead.rows[0] as { medication_id?: string } | undefined
    )?.medication_id;
    await client.query('BEGIN');
    if (medicationId) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `medication_entries:${userId}:${medicationId}`,
      ]);
    }
    const guardRead = await client.query(
      `SELECT me.status, me.nutrients_snapshot, m.is_supplement
         FROM medication_entries me
         LEFT JOIN medications m ON m.id = me.medication_id
        WHERE me.id = $1 AND me.user_id = $2`,
      [id, userId]
    );
    const row = guardRead.rows[0] as
      | {
          status: string;
          nutrients_snapshot: unknown;
          is_supplement: boolean | null;
        }
      | undefined;
    if (row) {
      const counts = row.status === 'taken' || row.status === 'prn_taken';
      const carriesNutrition =
        row.is_supplement === true ||
        (row.nutrients_snapshot !== undefined &&
          row.nutrients_snapshot !== null);
      if (counts && carriesNutrition) {
        const diaryAllowed = await canAccessUserData(
          userId,
          'diary',
          signedInUserIdOr(userId),
          client
        );
        if (!diaryAllowed) {
          throw new MedicationEntryDiaryAccessError();
        }
      }
    }
    const result = await client.query(
      'DELETE FROM medication_entries WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    const ok = (result.rowCount ?? 0) > 0;
    await client.query('COMMIT');
    return ok;
  } catch (error) {
    // Roll the transaction back before the error leaves; a failed
    // rollback (the connection is already gone) must not mask it.
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection may already be gone; releasing it resets.
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The row a bare slot decision would act on: the newest non-synced,
 * non-prn row for the slot on the given day - the exact selection the
 * create replay uses. The supplement diary gate inspects THIS row (its
 * status and nutrition history) instead of an arbitrary one, and it
 * passes the handler's resolved day so both queries cast the same
 * string. Terminal precedence mirrors createEntry's governing check: a
 * terminal row that governs the slot is returned untouched and completes
 * no snooze, so the selection prefers it and the gate's snooze test
 * cannot fire on a row the write would never transition. Returns null
 * when the slot holds nothing the write could transition.
 */
export async function slotDecisionRowForGuard(
  userId: string,
  medicationId: string,
  scheduleId: string,
  entryDate?: string | null
): Promise<{
  status: string;
  is_supplement: boolean;
  is_supplement_current: boolean | null;
  schedule_type: string | null;
} | null> {
  const client = await getClient(userId);
  try {
    const res = await client.query(
      `SELECT me.status,
              (m.is_supplement OR me.nutrients_snapshot IS NOT NULL)
                AS is_supplement,
              m.is_supplement AS is_supplement_current,
              ms.schedule_type_id AS schedule_type
         FROM medication_entries me
         LEFT JOIN medications m ON m.id = me.medication_id
         LEFT JOIN medication_schedules ms ON ms.id = me.schedule_id
        WHERE me.user_id = $1 AND me.medication_id = $2
          AND me.schedule_id = $3
          AND me.entry_date = COALESCE($4::date, CURRENT_DATE)
          AND me.status <> 'prn_taken'
          AND (me.source IS NULL OR me.source <> $5)
        ORDER BY (me.status IN ('taken', 'skipped')) DESC,
          me.created_at DESC
        LIMIT 1`,
      [
        userId,
        medicationId,
        scheduleId,
        entryDate ?? null,
        SYNCED_MEDICATION_SOURCE,
      ]
    );
    const row = res.rows[0] as
      | {
          status: string;
          is_supplement: boolean | null;
          is_supplement_current: boolean | null;
          schedule_type: string | null;
        }
      | undefined;
    return row
      ? {
          status: row.status,
          is_supplement: Boolean(row.is_supplement),
          is_supplement_current: row.is_supplement_current ?? null,
          schedule_type: row.schedule_type ?? null,
        }
      : null;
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
  slotDecisionRowForGuard,
};
