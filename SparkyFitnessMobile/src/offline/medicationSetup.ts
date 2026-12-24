/**
 * Adding, changing and removing medications, schedules, pens, titration steps
 * and stock with no connection (#4263). The phone picks each new item's id and
 * the server keeps it, so anything saved against it offline already points at
 * it, and a create sent twice answers with the same item.
 */
import {
  stockUnitsForDose,
  type CreateMedicationInput,
  type CreateScheduleInput,
  type Medication,
  type MedicationDetail,
  type MedicationPen,
  type MedicationSchedule,
  type TitrationStep,
  type UpdateMedicationInput,
  type UpdateMedicationStockInput,
  type UpdateScheduleInput,
  type UpdateTitrationStepInput,
} from '@workspace/shared';
import {
  createMedication,
  createPen,
  createSchedule,
  createTitrationStep,
  deleteMedication,
  deletePen,
  deleteSchedule,
  deleteTitrationStep,
  updateMedication,
  updateMedicationStock,
  updatePen,
  updateSchedule,
  updateTitrationStep,
} from '../services/api/medicationsApi';
import { ensureCatalogNutrients } from '../services/api/customNutrientsApi';
import { ApiError } from '../services/api/errors';
import type { ServerConfig } from '../services/storage';
import { getTodayDate } from '../utils/dateUtils';
import { newUuid } from '../utils/ids';
import { getActiveServerConfigId } from '../services/storage';
import { getOfflineDb } from './db';
import { notifyOutboxChanged } from './events';
import { deleteUnconfirmedUnlessSending } from './outbox';
import type { OutboxRow } from './types';
import {
  INJECTION_LOG,
  dropUnsent,
  MEDICATION_DOSE_SET,
  MEDICATION_PRN_LOG,
  MEDICATION_SETUP,
  PEN_SETUP,
  SCHEDULE_SETUP,
  sendOrQueue,
  STOCK_REFILL,
  STOCK_SET,
  TITRATION_SETUP,
  waitingRow,
  waitingRows,
  type DosePayload,
  type PrnDosePayload,
  type SetupPayload,
} from './wellnessQueue';

export type PenBody = Partial<Omit<MedicationPen, 'id' | 'medication_id'>>;
export type TitrationBody = UpdateTitrationStepInput;
/** Catalog nutrients a supplement needs, by catalog id, with the name shown. */
export type CatalogNames = Record<string, string>;

export type MedicationCreate = CreateMedicationInput & {
  schedules?: CreateScheduleInput[];
  catalog?: CatalogNames;
};

// --- Saving -----------------------------------------------------------------

type Nutrients = NonNullable<UpdateMedicationInput['nutrients']>;

/**
 * Sets up the catalog nutrients a supplement uses, and stores its amounts
 * under the names the server answers with: one it already had can differ.
 */
export async function withCatalog<T extends { nutrients?: Nutrients }>(
  body: T & { catalog?: CatalogNames },
  serverConfig?: ServerConfig
): Promise<T> {
  const { catalog, ...request } = body;
  if (!catalog || Object.keys(catalog).length === 0) return request as T;
  const { resolved } = await ensureCatalogNutrients(
    Object.keys(catalog),
    serverConfig
  );
  const custom = { ...(body.nutrients?.custom_nutrients ?? {}) };
  for (const entry of resolved) {
    const local = catalog[entry.catalogId];
    if (entry.fixedField || local === entry.name || !(local in custom)) {
      continue;
    }
    // Two amounts under one name add up, as in the editor.
    custom[entry.name] = (custom[entry.name] ?? 0) + custom[local];
    delete custom[local];
  }
  return {
    ...request,
    nutrients: { ...body.nutrients, custom_nutrients: custom },
  } as unknown as T;
}

function save<T>(options: {
  kind: string;
  id: string;
  payload: SetupPayload;
  send: () => Promise<T>;
  queued: () => T;
}): Promise<T> {
  const { kind, id, payload, send, queued } = options;
  return sendOrQueue({
    kind,
    entityId: id,
    entryDate: getTodayDate(),
    payload,
    send,
    queued,
  });
}

