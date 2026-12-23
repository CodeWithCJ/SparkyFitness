import {
  createCustomCategory,
  fetchCustomCategories,
} from '../services/api/measurementsApi';
import type { SaveCustomCategoryPayload } from '../types/customMeasurements';
import { ApiError } from '../services/api/errors';
import type { ServerConfig } from '../services/storage';

/** The id of the category with this name, adding it when there is none. */
export async function ensureCustomCategory(
  category: SaveCustomCategoryPayload,
  serverConfig?: ServerConfig
): Promise<string> {
  try {
    const created = await createCustomCategory(category, serverConfig);
    return String(created.id);
  } catch (error) {
    if (!(error instanceof ApiError && error.statusCode === 409)) throw error;
    const found = (await fetchCustomCategories(serverConfig)).find(
      (existing) => existing.name === category.name
    );
    if (!found) throw error;
    return String(found.id);
  }
}
