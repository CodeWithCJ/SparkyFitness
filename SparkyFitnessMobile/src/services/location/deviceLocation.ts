import * as Location from 'expo-location';
import * as LocationNext from 'expo-location/next';
import { Platform } from 'react-native';
import { isGooglePlayServicesAvailable } from '../../../modules/play-services';

/** One position, as the route and heat-condition screens need it. */
export interface DeviceLocation {
  latitude: number;
  longitude: number;
}

let frameworkLocation: boolean | null = null;

/**
 * Whether location requests must use Android's own LocationManager because
 * Google Play Services is unavailable on this phone (for example GrapheneOS).
 * Cached for the life of the process.
 */
export function usesFrameworkLocation(): boolean {
  if (frameworkLocation === null) {
    frameworkLocation =
      Platform.OS === 'android' && !isGooglePlayServicesAvailable();
  }
  return frameworkLocation;
}

/**
 * The current position. Uses the legacy API when Play Services is available
 * (or on iOS), and the framework provider through `expo-location/next` when
 * it is not. Returns null when the framework path has no position to give.
 */
export async function getCurrentPosition(): Promise<DeviceLocation | null> {
  if (usesFrameworkLocation()) {
    const position = await LocationNext.Location.getPosition({
      profile: LocationNext.LocationProfile.OTHER_NAVIGATION,
      timeout: 30,
    });
    return position
      ? {
          latitude: position.coordinates.latitude,
          longitude: position.coordinates.longitude,
        }
      : null;
  }
  const position = await Location.getCurrentPositionAsync({});
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
  };
}

/**
 * The last known position, or null when there is none. Uses the same choice
 * of API as `getCurrentPosition`.
 */
export async function getLastKnownPosition(): Promise<DeviceLocation | null> {
  if (usesFrameworkLocation()) {
    const position = await LocationNext.Location.getPosition({ timeout: 0 });
    return position
      ? {
          latitude: position.coordinates.latitude,
          longitude: position.coordinates.longitude,
        }
      : null;
  }
  const last = await Location.getLastKnownPositionAsync();
  return last
    ? { latitude: last.coords.latitude, longitude: last.coords.longitude }
    : null;
}
