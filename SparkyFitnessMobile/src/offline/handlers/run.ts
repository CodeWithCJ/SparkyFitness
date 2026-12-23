import { invalidateExerciseCache } from '../../hooks/invalidateExerciseCache';
import { queryClient } from '../../hooks/queryClient';
import { saveFitnessTest } from '../../services/fitnessTestService';
import { saveRecordedActivity } from '../../services/gpsRecordingSave';
import { addLog } from '../../services/LogService';
import { completeProgramWorkout } from '../../services/runProgramService';
import { serverMayBeDown } from '../../utils/serverErrors';
import { ApiError } from '../../services/api/errors';
import { getOfflineDb } from '../db';
import {
  attachExerciseEntryWatchTelemetry,
  deleteExerciseEntry,
} from '../../services/api/exerciseApi';
import {
  getOutboxRow,
  listUnconfirmedOutbox,
  updateOutboxRow,
} from '../outbox';
import { sendResultFromError } from '../syncEngine';
import type {
  OutboxHandler,
  OutboxRow,
  SendContext,
  SendResult,
} from '../types';
import {
  RUN_DELETE,
  RUN_FITNESS_TEST,
  RUN_PAYLOAD_VERSION,
  RUN_PROGRAM_TICK,
  RUN_SAVE,
  type QueuedFitnessTestPayload,
  type QueuedProgramTickPayload,
  type QueuedRecordingPayload,
} from '../runHandOver';
import { registerOutboxHandler } from './registry';

const refreshDiary = (row: OutboxRow) => {
  if (row.entryDate) invalidateExerciseCache(queryClient, row.entryDate);
};

/**
 * A server older than the offline upload ignores the id the phone made and
 * gives the entry its own. The follow-ups (program tick, fitness test, a later
 * delete) were queued under the phone's id, so they are pointed at the
 * server's before they are sent.
 */
async function pointFollowUpsAt(
  row: OutboxRow,
  phoneId: string,
  serverId: string
): Promise<void> {
  const db = await getOfflineDb();
  for (const other of await listUnconfirmedOutbox(db, row.serverConfigId)) {
    if (
      other.kind === RUN_PROGRAM_TICK &&
      other.entityId === `run-program:${phoneId}`
    ) {
      const tick = other.payload as QueuedProgramTickPayload;
      await updateOutboxRow(db, other.id, {
        payload: { ...tick, entryId: serverId },
      });
    } else if (
      other.kind === RUN_FITNESS_TEST &&
      other.entityId === `run-test:${phoneId}`
    ) {
      const test = other.payload as QueuedFitnessTestPayload;
      await updateOutboxRow(db, other.id, {
        payload: { body: { ...test.body, exercise_entry_id: serverId } },
      });
    } else if (other.kind === RUN_DELETE && other.entityId === phoneId) {
      await updateOutboxRow(db, other.id, { payload: { id: serverId } });
    }
  }
}

/**
 * Sends a recorded run: the entry (created under the id the phone made, so a
 * repeat finds it), the shoe, the route and the heart rate. What each attempt
 * got done is written back to the row as it goes, so a connection lost half
 * way carries on from there instead of starting again.
 */
