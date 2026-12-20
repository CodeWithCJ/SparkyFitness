import type {
  AppleWorkoutZoneDuration,
  CreateFitnessTestBody,
} from '@workspace/shared';
import type {
  RecordedHeartRate,
  RecordingSession,
} from '../services/gpsRecordingService';
import type { RecordingSaveProgress } from '../services/gpsRecordingSave';
import { addLog } from '../services/LogService';
import type { IndoorDistanceEstimate } from '../services/stepDistance';
import { getActiveServerConfigId } from '../services/storage';
import type { RecordedPoint } from '../utils/gpsRecording';
import { getDeviceTimezone, toLocalDateString } from '../utils/dateUtils';
import { newUuid } from '../utils/ids';
import { accountGeneration, savedCopyReadable } from './accountGeneration';
import { getOfflineDb } from './db';
import { notifyOutboxChanged } from './events';
import {
  deleteUnconfirmedForEntity,
  enqueueOutbox,
  getOutboxRow,
  listOutboxByKind,
  listUnconfirmedOutbox,
  updateOutboxRow,
} from './outbox';
import { signedInUserId } from './syncEngine';
import type { OfflineDb } from './types';

/** A finished phone recording: its entry, route and heart rate. */
export const RUN_SAVE = 'run.save';
/** Ticks a training-program workout off once the run is on the server. */
export const RUN_PROGRAM_TICK = 'run.program_tick';
/** Files a fitness test against the run once it is on the server. */
export const RUN_FITNESS_TEST = 'run.fitness_test';

/** Removes a run from the server that the person deleted after it got there. */
export const RUN_DELETE = 'run.delete';

/** The payload shape of the four kinds above, as this build writes them. */
export const RUN_PAYLOAD_VERSION = 1;

/** Payload of a `run.save` row for a run the phone recorded itself. */
export interface QueuedRecordingPayload {
  source: 'gps';
  /** The entry's id, made on the phone; every attempt creates it under this. */
  entryId: string;
  session: RecordingSession;
  points: RecordedPoint[];
  distanceUnit: 'km' | 'miles';
  indoorDistanceKm: number | null;
  indoorEstimate: IndoorDistanceEstimate | null;
  acceptedIndoorEstimate: boolean;
  heartRate: RecordedHeartRate[];
  appleZones: AppleWorkoutZoneDuration[] | null;
  /** What earlier attempts already did, so the next one carries on. */
  progress: RecordingSaveProgress;
  /** The local day, time and zone when the run was queued; absent on older rows. */
  recordedAt?: { entryDate: string; entryTime: string; timezone: string };
}

/** Payload of a `run.program_tick` row. */
export interface QueuedProgramTickPayload {
  programId: string;
  index: number;
  /** The local day the run started on. */
  day: string;
  entryId: string;
}

/** Payload of a `run.fitness_test` row: the request, entry id filled in. */
export interface QueuedFitnessTestPayload {
  body: CreateFitnessTestBody;
}

export interface QueueRecordedRunInput {
  session: RecordingSession;
  points: readonly RecordedPoint[];
  distanceUnit: 'km' | 'miles';
  indoorDistanceKm: number | null;
  indoorEstimate: IndoorDistanceEstimate | null;
  acceptedIndoorEstimate: boolean;
  heartRate: readonly RecordedHeartRate[];
  appleZones: AppleWorkoutZoneDuration[] | null;
  /** A completed fitness test to file once the run is uploaded. */
  fitnessTest: Omit<CreateFitnessTestBody, 'exercise_entry_id'> | null;
  /** The program workout to tick off once the run is uploaded. */
  programTick: { programId: string; index: number } | null;
  /**
   * `accountGeneration()` from when the save began. Nothing is queued once the
   * account has changed since, so a run never goes up under another account.
   */
  askedUnder?: number;
}

/**
 * Keeps a finished phone recording, with the follow-ups that need its entry
 * (program tick, fitness test), in the upload queue so the recording can be
 * cleared while the server cannot be reached. The follow-ups wait for the run.
 *
 * Resolves the entry id the run will have, or null when nothing was written;
 * the caller must keep the recording in that case.
 */
