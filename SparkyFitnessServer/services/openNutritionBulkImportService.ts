import Papa from 'papaparse';
import { getSystemClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import {
  assertOutboundUrlShapeAndLiteralAllowed,
  createGuardedFetch,
  PUBLIC_ONLY_AI_NETWORK_POLICY,
} from '../utils/outboundUrlPolicy.js';
import { parseZipArchive } from '../utils/zipUtils.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import { beginBulkImport, readBulkImport } from './bulkImports.js';
import {
  mapOpenNutritionRow,
  type OpenNutritionMappedFood,
} from '../integrations/opennutrition/openNutritionMapper.js';

export const OPENNUTRITION_SOURCE = 'opennutrition';
export const OFFICIAL_OPENNUTRITION_ARCHIVE_URL =
  'https://www.opennutrition.app/download';

let openNutritionMutationTail: Promise<void> = Promise.resolve();

async function withOpenNutritionMutationLock<T>(
  fn: () => Promise<T>
): Promise<T> {
  const previous = openNutritionMutationTail;
  let release!: () => void;
  openNutritionMutationTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

export interface OpenNutritionJobStatus {
  userId: string;
  isRunning: boolean;
  status: 'idle' | 'running' | 'completed' | 'failed';
  progress: number;
  total: number;
  processed: number;
  imported: number;
  updated: number;
  error?: string;
  startedAt?: string;
  completedAt?: string;
}

function defaultStatus(userId: string): OpenNutritionJobStatus {
  return {
    userId,
    isRunning: false,
    status: 'idle',
    progress: 0,
    total: 0,
    processed: 0,
    imported: 0,
    updated: 0,
  };
}

export async function getOpenNutritionImportStatus(
  userId: string
): Promise<OpenNutritionJobStatus> {
  const stored = await readBulkImport<OpenNutritionJobStatus>(
    OPENNUTRITION_SOURCE,
    userId
  );
  return stored ?? defaultStatus(userId);
}

async function extractTsvText(input: {
  zip?: Buffer;
  tsv?: Buffer;
  url?: string;
}): Promise<string> {
  if (input.tsv) {
    return input.tsv.toString('utf8');
  }
  let zipBuffer = input.zip;
  if (!zipBuffer && input.url) {
    const guardedFetch = createGuardedFetch(PUBLIC_ONLY_AI_NETWORK_POLICY);
    let currentUrl = assertOutboundUrlShapeAndLiteralAllowed(
      input.url,
      PUBLIC_ONLY_AI_NETWORK_POLICY
    ).toString();
    let response = await guardedFetch(currentUrl);
    for (
      let redirects = 0;
      redirects < 5 && response.status >= 300 && response.status < 400;
      redirects += 1
    ) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) break;
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = assertOutboundUrlShapeAndLiteralAllowed(
        nextUrl,
        PUBLIC_ONLY_AI_NETWORK_POLICY
      ).toString();
      response = await guardedFetch(currentUrl);
    }
    if (!response.ok) {
      throw new Error(
        `Failed to download OpenNutrition archive (${response.status})`
      );
    }
    const contentType = response.headers.get('content-type') || '';
    const arrayBuf = await response.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (
      contentType.includes('text/tab-separated-values') ||
      input.url.endsWith('.tsv') ||
      currentUrl.endsWith('.tsv')
    ) {
      return buf.toString('utf8');
    }
    zipBuffer = buf;
  }
  if (!zipBuffer) {
    throw new Error('No OpenNutrition archive or TSV provided.');
  }
  const files = parseZipArchive(zipBuffer);
  const tsvEntry = files.find(
    (f) => !f.isDirectory && f.path.toLowerCase().endsWith('.tsv')
  );
  if (!tsvEntry) {
    throw new Error('No .tsv file found inside OpenNutrition archive.');
  }
  return tsvEntry.getData().toString('utf8');
}

