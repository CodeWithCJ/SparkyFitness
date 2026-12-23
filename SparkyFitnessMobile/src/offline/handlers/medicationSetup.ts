/**
 * Uploads the medications, schedules, pens, titration steps and stock changed
 * with no connection (#4263); see `offline/medicationSetup.ts`.
 */
import type { UpdateMedicationInput } from '@workspace/shared';
import { ensureCatalogNutrients } from '../../services/api/customNutrientsApi';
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
  type CatalogNames,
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
type Nutrients = NonNullable<UpdateMedicationInput['nutrients']>;

/**
 * Sets up the catalog nutrients a supplement uses, and stores its amounts
 * under the names the server answers with: one it already had can differ.
 */
async function withCatalog<T extends { nutrients?: Nutrients }>(
  body: T & { catalog?: CatalogNames },
  config: Config
): Promise<T> {
  const { catalog, ...request } = body;
  if (!catalog || Object.keys(catalog).length === 0) return request as T;
  const { resolved } = await ensureCatalogNutrients(
    Object.keys(catalog),
    config
  );
  const custom = { ...(body.nutrients?.custom_nutrients ?? {}) };
  for (const entry of resolved) {
    const local = catalog[entry.catalogId];
    if (entry.fixedField || local === entry.name || !(local in custom)) {
      continue;
    }
    custom[entry.name] = custom[local];
    delete custom[local];
  }
  return {
    ...request,
    nutrients: { ...body.nutrients, custom_nutrients: custom },
  } as unknown as T;
}

/**
 * A server from before the phone picked ids answers with its own. Everything
 * still waiting is pointed at that one.
 */
async function adoptId(
  config: Config,
  from: string,
  to: string | undefined
): Promise<string> {
  if (!to || to === from || !config) return from;
  const db = await getOfflineDb();
  await db.run(
    `UPDATE outbox
     SET payload = REPLACE(payload, ?, ?), entity_id = REPLACE(entity_id, ?, ?)
     WHERE server_config_id = ? AND status != 'synced'`,
    [from, to, from, to, config.id]
  );
  return to;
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
    const stored = await adoptId(config, id, made.id);
    if (stored !== id) {
      for (const [index, schedule] of (request.schedules ?? []).entries()) {
        if (schedule.id) {
          await adoptId(config, schedule.id, made.schedules?.[index]?.id);
        }
      }
    }
    return { id: stored };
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
        return { id: await adoptId(sendConfig, id, made.id) };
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
