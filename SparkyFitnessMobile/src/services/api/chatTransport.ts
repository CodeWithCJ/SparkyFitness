import { AssistantChatTransport } from '@assistant-ui/react-ai-sdk';
import type { useChatRuntime } from '@assistant-ui/react-ai-sdk';
import { fetch as expoFetch } from 'expo/fetch';
import {
  hasChatTurnArrived,
  sendChatUnwatched,
  type UnsentChatMessage,
} from '@workspace/shared';

type Seed = NonNullable<
  NonNullable<Parameters<typeof useChatRuntime>[0]>['messages']
>;

// NSURLSession reports translated strings, sometimes after the app is active
// again. Mark failures at the Expo I/O boundary, before the SDK decodes SSE.
// Provider errors are valid SSE data and retain their original SDK behavior.
export class ChatConnectionError extends Error {}
export class PrematureChatClose extends ChatConnectionError {}
function connectionError(error: unknown) {
  if (error instanceof Error && error.name === 'AbortError') return error;
  return new ChatConnectionError(
    error instanceof Error ? error.message : String(error)
  );
}

export const chatFetch: typeof globalThis.fetch = async (input, init) => {
  try {
    return await (expoFetch as unknown as typeof globalThis.fetch)(input, init);
  } catch (error) {
    throw connectionError(error);
  }
};

/** Whether the message sent to `url` as this turn reached the server. */
export const hasArrived = async (
  url: string,
  headers: RequestInit['headers'],
  turnId: string | undefined
): Promise<boolean | undefined> =>
  turnId
    ? hasChatTurnArrived(
        () =>
          chatFetch(
            url.replace(
              /stream$/,
              `turns/${encodeURIComponent(turnId)}/stream`
            ),
            { headers }
          ),
        () => new Promise((resolve) => setTimeout(resolve, 2000))
      )
    : undefined;

/** Sends a message nobody waits for; null once the server has it. */
export const sendUnwatched = (
  url: string,
  init: RequestInit,
  turnId: string | undefined
): Promise<UnsentChatMessage | null> =>
  sendChatUnwatched(
    () => chatFetch(url, init),
    () => hasArrived(url, init.headers, turnId)
  );

type NativeChatTransportOptions = NonNullable<
  ConstructorParameters<typeof AssistantChatTransport<Seed[number]>>[0]
> & {
  /** A message was cut off, which its request learns only later. */
  onAbort?: () => void;
};

export class NativeChatTransport extends AssistantChatTransport<Seed[number]> {
  private readonly onAbort?: () => void;

  // The library copies a transport from this one argument alone.
  constructor(options: NativeChatTransportOptions) {
    super(options);
    this.onAbort = options.onAbort;
  }

  override sendMessages(
    options: Parameters<AssistantChatTransport<Seed[number]>['sendMessages']>[0]
  ) {
    if (this.onAbort)
      options.abortSignal?.addEventListener('abort', this.onAbort, {
        once: true,
      });
    return super.sendMessages(options);
  }

  protected override processResponseStream(
    body: ReadableStream<Uint8Array<ArrayBufferLike>>
  ) {
    const reader = body.getReader();
    const decoded = super.processResponseStream(
      new ReadableStream({
        async pull(controller) {
          try {
            const chunk = await reader.read();
            if (chunk.done) controller.close();
            else controller.enqueue(chunk.value);
          } catch (error) {
            controller.error(connectionError(error));
          }
        },
        cancel: (reason) => reader.cancel(reason),
      })
    );
    let terminal = false;
    const checked: typeof decoded = decoded.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          if (
            chunk.type === 'finish' ||
            chunk.type === 'error' ||
            chunk.type === 'abort'
          )
            terminal = true;
          controller.enqueue(chunk);
        },
        flush() {
          if (!terminal) throw new PrematureChatClose();
        },
      })
    );
    return checked;
  }
}
