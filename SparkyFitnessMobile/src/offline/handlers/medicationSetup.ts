/**
 * Uploads the medications, schedules, pens, titration steps and stock changed
 * with no connection (#4263); see `offline/medicationSetup.ts`.
 */
import type { UpdateMedicationInput } from '@workspace/shared';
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
  updatePen,
  updateSchedule,
  updateTitrationStep,
} from '../../services/api/medicationsApi';
import { getOfflineDb } from '../db';
import {
  sendStock,
  withCatalog,
  type MedicationCreate,
  type PenBody,
  type StockSetPayload,
  type TitrationBody,
} from '../medicationSetup';
import type { OutboxRow } from '../types';
import {
  MEDICATION_SETUP,
  PEN_SETUP,
  SCHEDULE_SETUP,
  STOCK_REFILL,
  STOCK_SET,
  TITRATION_SETUP,
  type SetupPayload,
} from '../wellnessQueue';
import { register, sendEntry } from './wellness';
import type { ServerConfig } from '../../services/storage';

type Config = ServerConfig | undefined;

/**
 * A server from before the phone picked ids answers with its own. Everything
 * still waiting is pointed at those, all at once so a stop midway leaves none
 * behind.
 */
async function adoptIds(
  config: Config,
  pairs: [from: string, to: string | undefined][]
): Promise<void> {
  const changed = pairs.filter(([from, to]) => !!to && to !== from);
  if (changed.length === 0 || !config) return;
  const db = await getOfflineDb();
  await db.transaction(async (tx) => {
    for (const [from, to] of changed) {
      await tx.run(
        `UPDATE outbox
         SET payload = REPLACE(payload, ?, ?), entity_id = REPLACE(entity_id, ?, ?)
         WHERE server_config_id = ? AND status != 'synced'`,
        [from, to as string, from, to as string, config.id]
      );
    }
  });
}

const sendMedication = sendEntry<MedicationCreate, UpdateMedicationInput>({
  create: async (body, id, config) => {
    const request = await withCatalog(body, config);
    const made = (await createMedication(
      { ...request, id },
      config
    )) as Awaited<ReturnType<typeof createMedication>> & {
      schedules?: { id: string; time_of_day?: string | null }[];
    };
    const pairs: [string, string | undefined][] = [[id, made.id]];
    // A server that kept our id kept the schedule ids too, and a repeat may
    // list them in another order, so they are only matched up by position when
    // it picked its own.
    if (made.id && made.id !== id) {
      for (const [index, schedule] of (request.schedules ?? []).entries()) {
        if (schedule.id) {
          pairs.push([schedule.id, made.schedules?.[index]?.id]);
        }
      }
    }
    await adoptIds(config, pairs);
    return { id: made.id ?? id };
  },
  patch: async (id, patch, config) =>
    updateMedication(
      id,
      await withCatalog<UpdateMedicationInput>(patch, config),
      config
    ),
  remove: deleteMedication,
});

/** A child item: added under its medication, changed and removed by its id. */
function sendChild<C extends object, P extends object>(ops: {
  create: (
    medicationId: string,
    body: C,
    config: Config
  ) => Promise<{ id: string }>;
  patch: (id: string, patch: P, config: Config) => Promise<unknown>;
  remove: (id: string, config: Config) => Promise<unknown>;
}) {
  return async (row: OutboxRow, config: Config): Promise<void> => {
    const { medicationId } = row.payload as SetupPayload;
    await sendEntry<C, P>({
      create: async (body, id, sendConfig) => {
        const made = await ops.create(
          medicationId,
          { ...body, id },
          sendConfig
        );
        await adoptIds(sendConfig, [[id, made.id]]);
        return { id: made.id ?? id };
      },
      patch: ops.patch,
      remove: ops.remove,
    })(row, config);
  };
}

const sendSchedule = sendChild<
  Parameters<typeof createSchedule>[1],
  Parameters<typeof updateSchedule>[1]
>({ create: createSchedule, patch: updateSchedule, remove: deleteSchedule });

const sendPen = sendChild<PenBody, PenBody>({
  create: createPen,
  patch: updatePen,
  remove: deletePen,
});

const sendStep = sendChild<TitrationBody & { dose_mg: number }, TitrationBody>({
  create: createTitrationStep,
  patch: updateTitrationStep,
  remove: deleteTitrationStep,
});

async function sendStockRow(row: OutboxRow, config: Config): Promise<void> {
  const { medicationId, body } = row.payload as StockSetPayload;
  await sendStock(medicationId, body, config);
}

/** Called by `registerWellnessHandlers`. */
export function registerMedicationSetupHandlers(refresh: () => void): void {
  register(MEDICATION_SETUP, sendMedication, refresh);
  register(SCHEDULE_SETUP, sendSchedule, refresh);
  register(PEN_SETUP, sendPen, refresh);
  register(TITRATION_SETUP, sendStep, refresh);
  register(STOCK_SET, sendStockRow, refresh);
  register(STOCK_REFILL, sendStockRow, refresh);
}
