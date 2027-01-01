import { ensureCustomCategory } from './customCategory';
/**
 * The health logs' saves that can be made with no connection (#4263).
 */
import {
  deleteCustomMeasurement,
  saveCustomMeasurement,
  upsertCheckIn,
} from '../services/api/measurementsApi';
import type {
  SaveCustomCategoryPayload,
  SaveCustomMeasurementPayload,
} from '../types/customMeasurements';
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
import { accountGeneration } from './accountGeneration';
import { serverForSave } from './serverForSave';
import {
  CHECK_IN_UPSERT,
  CUSTOM_MEASUREMENT_SET,
  NEW_CATEGORY_PREFIX,
  waitingRow,
  waitingRows,
  type CustomMeasurementPayload,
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

/** What a category still only on the phone needs to be added, if it waits. */
async function waitingCategory(
  categoryId: string
): Promise<SaveCustomCategoryPayload | undefined> {
  if (!categoryId?.startsWith(NEW_CATEGORY_PREFIX)) return undefined;
  const rows = await waitingRows(CUSTOM_MEASUREMENT_SET);
  return rows
    .map((row) => row.payload as CustomMeasurementPayload)
    .find((waiting) => waiting.categoryId === categoryId && waiting.category)
    ?.category;
}

export async function saveDailyCustomMeasurement(
  payload: SaveCustomMeasurementPayload
): Promise<void> {
  // Taken before the first wait, so a save cannot move to another account.
  const startedUnder = accountGeneration();
  const send = async () => {
    await saveCustomMeasurement(payload, await serverForSave(startedUnder));
  };
  // Only a once-a-day value is safe to repeat; a timed one adds a row.
  if (payload.entry_hour != null || payload.entry_timestamp || payload.notes) {
    return send();
  }
  const entityId = customEntity(payload.entry_date, payload.category_id);
  // A category still only on the phone keeps what is needed to add it.
  const category = await waitingCategory(payload.category_id);
  await sendOrQueue<void>({
    kind: CUSTOM_MEASUREMENT_SET,
    entityId,
    entryDate: payload.entry_date,
    startedUnder,
    payload: {
      entryDate: payload.entry_date,
      categoryId: payload.category_id,
      value: payload.value,
      source: payload.source,
      ...(payload.expected_unit !== undefined && {
        expectedUnit: payload.expected_unit,
      }),
      ...(category && { category }),
    },
    send,
    queued: () => undefined,
  });
}

/**
 * A once-a-day score in a category that may not exist yet, such as a GLP-1
 * check-in's.
 */
export async function saveScore(params: {
  entryDate: string;
  categoryId?: string | number;
  category: SaveCustomCategoryPayload;
  value: string;
  /** Told the id of a category this save added. */
  onCategory?: (id: string) => void;
  /** The account a save of several scores was started for. */
  startedUnder?: number;
}): Promise<void> {
  const { entryDate, category, value, onCategory } = params;
  const startedUnder = params.startedUnder ?? accountGeneration();
  // While a score for this category waits under its phone id, later ones join
  // it, so the older one cannot upload over them.
  const phoneId = `${NEW_CATEGORY_PREFIX}${category.name}`;
  const waiting = await waitingRow(
    CUSTOM_MEASUREMENT_SET,
    customEntity(entryDate, phoneId)
  );
  const categoryId =
    !waiting && params.categoryId ? String(params.categoryId) : phoneId;
  const isNew = categoryId.startsWith(NEW_CATEGORY_PREFIX);
  await sendOrQueue<void>({
    kind: CUSTOM_MEASUREMENT_SET,
    entityId: customEntity(entryDate, categoryId),
    entryDate,
    startedUnder,
    payload: { entryDate, categoryId, value, ...(isNew && { category }) },
    send: async () => {
      // The category and the score go to the same account.
      const config = await serverForSave(startedUnder);
      let storedId = categoryId;
      if (isNew) {
        storedId = await ensureCustomCategory(category, config);
        onCategory?.(storedId);
      }
      await saveCustomMeasurement(
        {
          category_id: storedId,
          value,
          entry_date: entryDate,
          entry_hour: null,
          entry_timestamp: new Date().toISOString(),
          notes: '',
        },
        config
      );
    },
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
  const startedUnder = accountGeneration();
  // Kept, so a value saved again after the clear can still add the category.
  const category = await waitingCategory(categoryId);
  const payload = {
    entryDate,
    categoryId,
    value: null,
    ...(category && { category }),
    ...(!local && { entryId: id }),
  };
  if (
    local &&
    (await queueWellness(
      CUSTOM_MEASUREMENT_SET,
      entityId,
      entryDate,
      payload,
      startedUnder
    ))
  ) {
    return;
  }
  await sendOrQueue<void>({
    kind: CUSTOM_MEASUREMENT_SET,
    entityId,
    entryDate,
    startedUnder,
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
