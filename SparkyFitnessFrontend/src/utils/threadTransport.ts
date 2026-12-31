import { AssistantChatTransport } from '@assistant-ui/react-ai-sdk';
import type { UIMessage } from 'ai';

type Transport = AssistantChatTransport<UIMessage>;

type Options = NonNullable<
  ConstructorParameters<typeof AssistantChatTransport<UIMessage>>[0]
> & {
  /** A message was cut off, which its request learns only later. */
  onAbort: () => void;
};

export class ThreadTransport extends AssistantChatTransport<UIMessage> {
  private readonly onAbort: () => void;

  // The library copies a transport from this one argument alone.
  constructor(options: Options) {
    super(options);
    this.onAbort = options.onAbort;
  }

  override sendMessages(options: Parameters<Transport['sendMessages']>[0]) {
    options.abortSignal?.addEventListener('abort', this.onAbort, {
      once: true,
    });
    return super.sendMessages(options);
  }
}
