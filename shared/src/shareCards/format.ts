import { KG_PER_LB } from '../utils/exerciseLoad.ts';

export interface ShareUnits {
  weight: 'kg' | 'lbs';
  distance: 'km' | 'miles';
  energy: 'kcal' | 'kJ';
  /** BCP 47, for numbers. */
  locale?: string;
}

const KM_PER_MILE = 1.609344;
const KJ_PER_KCAL = 4.184;

export function shareFormat(units: ShareUnits) {
  const number = (value: number, digits = 0) =>
    new Intl.NumberFormat(units.locale, {
      maximumFractionDigits: digits,
    }).format(value);
  const inWeight = (kg: number) =>
    units.weight === 'lbs' ? kg / KG_PER_LB : kg;
  const inDistance = (km: number) =>
    units.distance === 'miles' ? km / KM_PER_MILE : km;
  const distanceUnit = units.distance === 'miles' ? 'mi' : 'km';
  const weightUnit = units.weight === 'lbs' ? 'lb' : 'kg';
  return {
    number,
    weightValue: inWeight,
    weight: (kg: number, digits = 1) =>
      `${number(inWeight(kg), digits)} ${weightUnit}`,
    /** "-12 lb" or "+3 lb". */
    weightChange: (kg: number) => {
      const value = Math.round(inWeight(kg) * 10) / 10;
      return `${value > 0 ? '+' : ''}${number(value, 1)} ${weightUnit}`;
    },
    percentChange: (from: number, to: number) => {
      const value = Math.round(((to - from) / from) * 1000) / 10;
      return `${value > 0 ? '+' : ''}${number(value, 1)}%`;
    },
    distance: (km: number) => `${number(inDistance(km), 2)} ${distanceUnit}`,
    /** A set's distance: a short carry reads in meters. */
    setDistance: (km: number) =>
      km < 1
        ? `${number(km * 1000, 0)} m`
        : `${number(inDistance(km), 2)} ${distanceUnit}`,
    /** "8:25 /mi"; empty without a distance and a time. */
    pace: (km: number, minutes: number) => {
      if (!(km > 0) || !(minutes > 0)) return '';
      const total = Math.round((minutes * 60) / inDistance(km));
      return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')} /${distanceUnit}`;
    },
    energy: (kcal: number) =>
      `${number(units.energy === 'kJ' ? kcal * KJ_PER_KCAL : kcal)} ${units.energy}`,
    elevation: (meters: number) =>
      units.distance === 'miles'
        ? `${number(meters * 3.28084)} ft`
        : `${number(meters)} m`,
    grams: (grams: number) => `${number(grams, grams < 10 ? 1 : 0)} g`,
  };
}
export type ShareFormat = ReturnType<typeof shareFormat>;
