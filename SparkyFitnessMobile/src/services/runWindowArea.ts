import * as Location from 'expo-location';
import type { RunWindowArea } from '../stores/appPreferencesStore';
import { addLog } from './LogService';

/** The phone would not look a place up because location access is off. */
export class RunWindowPermissionError extends Error {}

const COORDINATES = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

/** Two decimals, about a kilometre: all the forecast needs. */
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * A typed home area as a place: "latitude, longitude" as written, else a town
 * or postcode looked up by the phone's own geocoder. Null when not found.
 */
export async function findRunWindowArea(
  typed: string
): Promise<RunWindowArea | null> {
  const label = typed.trim();
  if (!label) return null;
  const coordinates = COORDINATES.exec(label);
  let lat: number;
  let lon: number;
  if (coordinates) {
    lat = Number(coordinates[1]);
    lon = Number(coordinates[2]);
  } else {
    try {
      const [found] = await Location.geocodeAsync(label);
      if (!found) return null;
      lat = found.latitude;
      lon = found.longitude;
    } catch (error) {
      addLog(`[Run Window] Could not look up the area: ${error}`, 'WARNING');
      const code = (error as { code?: string } | null)?.code ?? '';
      if (/unauthorized|permission/i.test(`${code} ${error}`)) {
        throw new RunWindowPermissionError();
      }
      return null;
    }
  }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) {
    return null;
  }
  return { label, lat: round(lat), lon: round(lon) };
}
