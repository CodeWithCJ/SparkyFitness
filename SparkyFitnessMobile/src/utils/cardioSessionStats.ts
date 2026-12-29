import type { TFunction } from 'i18next';
import {
  classifyActivitySport,
  convertTemperature,
  type ExerciseActivityQueryItem,
  type TemperatureUnit,
  EnergyUnit,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../localization';
import { energyUnitLabel, formatEnergyNumber } from './energyUnit';
import { METERS_PER_KM, METERS_PER_MILE } from './gpsRecording';
import { heartRateSourceLabel } from './heartRateSourceLabel';

export const FEET_PER_METER = 3.28084;
const SECONDS_PER_HOUR = 3600;

export type CardioSessionItem = ExerciseActivityQueryItem & {
  avgSpeedMps?: number | null;
  maxSpeedMps?: number | null;
};

export interface Stat {
  key: string;
  label: string;
  value: string;
}

const minutesText = (t: TFunction, minutes: number) =>
  t('exerciseStatistics.cardio.minutes', {
    count: minutes,
    formattedCount: formatLocalizedNumber(minutes),
    defaultValue: '{{formattedCount}} min',
    defaultValue_one: '{{formattedCount}} min',
    defaultValue_other: '{{formattedCount}} min',
  });

export const bpmText = (t: TFunction, bpm: number) =>
  t('exerciseStatistics.cardio.bpm', {
    defaultValue: '{{value}} bpm',
    value: formatLocalizedNumber(Math.round(bpm)),
  });

export const spmText = (t: TFunction, cadence: number) =>
  t('exerciseStatistics.cardio.spm', {
    defaultValue: '{{value}} spm',
    value: formatLocalizedNumber(Math.round(cadence)),
  });

/** A ride's cadence is pedal turns, so rpm; on foot it is steps. */
export const cadenceText = (t: TFunction, cadence: number, isRide: boolean) =>
  isRide
    ? t('exerciseStatistics.cardio.rpm', {
        defaultValue: '{{value}} rpm',
        value: formatLocalizedNumber(Math.round(cadence)),
      })
    : spmText(t, cadence);

/**
 * "9° · Light rain" for the air temperature and conditions at the start. The
 * temperature is stored in °C and shown in the account's temperature unit;
 * 0° is a real reading, so only null is skipped.
 */
function weatherText(
  t: TFunction,
  session: Pick<
    ExerciseActivityQueryItem,
    'weatherTempCelsius' | 'weatherCondition'
  >,
  temperatureUnit: TemperatureUnit
): string | null {
  const parts: string[] = [];
  if (session.weatherTempCelsius != null) {
    const fahrenheit = temperatureUnit === 'fahrenheit';
    const degrees = convertTemperature(
      session.weatherTempCelsius,
      temperatureUnit
    );
    const value = formatLocalizedNumber(Math.round(degrees));
    parts.push(
      fahrenheit
        ? t('exerciseStatistics.cardio.degreesF', {
            defaultValue: '{{value}}°F',
            value,
          })
        : t('exerciseStatistics.cardio.degreesC', {
            defaultValue: '{{value}}°C',
            value,
          })
    );
  }
  if (session.weatherCondition) parts.push(session.weatherCondition);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** A stride stored in centimetres, shown in feet with the miles setting. */
export function strideText(
  t: TFunction,
  strideLengthCm: number,
  distanceUnit: 'km' | 'miles'
): string {
  const feet = distanceUnit === 'miles';
  const value = formatLocalizedNumber(
    feet
      ? Math.round(strideLengthCm * FEET_PER_METER) / 100
      : Math.round(strideLengthCm) / 100,
    { maximumFractionDigits: 2 }
  );
  return feet
    ? t('exerciseStatistics.cardio.feet', {
        defaultValue: '{{value}} ft',
        value,
      })
    : t('exerciseStatistics.cardio.meters', {
        defaultValue: '{{value}} m',
        value,
      });
}

/** A speed in metres per second, shown to one decimal in km/h or mph. */
function speedText(
  t: TFunction,
  speedMps: number,
  distanceUnit: 'km' | 'miles'
): string {
  const miles = distanceUnit === 'miles';
  const unitMeters = miles ? METERS_PER_MILE : METERS_PER_KM;
  const speed = (speedMps * SECONDS_PER_HOUR) / unitMeters;
  const value = formatLocalizedNumber(speed, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return miles
    ? t('exerciseStatistics.cardio.mph', {
        defaultValue: '{{value}} mph',
        value,
      })
    : t('exerciseStatistics.cardio.kmh', {
        defaultValue: '{{value}} km/h',
        value,
      });
}

function positiveFinite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function resolvedSpeedMps(
  session: CardioSessionItem,
  distanceUnit: 'km' | 'miles'
): number | null {
  const explicit = positiveFinite(session.avgSpeedMps);
  if (explicit != null) return explicit;
  const durationSeconds = positiveFinite(session.durationMinutes * 60);
  if (durationSeconds != null) {
    const distanceMeters = positiveFinite(session.distanceMeters);
    if (distanceMeters != null) return distanceMeters / durationSeconds;
    const distanceFormatted = positiveFinite(session.distanceFormatted);
    if (distanceFormatted != null) {
      const unitMeters =
        distanceUnit === 'miles' ? METERS_PER_MILE : METERS_PER_KM;
      return (distanceFormatted * unitMeters) / durationSeconds;
    }
  }
  const paceSecondsPerKm = positiveFinite(session.avgPaceSecondsPerKm);
  if (paceSecondsPerKm != null) return METERS_PER_KM / paceSecondsPerKm;
  return null;
}

export function sessionStats(
  t: TFunction,
  session: CardioSessionItem,
  distanceUnit: 'km' | 'miles',
  temperatureUnit: TemperatureUnit,
  energyUnit: EnergyUnit = 'kcal'
): Stat[] {
  const stats: Stat[] = [];
  if (session.distanceFormatted != null && session.distanceFormatted > 0) {
    stats.push({
      key: 'distance',
      label: t('exerciseStatistics.cardio.distance', {
        defaultValue: 'Distance',
      }),
      value: `${formatLocalizedNumber(session.distanceFormatted, {
        maximumFractionDigits: 2,
      })} ${
        distanceUnit === 'miles'
          ? t('exerciseStatistics.cardio.unitMi', { defaultValue: 'mi' })
          : t('exerciseStatistics.cardio.unitKm', { defaultValue: 'km' })
      }`,
    });
  }
  if (session.durationMinutes > 0) {
    stats.push({
      key: 'duration',
      label: t('exerciseStatistics.cardio.duration', {
        defaultValue: 'Duration',
      }),
      value: minutesText(t, Math.round(session.durationMinutes)),
    });
  }
  const isCycling =
    classifyActivitySport({
      exerciseName: session.exerciseName,
      category: session.category,
      notes: session.notes,
    }).sport === 'cycling';
  const speedMps = isCycling
    ? resolvedSpeedMps(session, distanceUnit)
    : positiveFinite(session.avgSpeedMps);
  if (isCycling && speedMps != null) {
    stats.push({
      key: 'speed',
      label: t('exerciseStatistics.cardio.speed', { defaultValue: 'Speed' }),
      value: speedText(t, speedMps, distanceUnit),
    });
  } else if (session.formattedPace) {
    stats.push({
      key: 'pace',
      label: t('exerciseStatistics.cardio.pace', { defaultValue: 'Pace' }),
      value: session.formattedPace,
    });
  } else if (speedMps != null) {
    stats.push({
      key: 'speed',
      label: t('exerciseStatistics.cardio.speed', { defaultValue: 'Speed' }),
      value: speedText(t, speedMps, distanceUnit),
    });
  }
  if (session.floorsClimbed != null && session.floorsClimbed > 0) {
    const floors = Math.round(session.floorsClimbed);
    stats.push({
      key: 'floors',
      label: t('exerciseStatistics.cardio.floors', {
        defaultValue: 'Floors climbed',
      }),
      value: t('exerciseStatistics.cardio.floorsCount', {
        count: floors,
        formattedCount: formatLocalizedNumber(floors),
        defaultValue: '{{formattedCount}} floors',
        defaultValue_one: '{{formattedCount}} floor',
        defaultValue_other: '{{formattedCount}} floors',
      }),
    });
  }
  if (session.elevationGainMeters != null && session.elevationGainMeters > 0) {
    // Stored in metres; shown in feet with the miles setting, as distance is.
    const feet = distanceUnit === 'miles';
    const gain = feet
      ? session.elevationGainMeters * FEET_PER_METER
      : session.elevationGainMeters;
    const value = formatLocalizedNumber(Math.round(gain));
    stats.push({
      key: 'elevation',
      label: t('exerciseStatistics.cardio.elevationGain', {
        defaultValue: 'Elevation gain',
      }),
      value: feet
        ? t('exerciseStatistics.cardio.feet', {
            defaultValue: '{{value}} ft',
            value,
          })
        : t('exerciseStatistics.cardio.meters', {
            defaultValue: '{{value}} m',
            value,
          }),
    });
  }
  if (session.avgCadence != null && session.avgCadence > 0) {
    stats.push({
      key: 'cadence',
      label: t('exerciseStatistics.cardio.cadence', {
        defaultValue: 'Avg cadence',
      }),
      value: cadenceText(t, session.avgCadence, isCycling),
    });
  }
  if (session.strideLengthCm != null && session.strideLengthCm > 0) {
    stats.push({
      key: 'stride',
      label: t('exerciseStatistics.cardio.strideLength', {
        defaultValue: 'Stride length',
      }),
      value: strideText(t, session.strideLengthCm, distanceUnit),
    });
  }
  const weather = weatherText(t, session, temperatureUnit);
  if (weather) {
    stats.push({
      key: 'weather',
      label: t('exerciseStatistics.cardio.weather', {
        defaultValue: 'Weather',
      }),
      value: weather,
    });
  }
  if (session.avgHeartRate != null && session.avgHeartRate > 0) {
    const heartRateSource = heartRateSourceLabel(t, session.hrSource);
    stats.push({
      key: 'hr',
      label: heartRateSource
        ? t('exerciseStatistics.cardio.avgHeartRateFrom', {
            defaultValue: 'Avg heart rate · {{source}}',
            source: heartRateSource,
          })
        : t('exerciseStatistics.cardio.avgHeartRate', {
            defaultValue: 'Avg heart rate',
          }),
      value: bpmText(t, session.avgHeartRate),
    });
  }
  if (session.workoutEffort != null) {
    stats.push({
      key: 'effort',
      label: t('exerciseStatistics.cardio.effort', { defaultValue: 'Effort' }),
      value: t('workoutEffort.value', {
        defaultValue: '{{rating}}/10',
        rating: formatLocalizedNumber(session.workoutEffort),
      }),
    });
  }
  if (session.caloriesBurned > 0) {
    stats.push({
      key: 'calories',
      label:
        energyUnit === 'kJ'
          ? t('common.energy', { defaultValue: 'Energy' })
          : t('exerciseStatistics.cardio.caloriesLabel', {
              defaultValue: 'Calories',
            }),
      value: t('exerciseStatistics.cardio.caloriesWithUnit', {
        defaultValue: '{{value}} {{unit}}',
        value: formatEnergyNumber(session.caloriesBurned, energyUnit),
        unit: energyUnitLabel(energyUnit, t),
      }),
    });
  }
  return stats;
}
