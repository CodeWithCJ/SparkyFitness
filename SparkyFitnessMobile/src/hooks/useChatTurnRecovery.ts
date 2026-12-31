import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  ChatConnectionError,
  PrematureChatClose,
} from '../services/api/chatTransport';
import { randomUUID } from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { AssistantChatTransport } from '@assistant-ui/react-ai-sdk';
import {
  getActiveServerConfig,
  proxyHeadersToRecord,
  type ServerConfig,
} from '../services/storage';
import { getAuthHeaders } from '../services/api/authService';
import { normalizeUrl } from '../services/api/apiClient';
import {
  loadChatHistory,
  stopChatTurn,
  mapHistoryToInitialMessages,
} from '../services/api/chatApi';
import {
  hasAnswerTo,
  pendingHistoryTurn,
  recoverChatTurn,
  waitForHistory,
  type TerminalChatTurn,
} from '../services/api/chatTurnRecovery';

type Seed = ReturnType<typeof mapHistoryToInitialMessages>;

export function sameChatAccount(
  current: ServerConfig | null,
  owner: ServerConfig
): current is ServerConfig {
  return (
    !!current &&
    current.id === owner.id &&
    current.url === owner.url &&
    getAuthHeaders(current).Authorization ===
      getAuthHeaders(owner).Authorization
  );
}

async function readReplay(
  config: ServerConfig,
  id: string,
  signal: AbortSignal
) {
  const transport = new AssistantChatTransport({
    api: normalizeUrl(config.url) + '/api/chat/turns',
    fetch: expoFetch as unknown as typeof globalThis.fetch,
    headers: {
      ...proxyHeadersToRecord(config.proxyHeaders),
      ...getAuthHeaders(config),
    },
  });
  try {
    const stream = await transport.reconnectToStream({
      chatId: id,
      abortSignal: signal,
    });
    const reader = stream?.getReader();
    if (reader) {
      const cancelReader = () => {
        void reader.cancel().catch(() => {});
      };
      signal.addEventListener('abort', cancelReader);
      try {
        while (!signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value.type === 'error')
            return { terminal: true, error: value.errorText } as const;
          if (value.type === 'abort') return { terminal: true } as const;
        }
      } finally {
        signal.removeEventListener('abort', cancelReader);
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
    return 'closed' as const;
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      if (error.statusCode === 503) return 'pending' as const;
      if (
        (error.statusCode === 410 || error.statusCode === 422) &&
        'responseBody' in error &&
        typeof error.responseBody === 'string'
      ) {
        let details: unknown;
        try {
          details = JSON.parse(error.responseBody);
        } catch {
          // Older servers may return a plain-text HTTP status.
        }
        if (details && typeof details === 'object') {
          if (
            error.statusCode === 410 &&
            'cancelled' in details &&
            details.cancelled === true
          )
            return { terminal: true } as const;
          if (
            error.statusCode === 422 &&
            'error' in details &&
            typeof details.error === 'string'
          )
            return { terminal: true, error: details.error } as const;
        }
      }
      if (error.statusCode === 410 || error.statusCode === 404)
        return 'expired' as const;
    }
    throw error;
  }
}

// ChatThread remounts after restoring history. An undelivered Stop must
// survive that remount, and only the originating account may retry it.
type Cancellation = {
  id: string;
  owner: ServerConfig;
  sending: boolean;
  retryRequested: boolean;
  /** Its thread went on showing the answer, as it may end by itself first. */
  isFollowed?: boolean;
};
const cancellations = new Set<Cancellation>();

function cancellationFor(owner: ServerConfig, id: string) {
  for (const target of cancellations) {
    if (target.id === id && sameChatAccount(owner, target.owner)) return target;
  }
}

