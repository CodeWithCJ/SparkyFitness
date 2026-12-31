import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface TouchSettings {
  getLongPressTimeout(): number;
}

const touchSettings =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<TouchSettings>('TouchSettings')
    : null;

export function getLongPressTimeout(): number {
  return touchSettings?.getLongPressTimeout() ?? 500;
}
