/**
 * The health logs' saves that can be made with no connection (#4263).
 */
import {
  deleteCustomMeasurement,
  saveCustomMeasurement,
  upsertCheckIn,
} from '../services/api/measurementsApi';
import type { SaveCustomMeasurementPayload } from '../types/customMeasurements';
import type { CheckInMeasurement } from '../types/measurements';
import {
  createMoodCheckin,
  deleteMoodCheckin,
  updateMoodCheckin,
  type MoodEntry,
} from '../services/api/moodApi';
import type {
  MoodCheckinCreateBody,
  MoodCheckinUpdateBody,
} from '@workspace/shared';
import { getTodayDate } from '../utils/dateUtils';
import { changeOrQueue, createOrQueue, removeOrQueue } from './wellnessEntries';
import { localMoodEntry, withCheckInFields } from './wellnessReads';
import {
  CHECK_IN_UPSERT,
  CUSTOM_MEASUREMENT_SET,
  MOOD_LOG,
  queueWellness,
  sendOrQueue,
  type CheckInFields,
} from './wellnessQueue';

export function saveCheckIn(
  params: { entryDate: string } & CheckInFields,
  /** The day as the screen last read it, shown until the save uploads. */
  current?: CheckInMeasurement
): Promise<CheckInMeasurement> {
  const { entryDate, ...fields } = params;
  return sendOrQueue({
    kind: CHECK_IN_UPSERT,
    entityId: entryDate,
    entryDate,
    payload: { entryDate, fields },
    send: () => upsertCheckIn(params),
    queued: () =>
      withCheckInFields(
        current ?? { entry_date: entryDate },
        entryDate,
        fields
      ),
  });
}

const customEntity = (date: string, categoryId: string) =>
  `${date}:${categoryId}`;

export async function saveDailyCustomMeasurement(
  payload: SaveCustomMeasurementPayload
): Promise<void> {
  const send = async () => {
    await saveCustomMeasurement(payload);
  };
  // Only a once-a-day value is safe to repeat; a timed one adds a row.
  if (payload.entry_hour != null || payload.entry_timestamp || payload.notes) {
    return send();
  }
  await sendOrQueue<void>({
    kind: CUSTOM_MEASUREMENT_SET,
    entityId: customEntity(payload.entry_date, payload.category_id),
    entryDate: payload.entry_date,
    payload: {
      entryDate: payload.entry_date,
      categoryId: payload.category_id,
      value: payload.value,
      source: payload.source,
    },
    send,
    queued: () => undefined,
  });
}

export async function clearDailyCustomMeasurement(params: {
  id: string;
  entryDate: string;
  categoryId: string;
}): Promise<void> {
  const { id, entryDate, categoryId } = params;
  const entityId = customEntity(entryDate, categoryId);
  // An entry only the phone has: there is no server id to remove.
  const local = id.startsWith('pending-');
  const payload = {
    entryDate,
    categoryId,
    value: null,
    ...(!local && { entryId: id }),
  };
  if (
    local &&
    (await queueWellness(CUSTOM_MEASUREMENT_SET, entityId, entryDate, payload))
  ) {
    return;
  }
  await sendOrQueue<void>({
    kind: CUSTOM_MEASUREMENT_SET,
    entityId,
    entryDate,
    payload,
    send: () => deleteCustomMeasurement(id),
    queued: () => undefined,
  });
}

export function createCheckin(body: MoodCheckinCreateBody): Promise<MoodEntry> {
  const entryDate = body.entry_date ?? getTodayDate();
  // The day and time are fixed now, not when it happens to upload.
  const fixed: MoodCheckinCreateBody = {
    ...body,
    entry_date: entryDate,
    entry_timestamp: body.entry_timestamp ?? new Date().toISOString(),
  };
  return createOrQueue({
    kind: MOOD_LOG,
    entryDate,
    body: fixed,
    send: (clientId) => createMoodCheckin({ ...fixed, client_id: clientId }),
    queued: (id) => localMoodEntry(fixed, id),
  });
}

export function updateCheckin(
  id: string,
  body: MoodCheckinUpdateBody
): Promise<MoodEntry> {
  return changeOrQueue({
    kind: MOOD_LOG,
    id,
    entryDate: body.entry_date ?? getTodayDate(),
    change: { patch: body },
    send: () => updateMoodCheckin(id, body),
    queued: () => localMoodEntry(body, id),
  });
}

export function deleteCheckin(id: string): Promise<void> {
  return removeOrQueue({
    kind: MOOD_LOG,
    id,
    entryDate: getTodayDate(),
    send: () => deleteMoodCheckin(id),
  });
}
