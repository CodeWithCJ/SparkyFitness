import type { ResumableClientStorage } from '@assistant-ui/react-ai-sdk';

const text = (metadata: unknown, key: string): string | undefined => {
  const value: unknown =
    metadata && typeof metadata === 'object'
      ? Reflect.get(metadata, key)
      : undefined;
  return typeof value === 'string' ? value : undefined;
};

/** The turn whose answer the last saved message still waits for. */
export const pendingTurnId = (
  messages: readonly { isUser: boolean; metadata?: unknown }[]
): string | null => {
  const last = messages.at(-1);
  if (!last) return null;
  // An answer that goes on after an approval.
  if (!last.isUser) return text(last.metadata, 'pendingTurnId') ?? null;
  const state = text(last.metadata, 'turnState');
  if (state === 'complete' || state === 'cancelled') return null;
  return text(last.metadata, 'turnId') ?? null;
};

/**
 * Whether the answer goes on after an approval that is not saved yet. It can be
 * joined only once it is: before, the message lacks the call that is run.
 */
export const isApprovalBeingSaved = (
  messages: readonly { isUser: boolean; metadata?: unknown; parts?: unknown }[]
): boolean => {
  const last = messages.at(-1);
  return (
    !!last &&
    !last.isUser &&
    pendingTurnId(messages) !== null &&
    Array.isArray(last.parts) &&
    last.parts.some((part) => text(part, 'state') === 'approval-requested')
  );
};

/** Holds the turn being answered for one mounted thread. */
export const createTurnStorage = (
  initial: string | null
): ResumableClientStorage => {
  let turnId = initial;
  const listeners = new Set<() => void>();
  const set = (next: string | null) => {
    turnId = next;
    listeners.forEach((listener) => listener());
  };
  return {
    getStreamId: () => turnId,
    setStreamId: (id) => set(id),
    clear: () => set(null),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

const RETRY_MS = 2000;
const MAX_TRIES = 15;
// A little longer than the server lets an answer take.
const MAX_PENDING_TRIES = 170;

/**
 * The server is writing the answer, but it cannot be followed here. A 503 from
 * a proxy lacks the header.
 */
const isTurnPending = (response: Response) =>
  response.status === 503 && response.headers.has('Retry-After');

/** The server's own word that it has the message, which a proxy cannot give. */
const isMessageTaken = (response: Response) =>
  isTurnPending(response) && response.headers.get('X-Turn-State') === 'pending';

const isGatewayError = (response: Response) =>
  [502, 503, 504].includes(response.status);

export const pause = (
  signal: AbortSignal | null | undefined,
  milliseconds = RETRY_MS
) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, milliseconds);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
  });

const errorOf = async (response: Response): Promise<string | undefined> => {
  try {
    return text(await response.clone().json(), 'error');
  } catch {
    return undefined;
  }
};

/** Where the answer to a turn can be joined. */
export const turnStreamUrl = (turnId: string): string =>
  `/api/chat/turns/${encodeURIComponent(turnId)}/stream`;

// The end of every whole answer.
const DONE = '[DONE]';

