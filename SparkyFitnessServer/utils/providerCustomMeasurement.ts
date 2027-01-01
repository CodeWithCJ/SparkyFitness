import measurementRepository from '../models/measurementRepository.js';
import { log } from '../config/logging.js';

export interface CustomMeasurementInput {
  categoryName: string;
  value: number;
  unit: string;
  entryDate: string;
  entryHour: number;
  entryTimestamp: string;
  frequency: string;
}

export interface CategoryRef {
  id: string;
  name: string;
}

/**
 * Writes a provider's value into the custom category of that name, creating
 * the category on first use. Pass `categories` to reuse one lookup.
 */
export async function upsertCustomMeasurementLogic(
  userId: string,
  createdByUserId: string,
  customMeasurement: CustomMeasurementInput,
  source = 'manual',
  categories?: CategoryRef[]
) {
  const {
    categoryName,
    value,
    unit,
    entryDate,
    entryHour,
    entryTimestamp,
    frequency,
  } = customMeasurement;
  const resolvedCategories: CategoryRef[] =
    categories ?? (await measurementRepository.getCustomCategories(userId));
  const category = resolvedCategories.find((cat) => cat.name === categoryName);
  let categoryId;
  if (!category) {
    const newCategoryData = {
      user_id: userId,
      name: categoryName,
      frequency: frequency,
      measurement_type: unit || 'health',
      data_type: typeof value === 'number' ? 'numeric' : 'text',
      created_by_user_id: createdByUserId,
    };
    const newCategory =
      await measurementRepository.createCustomCategory(newCategoryData);
    categoryId = newCategory.id;
    resolvedCategories.push({ id: newCategory.id, name: categoryName });
    log(
      'info',
      `Created new custom category '${categoryName}' for user ${userId}.`
    );
  } else {
    categoryId = category.id;
  }
  const written = await measurementRepository.upsertCustomMeasurement(
    userId,
    createdByUserId,
    categoryId,
    value,
    entryDate,
    entryHour,
    entryTimestamp,
    null, // notes
    frequency,
    source,
    undefined,
    unit || undefined
  );
  if (written === null) {
    log(
      'warn',
      `Skipped ${source} measurement for '${categoryName}' (user ${userId}): incompatible unit '${unit}'.`
    );
  }
}
