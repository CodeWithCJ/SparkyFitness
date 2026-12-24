import { format } from 'date-fns';

/**
 * Saving a goal from today on replaces the scheduled goals from its start date
 * up to, not including, this day.
 */
export function goalCascadeEnd(startDate: string): string {
  const end = new Date(startDate);
  end.setMonth(end.getMonth() + 6);
  return format(end, 'yyyy-MM-dd');
}