const MEDICATION_KINDS = [
  MEDICATION_SETUP,
  SCHEDULE_SETUP,
  PEN_SETUP,
  TITRATION_SETUP,
  STOCK_SET,
  STOCK_REFILL,
  MEDICATION_DOSE_SET,
  MEDICATION_PRN_LOG,
  INJECTION_LOG,
];

/**
 * Forgets what is waiting to be added to or logged against a medication that
 * is being deleted: the server removes all of that with it. A row on its way
 * up is left alone.
 */
async function dropReferences(id: string): Promise<void> {
  const db = await getOfflineDb();
  const serverConfigId = await getActiveServerConfigId();
  if (!serverConfigId) return;
  let removed = false;
  // Only rows that can point at a medication: a note may quote anything.
  for (const row of await waitingRows(...MEDICATION_KINDS)) {
    const own = row.kind === MEDICATION_SETUP && row.entityId === id;
    if (
      !own &&
      (row.entityId.includes(id) ||
        JSON.stringify(row.payload ?? '').includes(id))
    ) {
      const result = await deleteUnconfirmedUnlessSending(
        db,
        serverConfigId,
        row.entityId
      );
      removed ||= result === 'deleted';
    }
  }
  if (removed) notifyOutboxChanged();
}

async function remove(
  kind: string,
  id: string,
  medicationId: string,
  send: () => Promise<unknown>
): Promise<void> {
  const waiting = await waitingRow(kind, id);
  const adding = (waiting?.payload as SetupPayload | undefined)?.create;
  // Only the phone ever had it: nothing needs to be told.
  const unsent = !!waiting && !!adding && (await dropUnsent(waiting));
  if (kind === MEDICATION_SETUP) await dropReferences(id);
  if (unsent) return;
  await save<unknown>({
    kind,
    id,
    payload: { medicationId, deleted: true },
    send,
    queued: () => undefined,
  });
}

function localSchedule(
  body: CreateScheduleInput | UpdateScheduleInput,
  id: string,
  medicationId: string
): MedicationSchedule {
  const now = new Date().toISOString();
  return {
    schedule_type_id: 'daily',
    time_of_day: null,
    dose_amount: null,
    days_of_week: null,
    interval_days: null,
    day_of_month: null,
    cycle_on_days: null,
    cycle_off_days: null,
    prn_reason: null,
    prn_max_per_day: null,
    with_meal: null,
    start_date: null,
    end_date: null,
    active: true,
    created_at: now,
    updated_at: now,
    ...body,
    id,
    medication_id: medicationId,
  } as MedicationSchedule;
}

function localMedication(
  body: MedicationCreate | UpdateMedicationInput,
  id: string
): MedicationDetail {
  const { schedules, catalog, ...fields } = body as MedicationCreate;
  return {
    user_id: '',
    display_name: null,
    type_id: null,
    route_id: null,
    strength_value: null,
    strength_unit: null,
    dose_amount: null,
    dose_unit: null,
    reason_text: null,
    effectiveness_rating: null,
    color: null,
    icon: null,
    photo_path: null,
    is_active: true,
    is_quick: false,
    is_glp1: false,
    notes: null,
    source: 'manual',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...fields,
    id,
    schedules: (schedules ?? []).map((schedule) =>
      localSchedule(schedule, schedule.id ?? id, id)
    ),
  } as MedicationDetail;
}

export function addMedication(body: MedicationCreate): Promise<Medication> {
  const id = newUuid();
  const create: MedicationCreate = {
    ...body,
    id,
    ...(body.schedules && {
      schedules: body.schedules.map((schedule) => ({
        ...schedule,
        id: newUuid(),
      })),
    }),
  };
  return save<Medication>({
    kind: MEDICATION_SETUP,
    id,
    payload: { medicationId: id, create },
    send: async () => createMedication(await withCatalog(create)),
    queued: () => localMedication(create, id),
  });
}

export function changeMedication(
  id: string,
  body: UpdateMedicationInput,
  catalog?: CatalogNames
): Promise<Medication> {
  return save<Medication>({
    kind: MEDICATION_SETUP,
    id,
    payload: {
      medicationId: id,
      patch: { ...body, ...(catalog && { catalog }) },
    },
    send: async () =>
      updateMedication(id, await withCatalog({ ...body, catalog })),
    queued: () => localMedication(body, id),
  });
}

