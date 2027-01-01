import {
  BODY_SCAN_TARGETS,
  bodyScanDayValues,
  bodyScanNewCategory,
  isPlausibleBodyScanValue,
  isSameStoredValue,
  matchBodyScanCategory,
  type BodyScanCategory,
  type BodyScanField,
  type ImportBodyCompositionBody,
  type ImportBodyCompositionResponse,
} from '@workspace/shared';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  createCustomCategoryWithClient,
  lockCustomMeasurementDaysWithClient,
  upsertCheckInMeasurementsWithClient,
  upsertCustomMeasurementWithClient,
} from '../models/measurementRepository.js';
import { lockCheckInSourcesWithClient } from '../models/measurementSourceRepository.js';
import { ValidationError } from '../utils/errors.js';
import { emitWebhookEvent, resolveWebhookInterface } from './webhookService.js';

/** The category a custom value goes to, created when there is none. */
async function resolveDestination(
  db: PoolClient,
  userId: string,
  actingUserId: string,
  categories: BodyScanCategory[],
  { field, destination }: ImportBodyCompositionBody['items'][number]
): Promise<string> {
  const target = BODY_SCAN_TARGETS[field];
  const unit = target.kind === 'custom' ? target.unit : '';
  if (
    destination &&
    'category_id' in destination &&
    !categories.some((c) => c.id === destination.category_id)
  ) {
    throw new ValidationError('The chosen custom measurement no longer exists');
  }
  const usable = (id: string, among: readonly BodyScanCategory[]) => {
    const match = matchBodyScanCategory(field, among, { category_id: id });
    return match.kind === 'existing';
  };
  const unusable = (name: string) =>
    new ValidationError(
      `The custom measurement "${name}" cannot take a daily number in ${unit}`
    );
  const match = matchBodyScanCategory(field, categories, destination);
  if (match.kind === 'unusable') throw unusable(match.category.name);
  if (match.kind === 'existing') return match.category.id;

  const { name, displayName } = bodyScanNewCategory(field, destination);
  const createPayload = {
    user_id: userId,
    created_by_user_id: actingUserId,
    name,
    display_name: displayName,
    frequency: 'Daily',
    measurement_type: unit,
    data_type: 'numeric',
  };
  const recordActive = (resolvedId: string, row?: BodyScanCategory) => {
    if (!categories.some((c) => c.id === resolvedId)) {
      categories.push({
        ...(row ?? {
          id: resolvedId,
          name,
          display_name: displayName,
          measurement_type: unit,
          data_type: 'numeric',
          frequency: 'Daily',
        }),
        is_archived: false,
      });
    }
  };
  const { id, created, category } = await createCustomCategoryWithClient(
    db,
    createPayload
  );
  // A concurrent request made it first, or an archived category already owns
  // this name. Restore a compatible hidden category so the scan does not save
  // into an invisible one; refuse incompatible settings with a clear message.
  if (!created) {
    if (category.is_archived) {
      if (!usable(id, [{ ...category, is_archived: false }])) {
        throw new ValidationError(
          `The hidden custom measurement "${category.display_name || name}" cannot take a daily number in ${unit}. Show it again to update it or delete it in Settings, or choose a different destination.`
        );
      }
      const restored = await db.query(
        `UPDATE custom_categories
         SET is_archived = false,
             updated_by_user_id = $1,
             updated_at = now()
         WHERE id = $2 AND user_id = $3 AND is_archived = true
         RETURNING id`,
        [actingUserId, id, userId]
      );
      if (restored.rowCount === 0) {
        const fresh = await db.query(
          `SELECT id, name, display_name, measurement_type, data_type, frequency, is_archived
           FROM custom_categories
           WHERE id = $1 AND user_id = $2`,
          [id, userId]
        );
        const row = fresh.rows[0] as BodyScanCategory | undefined;
        if (!row) {
          // Concurrent permanent delete removed the hidden row; retry create once.
          const retry = await createCustomCategoryWithClient(db, createPayload);
          if (
            !retry.created &&
            (retry.category.is_archived || !usable(retry.id, [retry.category]))
          ) {
            throw unusable(name);
          }
          recordActive(retry.id, retry.category);
          return retry.id;
        }
        if (row.is_archived) {
          throw Object.assign(
            new Error('Not allowed to change this measurement.'),
            { code: '42501', statusCode: 403 }
          );
        }
        if (!usable(id, [row])) {
          throw unusable(name);
        }
        recordActive(id, row);
        return id;
      }
    } else if (!usable(id, [category])) {
      throw unusable(name);
    }
  }
  recordActive(id, category);
  return id;
}

