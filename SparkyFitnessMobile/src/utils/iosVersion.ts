import { Platform } from 'react-native';

/**
 * iOS major version, or 0 on another platform and when the version is unknown.
 *
 * One helper for the feature checks that must not run on a build without the
 * API, instead of parsing `Platform.Version` at each call site.
 */
/** First iOS major version with Apple's medication read API (HealthKit). */
export const MEDICATION_SYNC_MIN_IOS_MAJOR = 26;

export const iosMajorVersion = (): number =>
  Platform.OS === 'ios' ? parseInt(String(Platform.Version), 10) || 0 : 0;