export function removeMedication(id: string): Promise<void> {
  return remove(MEDICATION_SETUP, id, id, () => deleteMedication(id));
}

export function addSchedule(
  medicationId: string,
  body: CreateScheduleInput
): Promise<MedicationSchedule> {
  const id = newUuid();
  const create = { ...body, id };
  return save({
    kind: SCHEDULE_SETUP,
    id,
    payload: { medicationId, create },
    send: () => createSchedule(medicationId, create),
    queued: () => localSchedule(create, id, medicationId),
  });
}

export function changeSchedule(
  id: string,
  medicationId: string,
  body: UpdateScheduleInput
): Promise<MedicationSchedule> {
  return save({
    kind: SCHEDULE_SETUP,
    id,
    payload: { medicationId, patch: body },
    send: () => updateSchedule(id, body),
    queued: () => localSchedule(body, id, medicationId),
  });
}

export function removeSchedule(
  id: string,
  medicationId: string
): Promise<void> {
  return remove(SCHEDULE_SETUP, id, medicationId, () => deleteSchedule(id));
}

function localPen(
  body: PenBody,
  id: string,
  medicationId: string
): MedicationPen {
  return {
    kind: 'pen',
    label: null,
    dose_mg: null,
    concentration_mg_ml: null,
    volume_ml: null,
    doses_total: null,
    doses_used: 0,
    status: 'sealed',
    opened_at: null,
    expiry_date: null,
    bud_date: null,
    reorder_flag: false,
    reorder_threshold: null,
    notes: null,
    ...body,
    id,
    medication_id: medicationId,
  };
}

export function addPen(
  medicationId: string,
  body: PenBody
): Promise<MedicationPen> {
  const id = newUuid();
  const create = { ...body, id };
  return save({
    kind: PEN_SETUP,
    id,
    payload: { medicationId, create },
    send: () => createPen(medicationId, create),
    queued: () => localPen(create, id, medicationId),
  });
}

export function changePen(
  id: string,
  medicationId: string,
  body: PenBody
): Promise<MedicationPen> {
  return save({
    kind: PEN_SETUP,
    id,
    payload: { medicationId, patch: body },
    send: () => updatePen(id, body),
    queued: () => localPen(body, id, medicationId),
  });
}

export function removePen(id: string, medicationId: string): Promise<void> {
  return remove(PEN_SETUP, id, medicationId, () => deletePen(id));
}

function localStep(
  body: TitrationBody,
  id: string,
  medicationId: string
): TitrationStep {
  return {
    dose_mg: 0,
    dose_unit: 'mg',
    start_date: null,
    planned_weeks: null,
    step_order: 0,
    status: 'planned',
    is_taper: false,
    note: null,
    ...body,
    id,
    medication_id: medicationId,
  };
}

export function addTitrationStep(
  medicationId: string,
  body: TitrationBody & { dose_mg: number }
): Promise<TitrationStep> {
  const id = newUuid();
  const create = { ...body, id };
  return save({
    kind: TITRATION_SETUP,
    id,
    payload: { medicationId, create },
    send: () => createTitrationStep(medicationId, create),
    queued: () => localStep(create, id, medicationId),
  });
}

export function changeTitrationStep(
  id: string,
  medicationId: string,
  body: TitrationBody
): Promise<TitrationStep> {
  return save({
    kind: TITRATION_SETUP,
    id,
    payload: { medicationId, patch: body },
    send: () => updateTitrationStep(id, body),
    queued: () => localStep(body, id, medicationId),
  });
}

export function removeTitrationStep(
  id: string,
  medicationId: string
): Promise<void> {
  return remove(TITRATION_SETUP, id, medicationId, () =>
    deleteTitrationStep(id)
  );
}

/**
 * Sends a stock change. A server from before counts could be sent late refuses
 * the two new keys, so it is sent again without them.
 */
export async function sendStock(
  medicationId: string,
  body: UpdateMedicationStockInput,
  serverConfig?: ServerConfig
): Promise<Medication> {
  try {
    return await updateMedicationStock(medicationId, body, serverConfig);
  } catch (error) {
    const { counted_at, refill_id, ...plain } = body;
    if (
      !(error instanceof ApiError && error.statusCode === 400) ||
      (!counted_at && !refill_id)
    ) {
      throw error;
    }
    return updateMedicationStock(medicationId, plain, serverConfig);
  }
}

