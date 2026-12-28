import AsyncStorage from '@react-native-async-storage/async-storage';
import { addLog } from '../LogService';

export function recordIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.some((id) => typeof id !== 'string' || !id)
  )
    throw new Error('Invalid writeback tracking data');
  return value;
}

// Legacy tracking has no owner. Never claim or delete those samples, or
// silently write a second copy on upgrade. A signature alone can also mean
// that another app supplied the reading, so only consider actual handles.
export async function hasLegacyExports(
  platform: string,
  ...keys: string[]
): Promise<boolean> {
  for (const key of keys) {
    const raw = await AsyncStorage.getItem(platform + ':' + key);
    if (raw == null) continue;
    const data: unknown = JSON.parse(raw);
    const lists =
      key.startsWith('writebackNutritionUuids:') &&
      data &&
      typeof data === 'object' &&
      !Array.isArray(data)
        ? Object.values(data)
        : [data];
    if (lists.some((ids) => recordIds(ids).length > 0)) {
      addLog(
        '[Writeback] Skipped a metric and date already exported by an earlier version. Its account is unknown.',
        'INFO'
      );
      return true;
    }
  }
  return false;
}
