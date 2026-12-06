import { addDays, compareDays } from '@workspace/shared';

export function* dateRangeWindows(
  startDate: string,
  endDate: string,
  maxDays: number
): Generator<{ startDate: string; endDate: string }> {
  if (!Number.isInteger(maxDays) || maxDays < 1) {
    throw new Error('Date range window must be a positive number of days');
  }
  let start = startDate;
  while (compareDays(start, endDate) <= 0) {
    const last = addDays(start, maxDays - 1);
    const end = compareDays(last, endDate) < 0 ? last : endDate;
    yield { startDate: start, endDate: end };
    start = addDays(end, 1);
  }
}
