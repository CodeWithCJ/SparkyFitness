/**
 * Sunrise and sunset from a place and a date, by NOAA's solar position
 * equations. Good to a minute or two away from the poles, and needs no
 * service.
 */

/** Sun's zenith angle at sunrise and sunset (refraction and the disc's radius). */
export const SUNRISE_ZENITH = 90.833;
/** Zenith at the edge of civil twilight: past this it is dark to run in. */
export const CIVIL_TWILIGHT_ZENITH = 96;

export type SunTimes =
  | { kind: 'risesAndSets'; sunrise: Date; sunset: Date }
  /** The sun never gets below the angle that day. */
  | { kind: 'alwaysUp' }
  /** The sun never gets above it. */
  | { kind: 'alwaysDown' };

const DEGREES = Math.PI / 180;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Declination (radians) and equation of time (minutes) at an instant. */
function solarPosition(atMs: number) {
  // Julian centuries since J2000.
  const t = (atMs / MS_PER_DAY + 2440587.5 - 2451545) / 36525;
  const meanLongitude = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const meanAnomaly = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const m = meanAnomaly * DEGREES;
  const center =
    Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * m) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * m) * 0.000289;
  const node = (125.04 - 1934.136 * t) * DEGREES;
  const apparentLongitude =
    (meanLongitude + center - 0.00569 - 0.00478 * Math.sin(node)) * DEGREES;
  const obliquity =
    (23 +
      (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 +
      0.00256 * Math.cos(node)) *
    DEGREES;
  const declination = Math.asin(
    Math.sin(obliquity) * Math.sin(apparentLongitude)
  );
  const y = Math.tan(obliquity / 2) ** 2;
  const l = meanLongitude * DEGREES;
  const equationOfTime =
    (4 *
      (y * Math.sin(2 * l) -
        2 * eccentricity * Math.sin(m) +
        4 * eccentricity * y * Math.sin(m) * Math.cos(2 * l) -
        0.5 * y * y * Math.sin(4 * l) -
        1.25 * eccentricity * eccentricity * Math.sin(2 * m))) /
    DEGREES;
  return { declination, equationOfTime };
}

/**
 * Sunrise and sunset around the solar noon of a `YYYY-MM-DD` day at a place.
 * The instants can fall on the day before or after in UTC.
 */
export function sunTimes(
  day: string,
  latitude: number,
  longitude: number,
  zenith: number = SUNRISE_ZENITH
): SunTimes {
  const midnight = Date.parse(`${day}T00:00:00Z`);
  const noon = midnight + (720 - 4 * longitude) * 60_000;
  const { declination, equationOfTime } = solarPosition(noon);
  const lat = latitude * DEGREES;
  const cosHourAngle =
    Math.cos(zenith * DEGREES) / (Math.cos(lat) * Math.cos(declination)) -
    Math.tan(lat) * Math.tan(declination);
  if (cosHourAngle > 1) return { kind: 'alwaysDown' };
  if (cosHourAngle < -1) return { kind: 'alwaysUp' };
  const halfDay = (Math.acos(cosHourAngle) / DEGREES) * 4;
  const transit = noon - equationOfTime * 60_000;
  return {
    kind: 'risesAndSets',
    sunrise: new Date(transit - halfDay * 60_000),
    sunset: new Date(transit + halfDay * 60_000),
  };
}

/** Whether it is darker than civil twilight at an instant and place. */
export function isDarkAt(
  at: Date,
  latitude: number,
  longitude: number
): boolean {
  // The day by the sun at this longitude, not by any time zone.
  const solarDay = new Date(at.getTime() + (longitude / 15) * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const times = sunTimes(solarDay, latitude, longitude, CIVIL_TWILIGHT_ZENITH);
  if (times.kind !== 'risesAndSets') return times.kind === 'alwaysDown';
  return at < times.sunrise || at > times.sunset;
}
