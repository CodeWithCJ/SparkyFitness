/** What is read of a response, so that both apps can pass their own. */
interface Reply {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  body?: { cancel(): Promise<void> } | null;
  json(): Promise<unknown>;
}

const MAX_TRIES = 15;

/** A proxy or the server gave up, which does not tell whether it was saved. */
export const isArrivalUnknown = ({ status }: Reply): boolean => status >= 500;

/**
 * The server has the message and is answering it elsewhere. Other 503s, such as
 * a proxy's or one for a lost database, lack the header.
 */
export const isChatTurnPending = ({ status, headers }: Reply): boolean =>
  status === 503 && headers.get('X-Turn-State') === 'pending';

const drop = (reply: Reply) => {
  void reply.body?.cancel().catch(() => {});
};

/**
 * Whether a message reached the server after its request failed. Sending it
 * again then would double it. Asks for the turn until there is a clear answer,
 * and is undefined when there was none. `wait` runs before each try, and ends
 * the search when it rejects.
 */
export async function hasChatTurnArrived(
  askForTurn: () => Promise<Reply>,
  wait: () => Promise<void>
): Promise<boolean | undefined> {
  let isMissing = false;
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    await wait();
    try {
      const reply = await askForTurn();
      drop(reply);
      if (reply.status === 404) {
        // Once may only mean that a slow server is still saving it.
        if (isMissing) return false;
        isMissing = true;
        continue;
      }
      if (
        reply.ok ||
        reply.status === 410 ||
        reply.status === 422 ||
        isChatTurnPending(reply)
      )
        return true;
    } catch {
      // Still out of reach.
    }
  }
  return undefined;
}

export interface UnsentChatMessage {
  /** The server does not have it. Otherwise that could not be found out. */
  isLost: boolean;
  /** Why the server refused it, in its own words. */
  reason?: string;
}

/** Sends a message nobody waits for; null once the server has it. */
export async function sendChatUnwatched(
  send: () => Promise<Reply>,
  hasArrived: () => Promise<boolean | undefined>
): Promise<UnsentChatMessage | null> {
  let reason: string | undefined;
  try {
    const reply = await send();
    if (reply.ok || isChatTurnPending(reply)) {
      drop(reply);
      return null;
    }
    const body = await reply.json().catch(() => null);
    const error: unknown =
      body && typeof body === 'object' ? Reflect.get(body, 'error') : null;
    if (typeof error === 'string') reason = error;
    if (!isArrivalUnknown(reply)) return { isLost: true, reason };
  } catch {
    // The connection was lost, maybe only after the message arrived.
  }
  const arrived = await hasArrived();
  return arrived ? null : { isLost: arrived === false, reason };
}