export async function startOpenNutritionImport(
  userId: string,
  input: { zip?: Buffer; tsv?: Buffer; url?: string },
  options: { maxFoods?: number } = {}
): Promise<{
  done: Promise<{
    imported: number;
    updated: number;
    total: number;
    interrupted: boolean;
  }>;
} | null> {
  const startedAt = new Date().toISOString();
  const handle = await beginBulkImport<OpenNutritionJobStatus>(
    OPENNUTRITION_SOURCE,
    userId,
    {
      ...defaultStatus(userId),
      isRunning: true,
      status: 'running',
      startedAt,
    }
  );
  if (!handle) return null;

  const done = (async () => {
    let imported = 0;
    let updated = 0;
    let processed = 0;
    let total = 0;
    const client = handle.client;
    try {
      const tsvText = await extractTsvText(input);
      const parsed = Papa.parse<Record<string, unknown>>(tsvText, {
        header: true,
        delimiter: '\t',
        skipEmptyLines: true,
      });

      const headerFields = (parsed.meta.fields ?? []).map((f) =>
        f.trim().toLowerCase()
      );
      if (
        !headerFields.includes('name') ||
        (!headerFields.includes('id') && !headerFields.includes('food_id'))
      ) {
        throw new Error(
          'Invalid OpenNutrition TSV headers: expected "name" and "id" (or "food_id").'
        );
      }

      const mapped: OpenNutritionMappedFood[] = [];
      for (const row of parsed.data) {
        const item = mapOpenNutritionRow(row);
        if (item) mapped.push(item);
        if (options.maxFoods && mapped.length >= options.maxFoods) break;
      }

      total = mapped.length;
      await handle.save({
        ...defaultStatus(userId),
        isRunning: true,
        status: 'running',
        total,
        startedAt,
      });

      let interrupted = false;
      await withOpenNutritionMutationLock(async () => {
        for (const food of mapped) {
          if (isShuttingDown()) {
            interrupted = true;
            break;
          }
          await client.query('BEGIN');
          try {
            const existing = await client.query(
              `SELECT id FROM public.foods
               WHERE provider_type = $1 AND provider_external_id = $2 AND user_id IS NULL
               LIMIT 1`,
              [OPENNUTRITION_SOURCE, food.externalId]
            );

            let foodId: string;
            if (existing.rows.length > 0) {
              foodId = (existing.rows[0] as { id: string }).id;
              await client.query(
                `UPDATE public.foods
                 SET name = $1, brand = $2, barcode = COALESCE($3, barcode),
                     is_quick_food = false, shared_with_public = true, updated_at = now()
                 WHERE id = $4 AND user_id IS NULL`,
                [food.name, food.brand, food.barcode, foodId]
              );
              const updatedVariant = await client.query(
                `UPDATE public.food_variants
                 SET serving_size = $1, serving_unit = $2, calories = $3, protein = $4,
                     carbs = $5, fat = $6, saturated_fat = $7, dietary_fiber = $8,
                     sugars = $9, sodium = $10, cholesterol = $11, updated_at = now()
                 WHERE food_id = $12 AND is_default = true`,
                [
                  food.servingSize,
                  food.servingUnit,
                  food.calories,
                  food.protein,
                  food.carbs,
                  food.fat,
                  food.saturatedFat,
                  food.dietaryFiber,
                  food.sugars,
                  food.sodium,
                  food.cholesterol,
                  foodId,
                ]
              );
              if ((updatedVariant.rowCount ?? 0) === 0) {
                await client.query(
                  `INSERT INTO public.food_variants (
                     food_id, serving_size, serving_unit, calories, protein, carbs, fat,
                     saturated_fat, dietary_fiber, sugars, sodium, cholesterol, is_default,
                     created_at, updated_at
                   ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, now(), now())`,
                  [
                    foodId,
                    food.servingSize,
                    food.servingUnit,
                    food.calories,
                    food.protein,
                    food.carbs,
                    food.fat,
                    food.saturatedFat,
                    food.dietaryFiber,
                    food.sugars,
                    food.sodium,
                    food.cholesterol,
                  ]
                );
              }
              updated++;
            } else {
              const inserted = await client.query(
                `INSERT INTO public.foods (
                   name, brand, barcode, provider_type, provider_external_id,
                   is_custom, shared_with_public, user_id, created_at, updated_at
                 ) VALUES ($1, $2, $3, $4, $5, false, true, NULL, now(), now())
                 RETURNING id`,
                [
                  food.name,
                  food.brand,
                  food.barcode,
                  OPENNUTRITION_SOURCE,
                  food.externalId,
                ]
              );
              foodId = (inserted.rows[0] as { id: string }).id;
              await client.query(
                `INSERT INTO public.food_variants (
                   food_id, serving_size, serving_unit, calories, protein, carbs, fat,
                   saturated_fat, dietary_fiber, sugars, sodium, cholesterol, is_default,
                   created_at, updated_at
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, now(), now())`,
                [
                  foodId,
                  food.servingSize,
                  food.servingUnit,
                  food.calories,
                  food.protein,
                  food.carbs,
                  food.fat,
                  food.saturatedFat,
                  food.dietaryFiber,
                  food.sugars,
                  food.sodium,
                  food.cholesterol,
                ]
              );
              imported++;
            }
            await client.query('COMMIT');
          } catch (txErr) {
            await client.query('ROLLBACK').catch(() => {});
            throw txErr;
          }

          processed++;
          if (processed % 100 === 0 || processed === total) {
            await handle.save({
              ...defaultStatus(userId),
              isRunning: true,
              status: 'running',
              total,
              processed,
              imported,
              updated,
              progress: total > 0 ? Math.round((processed / total) * 100) : 100,
              startedAt,
            });
          }
        }
      });

      await handle.finish({
        ...defaultStatus(userId),
        isRunning: false,
        status: interrupted ? 'failed' : 'completed',
        total,
        processed,
        imported,
        updated,
        progress:
          interrupted && total > 0
            ? Math.round((processed / total) * 100)
            : 100,
        ...(interrupted
          ? { error: 'Import interrupted by server shutdown.' }
          : {}),
        startedAt,
        completedAt: new Date().toISOString(),
      });

      return { imported, updated, total, interrupted };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      log('error', `OpenNutrition import failed for user ${userId}:`, error);
      await handle.finish({
        ...defaultStatus(userId),
        isRunning: false,
        status: 'failed',
        total,
        processed,
        imported,
        updated,
        error: msg,
        startedAt,
        completedAt: new Date().toISOString(),
      });
      throw error;
    }
  })();

  return { done };
}

