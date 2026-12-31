/** What is read of a response, so that both apps can pass their own. */
interface Reply {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  body?: { cancel(): Promise<void> } | null;
  json(): Promise<unknown>;
}

const MAX_TRIES = 15;

/** A proxy that gave up, or a server that did: neither tells of the message. */
export const isGatewayError = ({ status }: Reply): boolean =>
  [502, 503, 504].includes(status);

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
 * again then would double it. Asks for the turn until there is a clear answer;
 * `wait` runs before each try, and ends the search when it rejects.
 */
export async function hasChatTurnArrived(
  askForTurn: () => Promise<Reply>,
  wait: () => Promise<void>
): Promise<boolean> {
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    await wait();
    try {
      const reply = await askForTurn();
      drop(reply);
      if (reply.status === 404) return false;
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
  return false;
}

/** Sends a message nobody waits for; resolves to why it did not arrive. */
export async function sendChatUnwatched(
  send: () => Promise<Reply>,
  hasArrived: () => Promise<boolean>
): Promise<Error | null> {
  let failure: Error;
  try {
    const reply = await send();
    if (reply.ok || isChatTurnPending(reply)) {
      drop(reply);
      return null;
    }
    const body = await reply.json().catch(() => null);
    const error: unknown =
      body && typeof body === 'object' ? Reflect.get(body, 'error') : null;
    failure = new Error(typeof error === 'string' ? error : '');
    if (!isGatewayError(reply)) return failure;
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
  }
  return (await hasArrived()) ? null : failure;
}
