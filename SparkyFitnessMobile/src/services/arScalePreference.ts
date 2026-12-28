import AsyncStorage from '@react-native-async-storage/async-storage';
import { addLog } from './LogService';

const AR_SCALE_KEY = '@FoodPhoto:arScaleEnabled';

function logFailure(action: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  addLog(`[AR Scale] Failed to ${action} setting: ${message}`, 'WARNING');
}

/** Whether food photos use the AR table scale. Off until turned on. */
export async function isArScaleEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(AR_SCALE_KEY)) === 'true';
  } catch (error) {
    logFailure('read', error);
    return false;
  }
}

export async function saveArScaleEnabled(enabled: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(AR_SCALE_KEY, String(enabled));
  } catch (error) {
    logFailure('save', error);
  }
}