export interface StockSetPayload extends SetupPayload {
  body: UpdateMedicationStockInput;
}

export async function saveStock(
  medicationId: string,
  body: UpdateMedicationStockInput
): Promise<Medication> {
  if (body.add !== undefined) {
    const refillId = newUuid();
    const refill = { ...body, refill_id: refillId };
    return save<Medication>({
      kind: STOCK_REFILL,
      id: refillId,
      payload: { medicationId, body: refill } as StockSetPayload,
      send: () => sendStock(medicationId, refill),
      queued: () => localMedication({}, medicationId),
    });
  }
  const counted =
    body.quantity != null
      ? { ...body, counted_at: new Date().toISOString() }
      : body;
  const waiting = await waitingRow(STOCK_SET, medicationId);
  if (body.quantity !== undefined) {
    // A new count replaces what was bought before it was taken.
    for (const row of await waitingRows(STOCK_REFILL)) {
      if ((row.payload as SetupPayload).medicationId === medicationId) {
        await dropUnsent(row);
      }
    }
  }
  const merged = {
    ...(waiting?.payload as StockSetPayload | undefined)?.body,
    ...counted,
  };
  return save<Medication>({
    kind: STOCK_SET,
    id: medicationId,
    payload: { medicationId, body: merged } as StockSetPayload,
    send: () => sendStock(medicationId, merged),
    queued: () => localMedication({}, medicationId),
  });
}

// --- Reading ----------------------------------------------------------------

type Waiting<T> = T & { waiting_upload?: boolean };

/** `list` with the waiting adds, changes and removals of one kind applied. */
export function applySetup<T extends { id: string }>(
  list: readonly T[],
  rows: readonly OutboxRow[],
  build: (create: object, id: string, medicationId: string) => T
): T[] {
  let result: T[] = [...list];
  for (const row of rows) {
    const { create, patch, deleted, medicationId } =
      row.payload as SetupPayload;
    const id = row.entityId;
    if (deleted) {
      result = result.filter((item) => item.id !== id);
      continue;
    }
    // Nested schedules are applied by their own rows, not by a field change.
    const { catalog, ...changes } = (patch ?? {}) as { catalog?: unknown };
    const current = result.find((item) => item.id === id);
    const marked: Waiting<object> = { ...changes, waiting_upload: true };
    if (current) {
      result = result.map((item) =>
        item.id === id ? { ...item, ...marked } : item
      );
    } else if (create) {
      result.push({ ...build(create, id, medicationId), ...marked });
    }
  }
  return result;
}

/**
 * How much more of a medication's stock the waiting doses use than the server
 * already counts. Doses taken before a waiting count are part of that count.
 */
function stockUsed(
  medication: MedicationDetail,
  rows: readonly OutboxRow[],
  countedAt: number
): number {
  let used = 0;
  const uses = (override?: number | null) =>
    stockUnitsForDose(medication, override ?? medication.dose_amount);
  for (const row of rows) {
    if (row.kind === MEDICATION_DOSE_SET) {
      const dose = row.payload as DosePayload;
      if (dose.medicationId !== medication.id) continue;
      const taken = dose.takenAt ? Date.parse(dose.takenAt) : row.updatedAt;
      // A dose from before the count is already part of it.
      const counts = (status: string | null | undefined, at: number) =>
        status === 'taken' && at >= countedAt ? 1 : 0;
      // A changed saved dose counts only for what differs from before.
      const change =
        counts(dose.status, taken) -
        (dose.seenEntryId
          ? counts(
              dose.seenStatus,
              dose.seenTakenAt ? Date.parse(dose.seenTakenAt) : taken
            )
          : 0);
      if (dose.seenEntryId && dose.seenStatus === undefined) continue;
      if (change === 0) continue;
      used +=
        change *
        uses(
          medication.schedules?.find(
            (schedule) => schedule.id === dose.scheduleId
          )?.dose_amount
        );
    } else if (row.kind === MEDICATION_PRN_LOG) {
      const { create } = row.payload as PrnDosePayload;
      if (create?.medication_id !== medication.id) continue;
      const taken = create.taken_at
        ? Date.parse(create.taken_at)
        : row.createdAt;
      if (taken >= countedAt) used += uses();
    }
  }
  return used;
}

