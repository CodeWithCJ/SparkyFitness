/** `data.kind` carried by every routine reminder notification. */
export const ROUTINE_REMINDER_KIND = 'routine-reminder';

/** The stable identifier of one routine reminder slot. */
export function routineReminderIdentifier(
  categoryId: string,
  date: string,
  time: string
): string {
  return `routine_${categoryId}_${date.replaceAll('-', '')}_${time.replace(':', '')}`;
}

/** Local clock of an instant as `YYYY-MM-DD` and `HH:MM`. */
export function localDayAndTime(now: Date): { date: string; time: string } {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hour = String(now.getHours()).padStart(2, '0');
  const minute = String(now.getMinutes()).padStart(2, '0');
  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
}

/** Local instant for a `YYYY-MM-DD` day and `HH:MM` time. */
export function routineReminderFireAt(date: string, time: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}
