/**
 * How long a one-time pass (the workout player's warm-ups) waits for a read
 * it can do without, as the app's workout start does.
 */
export const OPTIONAL_READ_WAIT_MS = 2_000;

/** Settles as `promise` does, or rejects once `ms` has passed. */
export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Read took too long')), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}
