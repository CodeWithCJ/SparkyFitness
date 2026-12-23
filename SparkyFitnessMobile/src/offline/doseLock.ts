/**
 * One check-then-write of a medication's doses of a day at a time. The reminder
 * buttons and the upload of an offline dose both read the day's slot and then
 * fill it; run side by side on reconnect, both would see it empty and log the
 * dose twice. Other medications are not held up.
 */
const tails = new Map<string, Promise<unknown>>();

export function withDoseLock<T>(
  medicationIds: readonly string[],
  entryDate: string,
  work: () => Promise<T>
): Promise<T> {
  const keys = [...new Set(medicationIds)].map((id) => `${id}:${entryDate}`);
  // Taken for every key at once, so two callers can never wait on each other.
  const next = Promise.all(keys.map((key) => tails.get(key))).then(work);
  const tail = next.catch(() => undefined);
  for (const key of keys) tails.set(key, tail);
  void tail.then(() => {
    for (const key of keys) if (tails.get(key) === tail) tails.delete(key);
  });
  return next;
}