function withStock(
  medication: MedicationDetail,
  rows: readonly OutboxRow[]
): MedicationDetail {
  let next = { ...medication };
  let countedAt = medication.stock_counted_at
    ? Date.parse(medication.stock_counted_at)
    : 0;
  // A count a refill waits for goes first, however the two are listed.
  const awaited = new Set(rows.map((row) => row.dependsOn));
  const ordered = [...rows].sort(
    (a, b) =>
      Number(b.kind === STOCK_SET && awaited.has(b.id)) -
      Number(a.kind === STOCK_SET && awaited.has(a.id))
  );
  for (const row of ordered) {
    if (row.kind !== STOCK_SET && row.kind !== STOCK_REFILL) continue;
    const { medicationId, body } = row.payload as StockSetPayload;
    if (medicationId !== medication.id) continue;
    if (body.add !== undefined) {
      next.stock_quantity = (next.stock_quantity ?? 0) + body.add;
      next.stock_remaining = Math.max(next.stock_remaining ?? 0, 0) + body.add;
    } else if (body.quantity !== undefined) {
      next.stock_quantity = body.quantity;
      next.stock_remaining = body.quantity;
      if (body.counted_at) countedAt = Date.parse(body.counted_at);
    }
    if (body.units_per_dose !== undefined) {
      next.stock_units_per_dose = body.units_per_dose;
    }
    if (body.low_stock_threshold !== undefined) {
      next.low_stock_threshold = body.low_stock_threshold;
    }
    if (body.low_stock_days !== undefined) {
      next.low_stock_days = body.low_stock_days;
    }
  }
  if (typeof next.stock_remaining === 'number') {
    next = {
      ...next,
      stock_remaining: next.stock_remaining - stockUsed(next, rows, countedAt),
    };
  }
  return next;
}

/** The medications as they will be once everything waiting has uploaded. */
export async function withWaitingSetup(
  saved: readonly MedicationDetail[]
): Promise<MedicationDetail[]> {
  const rows = await waitingRows(
    MEDICATION_SETUP,
    SCHEDULE_SETUP,
    STOCK_SET,
    STOCK_REFILL,
    MEDICATION_DOSE_SET,
    MEDICATION_PRN_LOG
  );
  if (rows.length === 0) return [...saved];
  const medications = applySetup<MedicationDetail>(
    saved,
    rows.filter((row) => row.kind === MEDICATION_SETUP),
    (create, id) => localMedication(create as MedicationCreate, id)
  );
  const schedules = rows.filter((row) => row.kind === SCHEDULE_SETUP);
  return medications.map((medication) => {
    const own = schedules.filter(
      (row) => (row.payload as SetupPayload).medicationId === medication.id
    );
    const withSchedules = own.length
      ? {
          ...medication,
          schedules: applySetup<MedicationSchedule>(
            medication.schedules ?? [],
            own,
            (create, id, medicationId) =>
              localSchedule(create as CreateScheduleInput, id, medicationId)
          ),
        }
      : medication;
    return withStock(withSchedules, rows);
  });
}

export async function withWaitingPens(
  saved: readonly MedicationPen[],
  medicationId: string
): Promise<MedicationPen[]> {
  const rows = (await waitingRows(PEN_SETUP)).filter(
    (row) => (row.payload as SetupPayload).medicationId === medicationId
  );
  return applySetup(saved, rows, (create, id) =>
    localPen(create as PenBody, id, medicationId)
  );
}

export async function withWaitingTitration(
  saved: readonly TitrationStep[],
  medicationId: string
): Promise<TitrationStep[]> {
  const rows = (await waitingRows(TITRATION_SETUP)).filter(
    (row) => (row.payload as SetupPayload).medicationId === medicationId
  );
  return applySetup(saved, rows, (create, id) =>
    localStep(create as TitrationBody, id, medicationId)
  ).sort((a, b) => a.step_order - b.step_order);
}

/** True while the server has not heard of this medication. */
export async function isUnsentMedication(id: string): Promise<boolean> {
  const row = await waitingRow(MEDICATION_SETUP, id);
  return (row?.payload as SetupPayload | undefined)?.create != null;
}