/** Passes an answer on; `onLost` runs in its place when it breaks off. */
const untilLost = (
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal | null | undefined,
  onLost: () => void
): ReadableStream<Uint8Array> => {
  const reader = body.getReader();
  let tail = '';
  const lose = async (
    controller: ReadableStreamDefaultController<Uint8Array>,
    error: unknown
  ) => {
    try {
      // Not at once: a connection that keeps breaking would reload nonstop.
      await pause(signal);
    } catch {
      // Closed meanwhile.
      controller.error(error);
      return;
    }
    onLost();
  };
  return new ReadableStream({
    pull: async (controller) => {
      try {
        const { done, value } = await reader.read();
        if (!done) {
          tail = (tail + String.fromCharCode(...value.slice(-16))).slice(-16);
          controller.enqueue(value);
        } else if (tail.includes(DONE)) controller.close();
        // A proxy or a restart can end it early without an error.
        else await lose(controller, new Error('The answer broke off.'));
      } catch (error) {
        await lose(controller, error);
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
};

/** Whether the server has the turn; tries for a while when it is out of reach. */
const hasArrived = async (
  turnId: string,
  init: RequestInit | undefined
): Promise<boolean> => {
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    await pause(init?.signal);
    try {
      const response = await fetch(turnStreamUrl(turnId), {
        headers: init?.headers,
        signal: init?.signal,
      });
      void response.body?.cancel().catch(() => {});
      if (response.status === 404) return false;
      // Anything else, such as a proxy's error, says nothing about the turn.
      if (
        response.ok ||
        [410, 422].includes(response.status) ||
        isTurnPending(response)
      )
        return true;
    } catch {
      // Still out of reach, or closed, which ends the next pause.
    }
  }
  return false;
};

/** Sends a message nobody waits for; resolves to why it was not taken. */
const sendUnwatched = async (
  input: RequestInfo | URL,
  init: RequestInit,
  turnId: string | null
): Promise<unknown> => {
  let failure: unknown;
  try {
    const response = await fetch(input, init);
    if (response.ok || isMessageTaken(response)) {
      void response.body?.cancel().catch(() => {});
      return null;
    }
    failure = new Error(await errorOf(response));
    if (!isGatewayError(response)) return failure;
  } catch (error) {
    failure = error;
  }
  return turnId && (await hasArrived(turnId, init)) ? null : failure;
};

/** Whether an answer is still being written. */
export const isTurnRunning = async (
  turnId: string,
  init: RequestInit
): Promise<boolean> => {
  const response = await fetch(turnStreamUrl(turnId), init);
  void response.body?.cancel().catch(() => {});
  return response.ok || isTurnPending(response);
};

/** Waits until nothing more is written for a turn. */
export const waitUntilTurnEnds = async (
  turnId: string,
  init: RequestInit
): Promise<void> => {
  for (let tries = 0; tries < MAX_PENDING_TRIES; tries++) {
    const response = await fetch(turnStreamUrl(turnId), init);
    await response.text();
    if (!isTurnPending(response)) return;
    await pause(undefined);
  }
};

const closed = (signal: AbortSignal | null | undefined) =>
  new Promise<never>((_resolve, reject) => {
    const stop = () => reject(signal?.reason);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
  });

interface TurnFetchOptions {
  /** The turn being sent. */
  getTurnId: () => string | null;
  /** Whether the message being sent was cut off by leaving its thread. */
  hasLeft: () => boolean;
  /** A message whose thread was left did not reach the server. */
  onUnsent: (error: unknown) => void;
  /**
   * False once a message was sent, which joining an older answer would mix
   * with, or once that answer is being stopped.
   */
  isJoinWanted: () => boolean;
  /**
   * Runs when the saved messages are the way to go on: the answer to join is
   * saved by now or was stopped (`isSettled`), or the connection was lost.
   */
  reload: (isSettled: boolean) => void;
  /** Whether the answer to join is being written where it cannot be followed. */
  onWait: (isWaiting: boolean) => void;
}

/** Sends a message, or joins the answer to one. */
export const createTurnFetch =
  ({
    getTurnId,
    hasLeft,
    onUnsent,
    isJoinWanted,
    reload,
    onWait,
  }: TurnFetchOptions): typeof globalThis.fetch =>
  async (input, init) => {
    const isJoining = init?.method === 'GET';
    // The thread was left while its message was being prepared.
    if (!isJoining && init?.signal?.aborted && hasLeft()) {
      const failure = await sendUnwatched(
        input,
        { ...init, signal: undefined },
        getTurnId()
      );
      if (failure) onUnsent(failure);
      throw init.signal.reason;
    }
    let pendingTries = 0;
    for (let tries = 1; ; tries++) {
      let response: Response;
      try {
        response = await fetch(input, init);
      } catch (error) {
        if (init?.signal?.aborted) throw error;
        if (isJoining) {
          if (tries >= MAX_TRIES) throw error;
          await pause(init.signal);
          continue;
        }
        // The message may have arrived although its answer did not.
        const turnId = getTurnId();
        if (!turnId || !(await hasArrived(turnId, init))) throw error;
        reload(false);
        return closed(init?.signal);
      }
      if (isJoining && !isJoinWanted()) {
        void response.body?.cancel().catch(() => {});
        onWait(false);
        // Any reply would end the state of the message being answered now.
        return closed(init.signal);
      }
      if (isJoining) onWait(isTurnPending(response));
      if (response.ok) {
        if (!response.body) return response;
        return new Response(
          untilLost(response.body, init?.signal, () => reload(false)),
          { status: response.status, headers: response.headers }
        );
      }
      if (isJoining) {
        const isPending =
          isTurnPending(response) && ++pendingTries < MAX_PENDING_TRIES;
        if (isPending) tries = 0;
        if (isPending || (response.status >= 500 && tries < MAX_TRIES)) {
          await pause(init.signal);
          continue;
        }
        if (response.status === 404 || response.status === 410) {
          reload(true);
          return new Response(null, { status: 204 });
        }
      }
      // A proxy that gave up says nothing about the message, and 503 is also the
      // server's own word for an answer that cannot be followed here.
      if (!isJoining && isGatewayError(response)) {
        const turnId = getTurnId();
        if (
          turnId &&
          (isMessageTaken(response) || (await hasArrived(turnId, init)))
        ) {
          reload(false);
          return closed(init?.signal);
        }
      }
      const error = await errorOf(response);
      if (error) throw new Error(error);
      return response;
    }
  };