export async function queueRecordedRun(
  input: QueueRecordedRunInput
): Promise<{ entryId: string; entryDate: string } | null> {
  try {
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return null;
    // The saved identity is only trusted once an account change has finished
    // clearing the previous account's copy.
    if (!(await savedCopyReadable())) return null;
    const db = await getOfflineDb();
    const userId = await signedInUserId(db, serverConfigId);
    if (
      input.askedUnder !== undefined &&
      accountGeneration() !== input.askedUnder
    ) {
      return null;
    }
    // With no signed-in account the upload would be parked as failed and never
    // sent, so nothing is queued and the caller keeps the recording.
    if (userId === null || userId === undefined) return null;
    // An earlier attempt that already created the entry hands its id on; a
    // recording from an older build has none of its own, so one is made now.
    const entryId =
      input.session.savedEntryId ?? input.session.entryClientId ?? newUuid();
    const startedAt = new Date(input.session.startedAt);
    const entryDate = toLocalDateString(startedAt);
    const clockPart = (value: number) => String(value).padStart(2, '0');
    const payload: QueuedRecordingPayload = {
      source: 'gps',
      entryId,
      session: input.session,
      points: [...input.points],
      distanceUnit: input.distanceUnit,
      indoorDistanceKm: input.indoorDistanceKm,
      indoorEstimate: input.indoorEstimate,
      acceptedIndoorEstimate: input.acceptedIndoorEstimate,
      heartRate: [...input.heartRate],
      appleZones: input.appleZones,
      progress: input.session.savedEntryId
        ? { entryId, form: input.session.savedForm ?? null }
        : {},
      recordedAt: {
        entryDate,
        entryTime: `${clockPart(startedAt.getHours())}:${clockPart(startedAt.getMinutes())}`,
        timezone: getDeviceTimezone(),
      },
    };
    await db.transaction(async (tx) => {
      const saveRowId = await enqueueOutbox(tx, {
        id: newUuid(),
        serverConfigId,
        userId,
        kind: RUN_SAVE,
        entityId: entryId,
        entryDate,
        payload,
        payloadVersion: RUN_PAYLOAD_VERSION,
      });
      if (input.programTick) {
        await enqueueOutbox(tx, {
          id: newUuid(),
          serverConfigId,
          userId,
          kind: RUN_PROGRAM_TICK,
          entityId: `run-program:${entryId}`,
          dependsOn: saveRowId,
          entryDate,
          payload: {
            ...input.programTick,
            day: entryDate,
            entryId,
          } satisfies QueuedProgramTickPayload,
          payloadVersion: RUN_PAYLOAD_VERSION,
        });
      }
      if (input.fitnessTest) {
        await enqueueOutbox(tx, {
          id: newUuid(),
          serverConfigId,
          userId,
          kind: RUN_FITNESS_TEST,
          entityId: `run-test:${entryId}`,
          dependsOn: saveRowId,
          entryDate,
          payload: {
            body: { ...input.fitnessTest, exercise_entry_id: entryId },
          } satisfies QueuedFitnessTestPayload,
          payloadVersion: RUN_PAYLOAD_VERSION,
        });
      }
    });
    notifyOutboxChanged();
    return { entryId, entryDate };
  } catch (error) {
    addLog(`[Offline] Could not queue the run: ${error}`, 'ERROR');
    return null;
  }
}

/** What removing a waiting run came to. */
export type DiscardOutcome =
  /** It was only on the phone and is gone. */
  | { outcome: 'removed'; entryDate: string | null }
  /** An attempt had put it on the server; the rest of its upload is dropped. */
  | { outcome: 'on_server'; entryDate: string | null }
  | { outcome: 'none' };

/**
 * Removes a run still waiting to upload, with the follow-ups waiting for it.
 * A run an attempt already created on the server is `on_server`: the caller
 * queues its removal there with {@link queueRunDelete}.
 */
export async function discardQueuedRun(
  entryId: string
): Promise<DiscardOutcome> {
  try {
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return { outcome: 'none' };
    const askedUnder = accountGeneration();
    // Nothing is removed for an account that is not known to be the one
    // signed in: the removal would be queued with no owner and never sent.
    if (!(await savedCopyReadable())) return { outcome: 'none' };
    const db = await getOfflineDb();
    const userId = await signedInUserId(db, serverConfigId);
    if (userId === null || accountGeneration() !== askedUnder) {
      return { outcome: 'none' };
    }
    const row = (await listUnconfirmedOutbox(db, serverConfigId)).find(
      (candidate) =>
        candidate.kind === RUN_SAVE &&
        candidate.entityId === entryId &&
        candidate.userId === userId
    );
    if (!row) return { outcome: 'none' };
    // Decided inside the transaction that removes the row: an attempt may have
    // started since it was read, and a create whose answer never arrived has
    // no saved entry id yet. Either may have made the entry, so the removal
    // is queued in the same step, never as a second one that could be lost.
    const onServer = await db.transaction(async (tx) => {
      const current = (await getOutboxRow(tx, row.id)) ?? row;
      const saved = current.payload as QueuedRecordingPayload;
      const maybeOnServer =
        Boolean(saved.progress?.entryId) ||
        current.status === 'sending' ||
        current.attempts > 0;
      await deleteUnconfirmedForEntity(tx, serverConfigId, entryId, userId);
      if (maybeOnServer) {
        await enqueueRunDelete(
          tx,
          serverConfigId,
          entryId,
          row.entryDate,
          saved.progress?.entryId ?? entryId
        );
      }
      return maybeOnServer;
    });
    notifyOutboxChanged();
    return {
      outcome: onServer ? 'on_server' : 'removed',
      entryDate: row.entryDate,
    };
  } catch (error) {
    addLog(`[Offline] Could not discard the run: ${error}`, 'ERROR');
    return { outcome: 'none' };
  }
}