/**
 * Saves the reviewed values of one sheet, all or none. A value the day already
 * holds stays unless the person chose to replace it.
 */
export async function importBodyComposition(
  userId: string,
  actingUserId: string,
  { entry_date, items }: ImportBodyCompositionBody
): Promise<ImportBodyCompositionResponse> {
  const invalid = items.filter(
    (item) => !isPlausibleBodyScanValue(item.field, item.value)
  );
  if (invalid.length > 0) {
    throw new ValidationError(
      `Out of range: ${invalid.map((item) => item.field).join(', ')}`
    );
  }

  const saved: BodyScanField[] = [];
  const kept: BodyScanField[] = [];
  let savedWeight: number | undefined;

  const db = await getClient(actingUserId); // RLS context of the person saving
  try {
    await db.query('BEGIN');
    // Taken first, as every check-in write does, so the day read below is
    // still current when the values land.
    await lockCheckInSourcesWithClient(db, userId);
    const categories: BodyScanCategory[] = (
      await db.query(
        'SELECT id, name, display_name, measurement_type, data_type, frequency FROM custom_categories WHERE user_id = $1 AND NOT is_archived',
        [userId]
      )
    ).rows;

    // Every destination is settled and its day locked before any value is
    // read, including one a concurrent request has just created.
    const destinations = new Map<BodyScanField, string>();
    const usedCategoryIds = new Set<string>();
    for (const item of items) {
      if (BODY_SCAN_TARGETS[item.field].kind !== 'custom') continue;
      const categoryId = await resolveDestination(
        db,
        userId,
        actingUserId,
        categories,
        item
      );
      if (usedCategoryIds.has(categoryId)) {
        throw new ValidationError(
          'Two values cannot go to the same custom measurement'
        );
      }
      usedCategoryIds.add(categoryId);
      destinations.set(item.field, categoryId);
    }
    if (usedCategoryIds.size > 0) {
      const categoryIds = [...usedCategoryIds];
      await lockCustomMeasurementDaysWithClient(
        db,
        userId,
        categoryIds,
        categoryIds.map(() => entry_date)
      );
    }

    const checkIn = await db.query(
      'SELECT weight, body_fat_percentage, bmr FROM check_in_measurements WHERE user_id = $1 AND entry_date = $2',
      [userId, entry_date]
    );
    const custom = await db.query(
      "SELECT category_id, value, source FROM custom_measurements WHERE user_id = $1 AND entry_date = $2 AND source = 'manual'",
      [userId, entry_date]
    );
    const checkInDay = bodyScanDayValues(checkIn.rows[0] ?? null, [], []);

    const checkInValues: Record<string, number> = {};
    for (const item of items) {
      const target = BODY_SCAN_TARGETS[item.field];
      const categoryId = destinations.get(item.field);
      const raw =
        target.kind === 'check_in'
          ? checkInDay[item.field]
          : custom.rows.find(
              (row: { category_id: string }) => row.category_id === categoryId
            )?.value;
      const existing =
        raw === undefined || raw === null || raw === ''
          ? undefined
          : Number(raw);
      const unchanged =
        existing !== undefined && isSameStoredValue(existing, item.value);
      if (existing !== undefined && !unchanged && !item.replace) {
        kept.push(item.field);
        continue;
      }
      if (!unchanged) {
        if (target.kind === 'check_in') {
          checkInValues[target.column] = item.value;
        } else if (categoryId) {
          await upsertCustomMeasurementWithClient(
            db,
            userId,
            actingUserId,
            categoryId,
            item.value,
            entry_date,
            null,
            null,
            null,
            'Daily',
            'manual'
          );
        }
      }
      saved.push(item.field);
    }

    if (Object.keys(checkInValues).length > 0) {
      await upsertCheckInMeasurementsWithClient(
        db,
        userId,
        actingUserId,
        entry_date,
        checkInValues,
        'manual'
      );
      savedWeight = checkInValues['weight'];
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }

  if (saved.length > 0) {
    emitWebhookEvent(
      userId,
      'checkin.logged',
      { entry_date, weight: savedWeight ?? null },
      resolveWebhookInterface('manual')
    );
  }
  return { saved, kept };
}