export function useChatTurnRecovery(
  owner: ServerConfig,
  /** The coach whose thread this is; null is the main Sparky chat. */
  coachId: string | null,
  /** The chat it is saved in, which a new one has only once it was sent. */
  getChatId: () => string | null,
  seed: Seed,
  settledTurnId: string | undefined,
  onRecovered: (history: Seed, turnId: string) => void,
  onError: (error: Error) => void
) {
  const initialTurn = pendingHistoryTurn(seed);
  const pending = useRef(
    initialTurn === settledTurnId ? undefined : initialTurn
  );
  // If refreshing the committed history is interrupted, retry the read alone.
  const terminal = useRef<TerminalChatTurn | undefined>(undefined);
  const retryStops = useCallback(() => {
    async function deliver(target: Cancellation) {
      target.sending = true;
      try {
        do {
          target.retryRequested = false;
          try {
            if (!sameChatAccount(await getActiveServerConfig(), target.owner))
              continue;
            await stopChatTurn(target.owner, target.id);
            cancellations.delete(target);
            return;
          } catch (error) {
            const active = await getActiveServerConfig().catch(() => null);
            if (sameChatAccount(active, target.owner) && !target.retryRequested)
              onError(error instanceof Error ? error : Error(String(error)));
          }
        } while (target.retryRequested);
      } finally {
        target.sending = false;
      }
    }
    for (const target of cancellations) {
      if (!sameChatAccount(owner, target.owner)) continue;
      if (target.sending) target.retryRequested = true;
      else void deliver(target);
    }
  }, [owner, onError]);
  const reader = useRef<AbortController | undefined>(undefined);
  // An answer is being written where this thread does not show it.
  const [unseen, setUnseen] = useState<'answering' | 'stopping' | undefined>(
    undefined
  );
  const backgrounded = useRef(false);
  const interrupted = useRef(false);
  const reportedRuntimeError = useRef<string | undefined>(undefined);
  const disconnected = useRef<ChatConnectionError | undefined>(undefined);
  const missingPrompt = useRef(false);
  const recover = useCallback(async () => {
    const id = pending.current;
    if (!id || reader.current) return;
    const cancellation = cancellationFor(owner, id);
    if (cancellation && !cancellation.isFollowed) {
      pending.current = undefined;
      return;
    }
    const controller = new AbortController();
    reader.current = controller;
    const { signal } = controller;
    try {
      if (
        !sameChatAccount(await getActiveServerConfig(), owner) ||
        signal.aborted
      )
        return;
      const readHistory = async () =>
        mapHistoryToInitialMessages(
          await loadChatHistory(owner, signal, coachId, getChatId())
        );
      const result =
        terminal.current ??
        (await recoverChatTurn(id, signal, readHistory, async () => {
          setUnseen('answering');
          const replay = await readReplay(owner, id, signal);
          // It is over; only its text is still to be read.
          if (replay !== 'pending' && !signal.aborted) setUnseen(undefined);
          return replay;
        }));
      if (
        !sameChatAccount(await getActiveServerConfig(), owner) ||
        signal.aborted
      )
        return;
      let history: Seed | undefined;
      if (result && !Array.isArray(result)) {
        if (
          !terminal.current &&
          result.error !== undefined &&
          result.error !== reportedRuntimeError.current
        )
          onError(new Error(result.error));
        terminal.current = result;
        history = await readHistory();
        if (
          !sameChatAccount(await getActiveServerConfig(), owner) ||
          signal.aborted
        )
          return;
      } else {
        history = result;
      }
      if (history) {
        pending.current = undefined;
        onRecovered(history, id);
      } else {
        missingPrompt.current = true;
        if (disconnected.current) onError(disconnected.current);
      }
    } catch (error) {
      if (
        sameChatAccount(
          await getActiveServerConfig().catch(() => null),
          owner
        ) &&
        !signal.aborted &&
        terminal.current?.error === undefined
      ) {
        onError(error instanceof Error ? error : Error(String(error)));
      }
    } finally {
      if (reader.current === controller) {
        reader.current = undefined;
        setUnseen(undefined);
      }
    }
  }, [owner, coachId, getChatId, onRecovered, onError]);

  const begin = useCallback((recoverable: boolean) => {
    reader.current?.abort();
    reader.current = undefined;
    setUnseen(undefined);
    interrupted.current = false;
    terminal.current = undefined;
    reportedRuntimeError.current = undefined;
    disconnected.current = undefined;
    missingPrompt.current = false;
    pending.current = recoverable ? randomUUID() : undefined;
    return pending.current;
  }, []);

  const stop = useCallback(() => {
    const id = pending.current;
    if (id) {
      if (!cancellationFor(owner, id))
        cancellations.add({ id, owner, sending: false, retryRequested: false });
      pending.current = undefined;
      reader.current?.abort();
      reader.current = undefined;
      setUnseen(undefined);
    }
    retryStops();
  }, [owner, retryStops]);

  /** Ends an answer this thread does not show, then shows what there is. */
  const stopUnseen = useCallback(async () => {
    const id = pending.current;
    if (!id) return;
    stop();
    const controller = new AbortController();
    reader.current = controller;
    const { signal } = controller;
    setUnseen('stopping');
    try {
      do await waitForHistory(signal);
      while (!signal.aborted && cancellationFor(owner, id)?.sending);
      if (signal.aborted) return;
      const undelivered = cancellationFor(owner, id);
      if (undelivered) {
        // That was reported, and is tried again later. Until then, go on with
        // the answer, which can be stopped again.
        undelivered.isFollowed = true;
        pending.current = id;
        return;
      }
      let history: Seed;
      // Another server process saves what it has a little later. There is
      // nothing to wait for when it had not written anything.
      for (let tries = 1; ; tries++) {
        history = mapHistoryToInitialMessages(
          await loadChatHistory(owner, signal, coachId, getChatId())
        );
        if (tries === 3 || hasAnswerTo(id, history)) break;
        await waitForHistory(signal);
        if (signal.aborted) return;
      }
      if (
        sameChatAccount(await getActiveServerConfig(), owner) &&
        !signal.aborted
      )
        onRecovered(history, id);
    } catch {
      // It was stopped, but not loaded: try that again, and report it there.
      if (!signal.aborted) pending.current = id;
    } finally {
      // Left for the background: what was written is loaded on return.
      if (signal.aborted && backgrounded.current) pending.current ??= id;
      if (reader.current === controller) {
        reader.current = undefined;
        setUnseen(undefined);
        if (pending.current) void recover();
      }
    }
  }, [owner, coachId, getChatId, stop, recover, onRecovered]);

  useEffect(() => {
    function stopReader() {
      reader.current?.abort();
      reader.current = undefined;
      setUnseen(undefined);
    }
    if (AppState.currentState !== 'background') {
      retryStops();
      void recover();
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (backgrounded.current) {
          // The app was left before this Stop was delivered.
          if (pending.current && cancellationFor(owner, pending.current)) {
            void stopUnseen();
          } else {
            retryStops();
            void recover();
          }
        }
        backgrounded.current = false;
      } else if (state === 'background') {
        backgrounded.current = true;
        interrupted.current = !!pending.current;
        stopReader();
      }
    });
    return () => {
      stopReader();
      subscription.remove();
    };
  }, [owner, recover, retryStops, stopUnseen]);

  const finish = useCallback(
    (isAbort: boolean, isDisconnect: boolean, isError: boolean) => {
      if (
        terminal.current ||
        reader.current ||
        isDisconnect ||
        (isError && disconnected.current) ||
        (isAbort && backgrounded.current)
      )
        return;
      pending.current = undefined;
    },
    []
  );
  const handleError = useCallback(
    (error: Error) => {
      if (terminal.current) return;
      disconnected.current =
        error instanceof ChatConnectionError ? error : undefined;
      if (error instanceof PrematureChatClose && pending.current) {
        if (!backgrounded.current && !missingPrompt.current) void recover();
        if (!missingPrompt.current) return;
      }
      if (disconnected.current && interrupted.current && !missingPrompt.current)
        return;
      reportedRuntimeError.current = error.message;
      onError(error);
    },
    [onError, recover]
  );
  return { begin, finish, handleError, stop, unseen, stopUnseen };
}