/** Writes the removal row; a second one for the same run replaces the first. */
async function enqueueRunDelete(
  db: OfflineDb,
  serverConfigId: string,
  entryId: string,
  entryDate: string | null,
  // The entry's id on the server: the phone's own, unless an older server
  // made its own and an attempt saved it.
  serverEntryId: string = entryId
): Promise<void> {
  await enqueueOutbox(db, {
    id: newUuid(),
    serverConfigId,
    userId: await signedInUserId(db, serverConfigId),
    kind: RUN_DELETE,
    entityId: entryId,
    entryDate,
    payload: { id: serverEntryId },
    payloadVersion: RUN_PAYLOAD_VERSION,
  });
}

/**
 * Queues the removal of a run that reached the server, for a person who
 * deletes it from the Diary while its upload was still going on. The Diary
 * hides it at once (`OfflineDiaryDay.deleted`). True once the row is written.
 */
export async function queueRunDelete(
  entryId: string,
  entryDate: string | null,
  // The entry's id on the server, when it is not the one the Diary shows.
  serverEntryId: string = entryId
): Promise<boolean> {
  try {
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return false;
    const db = await getOfflineDb();
    await enqueueRunDelete(
      db,
      serverConfigId,
      entryId,
      entryDate,
      serverEntryId
    );
    notifyOutboxChanged();
    return true;
  } catch (error) {
    addLog(`[Offline] Could not queue the removal: ${error}`, 'ERROR');
    return false;
  }
}

/** What became of Apple's heart rate zones for a run that was queued. */
export type QueuedZonesOutcome =
  /** The run still waits: the zones are kept with it and go up with it. */
  | { outcome: 'queued' }
  /** The run is on the server already; the zones are posted to its entry. */
  | { outcome: 'on_server'; entryId: string }
  | { outcome: 'none' };

/**
 * Apple sends a workout's zones after the run ends, so a run that was queued
 * can get them late. While the run waits they are added to its row; once it
 * has uploaded the caller posts them to the entry itself.
 */
export async function noteZonesForQueuedRun(
  recordingId: string,
  zones: AppleWorkoutZoneDuration[]
): Promise<QueuedZonesOutcome> {
  try {
    const serverConfigId = await getActiveServerConfigId();
    if (!serverConfigId) return { outcome: 'none' };
    const db = await getOfflineDb();
    // Written only onto the version just read: an upload attempt saving its
    // progress meanwhile makes this a no-op, so it reads and writes again.
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = (await listOutboxByKind(db, serverConfigId, RUN_SAVE))
        .reverse()
        .find(
          (candidate) =>
            (candidate.payload as QueuedRecordingPayload).session?.id ===
            recordingId
        );
      if (!row) return { outcome: 'none' };
      const payload = row.payload as QueuedRecordingPayload;
      if (row.status === 'synced') {
        return {
          outcome: 'on_server',
          entryId: payload.progress?.entryId ?? payload.entryId,
        };
      }
      const written = await updateOutboxRow(
        db,
        row.id,
        { payload: { ...payload, appleZones: zones } },
        undefined,
        { onlyIfUpdatedAt: row.updatedAt }
      );
      if (written) {
        // An attempt that has the entry is past the point of reading the row
        // again, so the caller posts these zones to the entry itself.
        const entryId = payload.progress?.entryId;
        return row.status === 'sending' && entryId
          ? { outcome: 'on_server', entryId }
          : { outcome: 'queued' };
      }
    }
    return { outcome: 'none' };
  } catch (error) {
    addLog(`[Offline] Could not keep the heart rate zones: ${error}`, 'ERROR');
    return { outcome: 'none' };
  }
}
