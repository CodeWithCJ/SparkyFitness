export type JournalDateRangeOption = 'today' | 'week' | '30d';

function utcDay(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function toDayString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function startOfWeek(date: string): string {
  const day = utcDay(date);
  const offset = (day.getUTCDay() + 6) % 7; // Monday first
  day.setUTCDate(day.getUTCDate() - offset);
  return toDayString(day);
}

function endOfWeek(date: string): string {
  const day = utcDay(startOfWeek(date));
  day.setUTCDate(day.getUTCDate() + 6);
  return toDayString(day);
}

/**
 * Filter ranges anchored to the Diary day being viewed (not the wall clock),
 * so a note added to a past Diary day stays visible.
 */
export function journalRangeFor(
  range: JournalDateRangeOption,
  anchorDate: string
): { startDate: string; endDate: string } {
  if (range === 'today') {
    return { startDate: anchorDate, endDate: anchorDate };
  }
  if (range === 'week') {
    return {
      startDate: startOfWeek(anchorDate),
      endDate: endOfWeek(anchorDate),
    };
  }
  const day = utcDay(anchorDate);
  day.setUTCDate(day.getUTCDate() - 29);
  return { startDate: toDayString(day), endDate: anchorDate };
}