export async function deleteOpenNutritionLibraryFoods(): Promise<{
  deletedCount: number;
}> {
  return withOpenNutritionMutationLock(async () => {
    const client = await getSystemClient();
    try {
      await client.query('BEGIN');
      const allRes = await client.query(
        `SELECT f.id,
                (
                  EXISTS (SELECT 1 FROM public.meal_foods mf WHERE mf.food_id = f.id)
                  OR EXISTS (SELECT 1 FROM public.food_entries fe WHERE fe.food_id = f.id)
                  OR EXISTS (SELECT 1 FROM public.food_favorites ff WHERE ff.food_id = f.id)
                  OR EXISTS (SELECT 1 FROM public.meal_plans mp WHERE mp.food_id = f.id)
                  OR EXISTS (SELECT 1 FROM public.meal_plan_template_assignments mpta WHERE mpta.food_id = f.id)
                ) AS has_refs
         FROM public.foods f
         WHERE f.provider_type = $1 AND f.user_id IS NULL`,
        [OPENNUTRITION_SOURCE]
      );
      const rows = allRes.rows as { id: string; has_refs: boolean }[];
      const referencedIds = rows.filter((r) => r.has_refs).map((r) => r.id);
      const unreferencedIds = rows.filter((r) => !r.has_refs).map((r) => r.id);

      let affected = 0;
      if (referencedIds.length > 0) {
        const hideRes = await client.query(
          `UPDATE public.foods
           SET is_quick_food = true, shared_with_public = false, updated_at = now()
           WHERE id = ANY($1::uuid[]) AND (is_quick_food = false OR shared_with_public = true)`,
          [referencedIds]
        );
        affected += hideRes.rowCount ?? 0;
      }
      if (unreferencedIds.length > 0) {
        // Lock only still-unreferenced rows with SKIP LOCKED to avoid deadlocking
        // with concurrent meal saves taking FOR KEY SHARE on foods.id.
        const lockableRes = await client.query(
          `SELECT f.id
           FROM public.foods f
           WHERE f.id = ANY($1::uuid[])
             AND NOT (
               EXISTS (SELECT 1 FROM public.meal_foods mf WHERE mf.food_id = f.id)
               OR EXISTS (SELECT 1 FROM public.food_entries fe WHERE fe.food_id = f.id)
               OR EXISTS (SELECT 1 FROM public.food_favorites ff WHERE ff.food_id = f.id)
               OR EXISTS (SELECT 1 FROM public.meal_plans mp WHERE mp.food_id = f.id)
               OR EXISTS (SELECT 1 FROM public.meal_plan_template_assignments mpta WHERE mpta.food_id = f.id)
             )
           FOR UPDATE OF f SKIP LOCKED`,
          [unreferencedIds]
        );
        const deletableIds = (lockableRes.rows as { id: string }[]).map(
          (r) => r.id
        );
        if (deletableIds.length > 0) {
          const delRes = await client.query(
            'DELETE FROM public.foods WHERE id = ANY($1::uuid[])',
            [deletableIds]
          );
          affected += delRes.rowCount ?? 0;
        }
      }
      await client.query('COMMIT');
      return { deletedCount: affected };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  });
}
