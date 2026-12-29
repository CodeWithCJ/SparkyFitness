import {
  chatApprovalResponsesReady,
  savedChatMessageMetadata,
} from '@workspace/shared';
import { formatDateToYYYYMMDD } from '@/lib/utils';
import { useActiveAIService } from '@/hooks/AI/useAIServiceSettings';
import { useAuth } from '@/hooks/useAuth';
import {
  useChatInvalidation,
  useDiaryInvalidation,
} from '@/hooks/useInvalidateKeys';
import {
  useChatPreferencesQuery,
  useChatHistoryQuery,
} from '@/hooks/AI/useSparkyChat';
import {
  AssistantChatTransport,
  useChatRuntime,
} from '@assistant-ui/react-ai-sdk';
import { Thread } from '@/components/thread';
import { useToast } from '@/hooks/use-toast';
import { useChatToolCategories } from '@/contexts/ChatToolCategoriesContext';
import { useEffect, useState } from 'react';
import { useChatbotVisibility } from '@/contexts/ChatbotVisibilityContext';
import {
  useCoachesAvailable,
  useMarkCoachThreadRead,
} from '@/hooks/Coaches/useCoaches';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useQueryClient } from '@tanstack/react-query';
import { FoodAssistantState } from '@/components/ai/FoodAssistantState';

import { MessagePart, ImagePart } from '@/types/Chatbot_types';
import { type UIMessage } from 'ai';
import { resizeImageBase64 } from '@/utils/imageResize';
import { getChatConversationId } from '@/utils/chatConversationId';

import { useTranslation } from 'react-i18next';
interface SparkyChatInnerProps {
  activeAIServiceSetting: {
    id: string;
    chat_tool_profile?: 'full' | 'core' | null;
  } | null;
  onClearChat?: () => void;
  /** The coach whose thread this is; null is the main Sparky chat. */
  coachId: string | null;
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
  readOnly,
}: SparkyChatInnerProps) => {
  const { t } = useTranslation();
  const invalidateDiary = useDiaryInvalidation();
  const invalidateChat = useChatInvalidation();
  const queryClient = useQueryClient();
  const userDate = formatDateToYYYYMMDD(new Date());
  const { toast } = useToast();
  const { activeUserId } = useActiveUser();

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
    sendAutomaticallyWhen: chatApprovalResponsesReady,
    transport: new AssistantChatTransport({
      api: '/api/chat/stream',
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

        return {
          body: {
            ...options.body,
            // Latest runtime tool-category selection (stable getter so the
            // closure never sends a stale set). Empty => server falls back to
            // the service's profile default.
            toolCategories:
              hasCustomSelection && !coachId ? getSelected() : undefined,
            // Stable per-conversation ID. The server pins providers that need
            // session affinity (OpenCode Go) to it.
            conversationId: await getChatConversationId(
              coachId
                ? `${activeUserId ?? ''}:${coachId}`
                : (activeUserId ?? '')
            ),
            messages: processedMessages,
          },
        };
      },
    }),
    messages: initialMessages,
    onFinish: () => {
      // Invalidate queries to refresh diary nutrition and check-ins in real-time
      invalidateDiary();
      invalidateChat();
      void queryClient.invalidateQueries({ queryKey: ['foodAssistant'] });
    },
    onError: (error) => {
      toast({
        title: t('chat.sparkyChatInterface.chatError', 'Chat Error'),
        description:
          error.message ||
          t(
            'chat.sparkyChatInterface.failedToProcessMessagePlease',
            'Failed to process message. Please check your AI service settings.'
          ),
        variant: 'destructive',
      });
    },
  });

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
    </div>
  );
};

const SparkyChatInterface = ({ onClearChat }: { onClearChat?: () => void }) => {
  const { user } = useAuth();
  const { activeUserId } = useActiveUser();
  const { activeCoachId } = useChatbotVisibility();
  const coachesAvailable = useCoachesAvailable();
  const coachId = coachesAvailable ? activeCoachId : null;
  const { data: activeAIServiceSetting, isLoading: isActiveServiceLoading } =
    useActiveAIService(!!user);
  const { data: preferences, isLoading: isPrefsLoading } =
    useChatPreferencesQuery();
  const { data: history, isLoading: isHistoryLoading } = useChatHistoryQuery(
    preferences?.auto_clear_history || 'never',
    !!user,
    coachId
  );

  if (isActiveServiceLoading || isPrefsLoading || isHistoryLoading) {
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
      readOnly={!activeAIServiceSetting}
      activeAIServiceSetting={activeAIServiceSetting || null}
      history={history || []}
      onClearChat={onClearChat}
    />
  );
};

export default SparkyChatInterface;
