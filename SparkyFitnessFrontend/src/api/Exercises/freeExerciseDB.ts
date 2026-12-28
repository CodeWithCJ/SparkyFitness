import { debug, error } from '@/utils/logging';
import { getUserLoggingLevel } from '@/utils/userPreferences';

interface SchemaEnum {
  enum?: (string | null)[];
}

interface FreeExerciseDBSchema {
  properties?: {
    // Upstream has published `items` both as one schema and as a tuple of them.
    primaryMuscles?: { items?: SchemaEnum | SchemaEnum[] };
    equipment?: SchemaEnum;
  };
}

let cachedSchema: FreeExerciseDBSchema | null = null;

const GITHUB_RAW_BASE_URL =
  'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main';

async function getFreeExerciseDBSchema(): Promise<FreeExerciseDBSchema | null> {
  if (cachedSchema) {
    return cachedSchema;
  }

  const loggingLevel = getUserLoggingLevel();
  try {
    const response = await fetch(`${GITHUB_RAW_BASE_URL}/schema.json`);
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const schema = await response.json();
    cachedSchema = schema;
    debug(
      loggingLevel,
      'freeExerciseDBSchemaService: Fetched FreeExerciseDB schema:',
      schema
    );
    return schema;
  } catch (err) {
    error(
      loggingLevel,
      'freeExerciseDBSchemaService: Error fetching FreeExerciseDB schema:',
      err
    );
    return null;
  }
}

// The equipment list has carried a null entry, which is not a choice to offer.
const enumValues = (node: SchemaEnum | undefined): string[] =>
  node?.enum?.filter((item): item is string => item !== null) ?? [];

export async function getFreeExerciseDBMuscleGroups(): Promise<string[]> {
  const schema = await getFreeExerciseDBSchema();
  const items = schema?.properties?.primaryMuscles?.items;
  return enumValues(Array.isArray(items) ? items[0] : items);
}

export async function getFreeExerciseDBEquipment(): Promise<string[]> {
  const schema = await getFreeExerciseDBSchema();
  return enumValues(schema?.properties?.equipment);
}

export interface WgetFilterReturn {
  uniqueEquipment: string[];
  uniqueMuscles: string[];
}
