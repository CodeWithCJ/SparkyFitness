// What the web and mobile test forms share.

import { compareDays } from '../utils/timezone.ts';
import { CYCLE_TEST_MAX_TC_RATIO } from '../schemas/api/CycleTest.api.zod.ts';

/**
 * Reads a typed T/C ratio. Empty is `null`, a number in range is rounded to two
 * decimals, anything else is `undefined` (show an error). A comma is accepted
 * as the decimal mark.
 */
export function parseTcRatio(text: string): number | null | undefined {
  const trimmed = text.trim().replace(',', '.');
  if (trimmed === '') return null;
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  if (value > CYCLE_TEST_MAX_TC_RATIO) return undefined;
  return Math.round(value * 100) / 100;
}

export interface PregnancyPrefill {
  basis: 'conception' | 'lmp';
  date: string;
}

/**
 * Dates to start the pregnancy setup form with after a positive test:
 * conception on the estimated ovulation day, else the last period on the
 * current cycle's start. Days after the test are not usable.
 */
export function pregnancyPrefillFromTest({
  testDay,
  ovulationDay,
  cycleStart,
}: {
  testDay: string;
  ovulationDay: string | null | undefined;
  cycleStart: string | null | undefined;
}): PregnancyPrefill | null {
  if (ovulationDay && compareDays(ovulationDay, testDay) <= 0) {
    return { basis: 'conception', date: ovulationDay };
  }
  if (cycleStart && compareDays(cycleStart, testDay) <= 0) {
    return { basis: 'lmp', date: cycleStart };
  }
  return null;
}
