import { Button } from '@/components/ui/button';
import {
  askedInConversation,
  chatApprovalResponsesReady,
  savedChatMessageMetadata,
} from '@workspace/shared';
import { formatDateToYYYYMMDD } from '@/lib/utils';
import { forProfile } from '@/utils/forProfile';
import { useActiveAIService } from '@/hooks/AI/useAIServiceSettings';
import { useAuth } from '@/hooks/useAuth';
import {
  useChatPreferencesQuery,
  useChatHistoryQuery,
  useEndChatTurn,
} from '@/hooks/AI/useSparkyChat';
import { useChatRuntime } from '@assistant-ui/react-ai-sdk';
import { createChatAttachmentAdapter } from '@/utils/chatAttachments';
import { ThreadTransport } from '@/utils/threadTransport';
import type { AssistantRuntime } from '@assistant-ui/react';
import { Thread } from '@/components/thread';
import { useToast } from '@/hooks/use-toast';
import { useChatToolCategories } from '@/contexts/ChatToolCategoriesContext';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useChatbotVisibility } from '@/contexts/ChatbotVisibilityContext';
import {
  useCoachesAvailable,
  useMarkCoachThreadRead,
} from '@/hooks/Coaches/useCoaches';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { FoodAssistantState } from '@/components/ai/FoodAssistantState';

import { MessagePart, ImagePart } from '@/types/Chatbot_types';
import { type UIMessage } from 'ai';
import { resizeImageBase64 } from '@/utils/imageResize';
import {
  chatConversationKey,
  getChatConversationId,
} from '@/utils/chatConversationId';

import { generateClientId } from '@/utils/generateClientId';
import {
  createTurnFetch,
  createTurnStorage,
  isApprovalBeingSaved,
  pause,
  hasAnswerTo,
  pendingTurnId,
  turnStreamUrl,
} from '@/utils/chatTurn';

import { useTranslation } from 'react-i18next';

/** What was typed or attached but not sent. */
export type ChatDraft = ReturnType<
  AssistantRuntime['thread']['composer']['getState']
>;

// Answers found finished when they were joined. Their messages are loaded
// again, and never joined a second time.
const settledTurns = new Set<string>();

interface SparkyChatInnerProps {
  activeAIServiceSetting: {
    id: string;
    chat_tool_profile?: 'full' | 'core' | null;
  } | null;
  onClearChat?: () => void;
  /** The coach whose thread this is; null is the main Sparky chat. */
  coachId: string | null;
  /** The open Sparky chat: null is the original, undefined one not saved yet. */
  chatId: string | null | undefined;
  /** Saves a new chat for its first message and gives its ID. */
  onStartChat: () => Promise<string>;
  /** Loads the thread's saved messages again. */
  onReload: () => void;
  /** Whether the server has saved that turn's answer by now. */
  isAnswerSaved: (turnId: string | null) => Promise<boolean>;
  /** Gives, once, what was not sent when this thread was last closed. */
  takeDraft: () => ChatDraft | undefined;
  /** Runs as the thread closes. False when its chat was deleted. */
  keepDraft: (draft: ChatDraft) => boolean;
  /** No AI provider: coach messages can be read but not answered. */
  readOnly: boolean;
  history: Array<{
    id: string;
    content: string;
    isUser: boolean;
    timestamp?: Date | string | null;
    parts?: MessagePart[];
    metadata?: unknown;
  }>;
}