async function sendRecordedRun(
  row: OutboxRow,
  context?: SendContext
): Promise<SendResult> {
  const payload = row.payload as QueuedRecordingPayload;
  try {
    const saved = await saveRecordedActivity(
      payload.session,
      payload.points,
      payload.distanceUnit,
      payload.indoorDistanceKm,
      payload.indoorEstimate,
      payload.acceptedIndoorEstimate,
      {
        clientEntryId: payload.entryId,
        heartRate: payload.heartRate,
        appleZones: payload.appleZones,
        recordedAt: payload.recordedAt,
        resume: payload.progress,
        onProgress: async (progress) => {
          // Merged into the stored payload, not this attempt's copy of it:
          // heart-rate zones Apple sent after the run was queued may have been
          // added to the row meanwhile. Only while this attempt owns the row.
          // A write that lands between the read and this one (the zones) makes
          // this one a no-op, so it reads again and merges again.
          const db = await getOfflineDb();
          for (let attempt = 0; attempt < 5; attempt++) {
            const current = await getOutboxRow(db, row.id);
            if (!current || current.status !== 'sending') return;
            const latest = current.payload as QueuedRecordingPayload;
            const written = await updateOutboxRow(
              db,
              row.id,
              { payload: { ...latest, progress } },
              undefined,
              { onlyIfStatus: 'sending', onlyIfUpdatedAt: current.updatedAt }
            );
            if (written) return;
          }
        },
      }
    );
    if (saved.entryId !== payload.entryId) {
      await pointFollowUpsAt(row, payload.entryId, saved.entryId);
    }
    // Apple's zones can arrive while the upload is running; they were added to
    // the row, not to what was just sent, so they are sent now. The row is read
    // again after each send, so zones that came in meanwhile are sent too, and
    // a failed send keeps the run waiting rather than confirming it.
    let sent = JSON.stringify(payload.appleZones);
    for (let round = 0; round < 3; round++) {
      const afterRow = await getOutboxRow(await getOfflineDb(), row.id);
      const after = afterRow?.payload as QueuedRecordingPayload | undefined;
      if (!after?.appleZones || JSON.stringify(after.appleZones) === sent) {
        break;
      }
      await attachExerciseEntryWatchTelemetry(
        saved.entryId,
        { appleZones: after.appleZones },
        context?.serverConfig
      );
      sent = JSON.stringify(after.appleZones);
    }
    return { outcome: 'synced' };
  } catch (error) {
    return sendResultFromError(error);
  }
}

/**
 * A follow-up the server refuses for good (the program moved on, the test
 * was already filed) is not worth keeping: the run itself is uploaded. Only
 * a lost connection or a refused sign-in keeps it waiting.
 */
function followUpResult(error: unknown, what: string): SendResult {
  if (
    serverMayBeDown(error) ||
    (error instanceof ApiError && error.statusCode === 401)
  ) {
    return sendResultFromError(error);
  }
  addLog(`[Offline] ${what} was refused and is dropped: ${error}`, 'WARNING');
  return { outcome: 'synced' };
}

async function sendProgramTick(row: OutboxRow): Promise<SendResult> {
  const { programId, index, day, entryId } =
    row.payload as QueuedProgramTickPayload;
  try {
    await completeProgramWorkout(programId, index, day, entryId);
    return { outcome: 'synced' };
  } catch (error) {
    return followUpResult(error, 'The program workout tick');
  }
}

async function sendFitnessTest(row: OutboxRow): Promise<SendResult> {
  const { body } = row.payload as QueuedFitnessTestPayload;
  try {
    await saveFitnessTest(body);
    return { outcome: 'synced' };
  } catch (error) {
    return followUpResult(error, 'The fitness test');
  }
}

/** Removes a run from the server that the person deleted after it got there. */
async function sendRunDelete(row: OutboxRow): Promise<SendResult> {
  try {
    // The payload holds the entry's id on the server, which is not the one the
    // row is keyed by when an older server made its own.
    const { id } = row.payload as { id?: string };
    await deleteExerciseEntry(id ?? row.entityId);
    return { outcome: 'synced' };
  } catch (error) {
    // Already gone is what was asked for.
    if (error instanceof ApiError && error.statusCode === 404) {
      return { outcome: 'synced' };
    }
    return sendResultFromError(error);
  }
}

const base = {
  payloadVersion: RUN_PAYLOAD_VERSION,
  // Version 1 is the first shape; nothing older exists to convert.
  upgrade: (payload: unknown) => payload,
  onSynced: refreshDiary,
};

const handlers: OutboxHandler[] = [
  { ...base, kind: RUN_SAVE, send: sendRecordedRun },
  { ...base, kind: RUN_PROGRAM_TICK, send: sendProgramTick },
  { ...base, kind: RUN_FITNESS_TEST, send: sendFitnessTest },
  { ...base, kind: RUN_DELETE, send: sendRunDelete },
];

/** Makes queued runs sendable. Called once at app start. */
export function registerRunHandlers(): void {
  handlers.forEach(registerOutboxHandler);
}
