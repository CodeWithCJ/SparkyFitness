import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface NativePlayServices {
  isGooglePlayServicesAvailable(): boolean;
}

// Null on iOS and in a build made before this module existed. Callers treat
// that as Play Services present, so they keep the existing location path.
const native: NativePlayServices | null =
  Platform.OS === 'android'
    ? requireOptionalNativeModule<NativePlayServices>('PlayServices')
    : null;

/**
 * Whether Google Play Services is available on this phone. True on iOS, and
 * true when the native module is missing (an old dev build, Expo Go or tests),
 * so a missing module can only keep the old location path.
 */
export function isGooglePlayServicesAvailable(): boolean {
  if (!native) return true;
  try {
    return native.isGooglePlayServicesAvailable() !== false;
  } catch {
    return true;
  }
}
