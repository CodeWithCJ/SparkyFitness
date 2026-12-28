export interface ImportSlotLimiterOptions {
  maxGlobal: number;
  maxPerUser: number;
  maxQueued?: number;
  maxWaitMs?: number;
  busyMessage: string;
}

interface Waiter {
  userId: string;
  resolve: (release: () => void) => void;
  reject: (error: Error & { status: number }) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * Bounded, FIFO import gate shared by bulk import callers.
 *
 * A user cannot run two imports at once (same immediate 429 as before), while
 * globally full slots queue instead of rejecting every other account. FIFO
 * handoff means accounts that keep sending imports cannot jump ahead of users
 * already waiting. Queue length and wait time are bounded so requests fail
 * fast rather than piling up.
 */
export function createImportSlotLimiter({
  maxGlobal,
  maxPerUser,
  maxQueued = 32,
  maxWaitMs = 15_000,
  busyMessage,
}: ImportSlotLimiterOptions) {
  let activeGlobal = 0;
  const activeByUser = new Map<string, number>();
  const queuedByUser = new Map<string, number>();
  const queue: Waiter[] = [];

  const busyError = (): Error & { status: number } =>
    Object.assign(new Error(busyMessage), { status: 429 });

  const decrementMap = (map: Map<string, number>, key: string) => {
    const next = (map.get(key) ?? 1) - 1;
    if (next <= 0) map.delete(key);
    else map.set(key, next);
  };

  const createRelease = (userId: string) => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeGlobal = Math.max(0, activeGlobal - 1);
      decrementMap(activeByUser, userId);
      drain();
    };
  };

  function drain() {
    while (activeGlobal < maxGlobal && queue.length > 0) {
      const waiter = queue.shift();
      if (!waiter) return;
      if (waiter.timer !== undefined) clearTimeout(waiter.timer);
      decrementMap(queuedByUser, waiter.userId);
      activeGlobal++;
      activeByUser.set(
        waiter.userId,
        (activeByUser.get(waiter.userId) ?? 0) + 1
      );
      waiter.resolve(createRelease(waiter.userId));
    }
  }

  async function run<T>(
    userId: string,
    work: (release: () => void) => Promise<T>
  ): Promise<T> {
    const userActive = activeByUser.get(userId) ?? 0;
    if (userActive >= maxPerUser) {
      throw busyError();
    }
    if ((queuedByUser.get(userId) ?? 0) >= 1) {
      throw busyError();
    }
    if (activeGlobal < maxGlobal && queue.length === 0) {
      activeGlobal++;
      activeByUser.set(userId, userActive + 1);
      const release = createRelease(userId);
      try {
        return await work(release);
      } finally {
        release();
      }
    }
    if (queue.length >= maxQueued) {
      throw busyError();
    }
    const release = await new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = { userId, resolve, reject };
      waiter.timer = setTimeout(() => {
        const index = queue.indexOf(waiter);
        if (index !== -1) queue.splice(index, 1);
        decrementMap(queuedByUser, userId);
        reject(busyError());
      }, maxWaitMs);
      (waiter.timer as { unref?: () => void }).unref?.();
      queue.push(waiter);
      queuedByUser.set(userId, (queuedByUser.get(userId) ?? 0) + 1);
    });
    try {
      return await work(release);
    } finally {
      release();
    }
  }

  return { run };
}
