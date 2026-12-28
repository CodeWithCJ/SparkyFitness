import {
  BODY_SCAN_TARGETS,
  bodyScanDayValues,
  isPlausibleBodyScanValue,
  matchBodyScanCategory,
  type BodyScanCategory,
  type BodyScanField,
  type ImportBodyCompositionBody,
  type ImportBodyCompositionResponse,
} from '@workspace/shared';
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

/** Stored values this close are the same reading, converted and rounded. */
const sameValueTolerance = (value: number) =>
  // A ratio such as ECW/TBW differs in its third decimal.
  value < 1 ? 0.0005 : 0.05;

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

  const client = await getClient(actingUserId); // RLS context of the person saving
  try {
    await client.query('BEGIN');
    // Taken first, as every check-in write does, so the day read below is
    // still current when the values land.
    await lockCheckInSourcesWithClient(client, userId);
    const categories: BodyScanCategory[] = (
      await client.query(
        'SELECT id, name, display_name, measurement_type, data_type FROM custom_categories WHERE user_id = $1',
        [userId]
      )
    ).rows;
    const categoryIds = items.flatMap((item) => {
      const match = matchBodyScanCategory(
        item.field,
        categories,
        item.destination
      );
      return BODY_SCAN_TARGETS[item.field].kind === 'custom' &&
        match.kind === 'existing'
        ? [match.category.id]
        : [];
    });
    if (categoryIds.length > 0) {
      await lockCustomMeasurementDaysWithClient(
        client,
        userId,
        categoryIds,
        categoryIds.map(() => entry_date)
      );
    }

    const checkIn = await client.query(
      'SELECT weight, body_fat_percentage, bmr FROM check_in_measurements WHERE user_id = $1 AND entry_date = $2',
      [userId, entry_date]
    );
    const custom = await client.query(
      "SELECT category_id, value, source FROM custom_measurements WHERE user_id = $1 AND entry_date = $2 AND source = 'manual'",
      [userId, entry_date]
    );
    const dayValues = bodyScanDayValues(
      checkIn.rows[0] ?? null,
      custom.rows,
      categories,
      Object.fromEntries(items.map((item) => [item.field, item.destination]))
    );

    const usedCategoryIds = new Set<string>();
    const checkInValues: Record<string, number> = {};
    for (const item of items) {
      const target = BODY_SCAN_TARGETS[item.field];
      const existing = dayValues[item.field];
      const unchanged =
        existing !== undefined &&
        Math.abs(existing - item.value) < sameValueTolerance(item.value);
      const keep = existing !== undefined && !unchanged && !item.replace;

      if (target.kind === 'check_in') {
        if (keep) kept.push(item.field);
        else {
          if (!unchanged) checkInValues[target.column] = item.value;
          saved.push(item.field);
        }
        continue;
      }

      const picked = item.destination;
      if (
        picked &&
        'category_id' in picked &&
        !categories.some((c) => c.id === picked.category_id)
      ) {
        throw new ValidationError(
          'The chosen custom measurement no longer exists'
        );
      }
      const match = matchBodyScanCategory(item.field, categories, picked);
      // A name the person typed is both the identifier and what they see.
      const typed =
        picked &&
        'name' in picked &&
        picked.name.toLowerCase() !== target.displayName.toLowerCase()
          ? picked.name
          : null;
      if (match.kind === 'unusable') {
        throw new ValidationError(
          `The custom measurement "${match.category.name}" does not hold numbers in ${target.unit}`
        );
      }
      const categoryId =
        match.kind === 'existing'
          ? match.category.id
          : (
              await createCustomCategoryWithClient(client, {
                user_id: userId,
                created_by_user_id: actingUserId,
                name: typed ?? target.name,
                display_name: typed ?? target.displayName,
                frequency: 'Daily',
                measurement_type: target.unit,
                data_type: 'numeric',
              })
            ).id;
      if (usedCategoryIds.has(categoryId)) {
        throw new ValidationError(
          'Two values cannot go to the same custom measurement'
        );
      }
      usedCategoryIds.add(categoryId);

      if (keep) {
        kept.push(item.field);
        continue;
      }
      if (!unchanged) {
        await upsertCustomMeasurementWithClient(
          client,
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
      saved.push(item.field);
    }

    if (Object.keys(checkInValues).length > 0) {
      await upsertCheckInMeasurementsWithClient(
        client,
        userId,
        actingUserId,
        entry_date,
        checkInValues,
        'manual'
      );
      savedWeight = checkInValues['weight'];
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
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
