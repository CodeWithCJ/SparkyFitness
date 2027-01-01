import { getTodayDate } from '../utils/dateUtils';
import { useLatestMeasurementsOnOrBefore } from './useMeasurements';

/** The latest height the person logged, to scale camera estimates. */
export function useBodyHeightCm(): number | null {
  const { latestMeasurements } = useLatestMeasurementsOnOrBefore({
    date: getTodayDate(),
  });
  return Number(latestMeasurements?.height) || null;
}