const SparkyChatInner = ({
  activeAIServiceSetting,
  history,
  onClearChat,
  coachId,
  chatId,
  onStartChat,
  onReload,
  isAnswerSaved,
  takeDraft,
  keepDraft,
  readOnly,
}: SparkyChatInnerProps) => {
  const { t } = useTranslation();
  const userDate = formatDateToYYYYMMDD(new Date());
  const { toast } = useToast();
  const { activeUserId } = useActiveUser();
  const profileId = activeUserId ?? '';
  const endTurn = useEndChatTurn(profileId);

  // A new chat is saved with its first message, so opening one and leaving it
  // empty leaves nothing behind.
  const [getChatId] = useState(() => {
    let id = chatId === undefined ? undefined : Promise.resolve(chatId);
    return () =>
      (id ??= onStartChat().catch((error) => {
        id = undefined;
        throw error;
      }));
  });

  const showError = (error: unknown) =>
    toast({
      title: t('chat.sparkyChatInterface.chatError', 'Chat Error'),
      description:
        (error instanceof Error && error.message) ||
        t(
          'chat.sparkyChatInterface.failedToProcessMessagePlease',
          'Failed to process message. Please check your AI service settings.'
        ),
      variant: 'destructive',
    });

  const messageLost = t(
    'chat.sparkyChatInterface.messageLost',
    'Sparky did not get your last message. Please send it again.'
  );

  const [isWaiting, setIsWaiting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  // The server finishes an answer whether or not it is watched. One still being
  // written when the thread opens is joined where it is.
  const [turn] = useState(() => {
    const pending = pendingTurnId(history);
    const joinable =
      pending && !settledTurns.has(pending) && !isApprovalBeingSaved(history)
        ? pending
        : null;
    const storage = createTurnStorage(joinable);
    let isJoinWanted = true;
    let isLeft = false;
    let hasLeft = false;
    return {
      joinable,
      onSend: () => {
        isJoinWanted = false;
        setIsWaiting(false);
      },
      onStop: () => {
        isJoinWanted = false;
      },
      setLeft: (left: boolean) => {
        isLeft = left;
      },
      // Stop cuts a message off too, also when the thread is left after it.
      onAbort: () => {
        hasLeft = isLeft;
      },
      storage,
      options: {
        // After an approval only the rest of the answer is sent again.
        resumeStreamIsReplay: !!history.at(-1)?.isUser,
        resumable: { storage, resumeApi: turnStreamUrl },
        fetch: createTurnFetch({
          getTurnId: storage.getStreamId,
          hasLeft: () => hasLeft,
          onUnsent: ({ isLost, reason }) =>
            showError(
              new Error(
                isLost
                  ? (reason ?? messageLost)
                  : t(
                      'chat.sparkyChatInterface.messageUnsure',
                      'Could not check whether Sparky got your last message. Look in its chat before you send it again.'
                    )
              )
            ),
          isJoinWanted: () => isJoinWanted,
          onCheck: setIsChecking,
          onWait: setIsWaiting,
          reload: (isSettled) => {
            if (isSettled && joinable) settledTurns.add(joinable);
            onReload();
          },
        }),
      },
    };
  });
  // A layout effect: the runtime aborts before other effects are cleaned up,
  // and leaving would be taken for Stop.
  const isLeaving = useRef(false);
  useLayoutEffect(() => {
    isLeaving.current = false;
    turn.setLeft(false);
    return () => {
      isLeaving.current = true;
      turn.setLeft(true);
    };
  }, [turn]);

  // Runtime tool-category selection, scoped to the active service and prefilled
  // from its full/core profile. getSelected() is stable and reads the latest
  // value, so the runtime's prepareSendMessagesRequest closure (created once)
  // always sends the current selection without being recreated.
  const { getSelected, setActiveService, hasCustomSelection } =
    useChatToolCategories();

  // A coach's thread is read up to the newest message it mounted with. One
  // that arrives later is not on screen and stays unread.
  const { mutate: markThreadRead } = useMarkCoachThreadRead();
  const [newestShownId] = useState(() => history.at(-1)?.id);
  useEffect(() => {
    if (coachId && newestShownId) {
      markThreadRead({ coachId, upToMessageId: newestShownId });
    }
  }, [coachId, newestShownId, markThreadRead]);

  useEffect(() => {
    setActiveService(
      activeAIServiceSetting?.id,
      activeAIServiceSetting?.chat_tool_profile
    );
  }, [
    activeAIServiceSetting?.id,
    activeAIServiceSetting?.chat_tool_profile,
    setActiveService,
  ]);

  // Map database message history to ai@6.x UIMessage format (requires `parts` + `attachments`)
  const initialMessages = history.map((msg, i) => {
    // Prioritize structured 'parts' from database if available
    const parts: MessagePart[] =
      msg.parts && Array.isArray(msg.parts)
        ? msg.parts
        : [{ type: 'text' as const, text: msg.content }];

    // Reconstruct attachments for messages that have image parts so that assistant-ui can render them
    const attachments = msg.isUser
      ? parts
          .filter((part): part is ImagePart => part.type === 'image')
          .map((part, partIdx: number) => ({
            id: `${msg.id || `history-${i}`}-attachment-${partIdx}`,
            name: `attachment-${partIdx}.png`,
            type: 'image' as const,
            contentType: 'image/png',
            content: [part],
          }))
      : undefined;

    return {
      id: msg.id || `history-${i}`,
      role: msg.isUser ? ('user' as const) : ('assistant' as const),
      content: msg.content,
      parts,
      metadata: savedChatMessageMetadata(
        msg.metadata,
        msg.id,
        msg.timestamp ?? null
      ),
      attachments,
    };
  }) as unknown as NonNullable<
    Parameters<typeof useChatRuntime>[0]
  >['messages'];

  const runtime = useChatRuntime({
    joinStrategy: 'none',
    adapters: {
      attachments: createChatAttachmentAdapter(() =>
        showError(
          new Error(
            t(
              'chat.sparkyChatInterface.attachmentUnreadable',
              'Could not read an attached file. Remove it, or attach it again.'
            )
          )
        )
      ),
    },
    sendAutomaticallyWhen: chatApprovalResponsesReady,
    transport: new ThreadTransport({
      api: '/api/chat/stream',
      ...turn.options,
      onAbort: turn.onAbort,
      headers: forProfile(profileId),
      body: {
        approvals: true,
        service_config_id: activeAIServiceSetting?.id,
        user_date: userDate,
        // A coach's thread talks to that coach; the server limits its tools.
        coachId: coachId ?? undefined,
      },
      prepareSendMessagesRequest: async (options: {
        id: string;
        messages: UIMessage[];
        requestMetadata: unknown;
        body: Record<string, unknown> | undefined;
        credentials: RequestCredentials | undefined;
        headers: HeadersInit | undefined;
        api: string;
      }) => {
        turn.onSend();
        // Deep copy/map messages to avoid in-place mutation and process in parallel
        const processedMessages = await Promise.all(
          options.messages.map(async (message) => {
            if (message.role === 'user' && message.parts) {
              const processedParts = await Promise.all(
                message.parts.map(async (part) => {
                  if (
                    part.type === 'file' &&
                    part.mediaType?.startsWith('image/') &&
                    part.url?.startsWith('data:image/')
                  ) {
                    const resizedUrl = await resizeImageBase64(part.url);
                    return { ...part, url: resizedUrl };
                  }
                  return part;
                })
              );
              return { ...message, parts: processedParts };
            }
            return message;
          })
        );

        const sparkyChatId = coachId ? null : await getChatId();
        const turnId = generateClientId();
        turn.storage.setStreamId(turnId);

        return {
          body: {
            ...options.body,
            // A coach's thread is not a chat; the server refuses both together.
            chatId: sparkyChatId ?? undefined,
            // Latest runtime tool-category selection (stable getter so the
            // closure never sends a stale set). Empty => server falls back to
            // the service's profile default.
            toolCategories:
              hasCustomSelection && !coachId ? getSelected() : undefined,
            // Stable per-conversation ID. The server pins providers that need
            // session affinity (OpenCode Go) to it, and a message ends the
            // approvals waiting under it, so each chat has its own.
            conversationId:
              askedInConversation(options.messages) ??
              (await getChatConversationId(
                chatConversationKey(profileId, coachId ?? sparkyChatId)
              )),
            messages: processedMessages,
            turnId,
          },
        };
      },
    }),
    messages: initialMessages,
    onFinish: ({ isAbort }) => {
      const { storage } = turn;
      const turnId = storage.getStreamId();
      storage.clear();
      // Closing or switching the chat aborts too, but only Stop ends the answer.
      void endTurn(turnId, isAbort, isLeaving.current);
    },
    onError: showError,
  });

  // The latest, as the thread may have become a saved chat since it was opened.
  const onClose = useRef(() => {});
  useLayoutEffect(() => {
    onClose.current = () => {
      const draft = runtime.thread.composer.getState();
      const { submission } = draft;
      if (!submission) {
        keepDraft(draft);
        return;
      }
      // Sent while an attachment was still being read, so it never went out.
      const isKept = keepDraft({
        ...draft,
        submission: undefined,
        text: [submission.text, draft.text].filter(Boolean).join('\n'),
        attachments: [...submission.attachments, ...draft.attachments],
      });
      if (isKept) showError(new Error(messageLost));
    };
  });
  useLayoutEffect(() => () => onClose.current(), []);
  useEffect(() => {
    const draft = takeDraft();
    if (!draft) return;
    const { composer } = runtime.thread;
    if (draft.text) composer.setText(draft.text);
    for (const { file } of draft.attachments) {
      if (file) void composer.addAttachment(file);
    }
    // Only when the thread opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopWaiting = async () => {
    setIsStopping(true);
    turn.onStop();
    await endTurn(turn.joinable, true, false);
    // Another server process notices the Stop, and saves what it has, a little
    // later. Not every Stop leaves an answer of its own, so this gives up.
    for (let tries = 0; tries < 3; tries++) {
      await pause(undefined);
      if (isLeaving.current || (await isAnswerSaved(turn.joinable))) break;
    }
    if (isLeaving.current) return;
    onReload();
  };

  return (
    <div className="flex flex-col h-full bg-background">
      <FoodAssistantState
        onResume={(taskId) =>
          runtime.thread.append({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Continue my saved food task ${taskId}. Read its latest checkpoint before proceeding.`,
              },
            ],
          })
        }
      />
      <div className="flex-1 overflow-hidden py-4">
        <Thread
          runtime={runtime}
          onClearChat={onClearChat}
          readOnly={readOnly}
        />
      </div>
      {isChecking && (
        <p
          role="status"
          className="px-4 pb-3 text-center text-sm text-muted-foreground"
        >
          {t(
            'chat.sparkyChatInterface.checkingArrival',
            'Something went wrong. Checking whether Sparky got your message…'
          )}
        </p>
      )}
      {isWaiting && (
        <div className="flex items-center justify-center gap-3 px-4 pb-3 text-sm text-muted-foreground">
          <p role="status">
            {t(
              'chat.sparkyChatInterface.stillAnswering',
              'Sparky is still working on this answer…'
            )}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={isStopping}
            onClick={() => void stopWaiting()}
          >
            {t('chat.sparkyChatInterface.stopAnswer', 'Stop')}
          </Button>
        </div>
      )}
    </div>
  );
};

/**
 * One thread: mount it again (with a new key) to open another one or to load
 * this one afresh.
 */
const SparkyChatInterface = ({
  onClearChat,
  chatId,
  onStartChat,
  onReload,
  takeDraft,
  keepDraft,
}: Pick<
  SparkyChatInnerProps,
  | 'onClearChat'
  | 'chatId'
  | 'onStartChat'
  | 'onReload'
  | 'takeDraft'
  | 'keepDraft'
>) => {
  const { user } = useAuth();
  const { activeUserId } = useActiveUser();
  const { activeCoachId } = useChatbotVisibility();
  const coachesAvailable = useCoachesAvailable();
  const coachId = coachesAvailable ? activeCoachId : null;
  // A chat that started empty here has nothing to load, also once it is saved:
  // loading it then would take its first answer off the screen.
  const [startedEmpty] = useState(!coachId && chatId === undefined);
  const { data: activeAIServiceSetting, isLoading: isActiveServiceLoading } =
    useActiveAIService(!!user);
  const { data: preferences, isLoading: isPrefsLoading } =
    useChatPreferencesQuery();
  const { t } = useTranslation();
  const loadsHistory = !!user && !startedEmpty;
  const {
    data: history,
    dataUpdatedAt,
    isError,
    isFetching,
    refetch,
  } = useChatHistoryQuery(
    activeUserId ?? '',
    preferences?.auto_clear_history || 'never',
    loadsHistory,
    coachId,
    coachId ? null : chatId
  );
  // Opened again right after a change, the thread still has its old messages.
  const [openedAt] = useState(() => Date.now());
  const isHistoryMissing = loadsHistory && dataUpdatedAt < openedAt;

  // An empty thread would look as if its messages were gone.
  if (isHistoryMissing && isError && !isFetching) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-sm">
        <p role="alert">
          {t('chat.errorLoadingHistory', 'Failed to load chat history.')}
        </p>
        <Button variant="outline" size="sm" onClick={() => void refetch()}>
          {t('common.retry', 'Retry')}
        </Button>
      </div>
    );
  }

  if (isActiveServiceLoading || isPrefsLoading || isHistoryMissing) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <SparkyChatInner
      key={`${activeUserId ?? ''}:${coachId ?? ''}`}
      coachId={coachId}
      chatId={chatId}
      onStartChat={onStartChat}
      onReload={onReload}
      isAnswerSaved={async (turnId) =>
        hasAnswerTo(turnId, (await refetch()).data ?? [])
      }
      takeDraft={takeDraft}
      keepDraft={keepDraft}
      readOnly={!activeAIServiceSetting}
      activeAIServiceSetting={activeAIServiceSetting || null}
      // A chat not saved yet shares the original's cache entry.
      history={(loadsHistory && history) || []}
      onClearChat={onClearChat}
    />
  );
};

export default SparkyChatInterface;
