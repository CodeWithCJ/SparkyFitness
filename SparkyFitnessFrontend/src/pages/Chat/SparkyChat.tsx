import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useRef, useState } from 'react';
import { createChatDrafts } from '@workspace/shared';
import { generateClientId } from '@/utils/generateClientId';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MessageCircle, Trash2, Minus, ChevronUp, X } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import SparkyChatInterface, { type ChatDraft } from './SparkyChatInterface';
import { useChatbotVisibility } from '@/contexts/ChatbotVisibilityContext';
import {
  useAIServices,
  useActiveAIService,
  useUserAIPreferences,
  useUpdateUserAIPreferences,
} from '@/hooks/AI/useAIServiceSettings';
import {
  useCreateSparkyChat,
  useDeleteSparkyChat,
  useRenameSparkyChat,
  useSparkyChatsQuery,
} from '@/hooks/AI/useSparkyChats';
import {
  chatConversationKey,
  rotateChatConversationId,
} from '@/utils/chatConversationId';
import { coachName } from '@/utils/coachLabels';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useAuth } from '@/hooks/useAuth';
import {
  useClearCoachThread,
  useCoachesAvailable,
  useCoachSettings,
} from '@/hooks/Coaches/useCoaches';
import { ChatList } from '@/components/ai/ChatList';
import { CoachThreadPicker } from '@/components/ai/CoachThreadPicker';

import { useTranslation } from 'react-i18next';

/** null is the original chat, undefined a new one without messages. */
type ChatId = string | null | undefined;

const SparkyChat = () => {
  const { t } = useTranslation();
  const { isChatOpen, closeChat, activeCoachId } = useChatbotVisibility();
  const { user } = useAuth();
  const { activeUserId, isActingOnBehalf } = useActiveUser();
  const coachesAvailable = useCoachesAvailable();
  const { data: services } = useAIServices();
  const { data: activeService } = useActiveAIService(!!user);
  const { data: preferences } = useUserAIPreferences();
  const { mutate: updatePreferences } = useUpdateUserAIPreferences();
  const [resetKey, setResetKey] = useState(0);
  const [isMinimized, setIsMinimized] = useState(false);

  const profileId = activeUserId ?? '';
  const coachId = coachesAvailable ? activeCoachId : null;
  const { data: coachSettings } = useCoachSettings();
  const coach = coachSettings?.coaches.find((c) => c.id === coachId);
  const {
    data: chats = [],
    isFetching: areChatsLoading,
    isFetched: areChatsLoaded,
  } = useSparkyChatsQuery(profileId, isChatOpen && !!profileId);

  // The chat on screen. When the panel opens, and after a profile switch, it is
  // the one used last; the original when there is none, or the list did not
  // load. `visit` tells two new chats in a row apart.
  const [opened, setOpened] = useState<{
    profileId: string;
    chatId: ChatId;
    visit: number;
  } | null>(null);
  // Chosen again on opening: by then another device may have used another chat.
  const [wasOpen, setWasOpen] = useState(isChatOpen);
  if (wasOpen !== isChatOpen) {
    setWasOpen(isChatOpen);
    if (isChatOpen) setOpened(null);
  }
  const current = opened?.profileId === profileId ? opened : null;
  if (!current && areChatsLoaded && !areChatsLoading) {
    setOpened({ profileId, chatId: chats[0]?.id ?? null, visit: 0 });
  }
  // Starts the chat on screen afresh: one being saved for its first message is
  // then no longer the one on screen.
  const startAfresh = () =>
    setOpened((prev) => prev && { ...prev, visit: prev.visit + 1 });
  // As a coach's thread in between does.
  const [shownCoachId, setShownCoachId] = useState(coachId);
  if (shownCoachId !== coachId) {
    setShownCoachId(coachId);
    startAfresh();
  }
  const visit = current?.visit ?? 0;
  const open = (chatId: ChatId) =>
    setOpened({ profileId, chatId, visit: visit + 1 });
  // How often each coach's thread was cleared: one on screen starts afresh.
  const [clearings, setClearings] = useState<Record<string, number>>({});
  const threadKey = [
    visit,
    profileId,
    coachId,
    coachId && clearings[coachId],
  ].join(':');
  const reload = () => setResetKey((prev) => prev + 1);
  // What was typed but not sent stays with its thread until the page closes.
  const [drafts] = useState(() => createChatDrafts<ChatDraft>());
  const draftKey = (thread: { coachId: string } | { chatId: ChatId }) =>
    JSON.stringify([profileId, thread]);
  const shownDraftKey = draftKey(
    coachId ? { coachId } : { chatId: current?.chatId }
  );
  const isNewChat = !coachId && current?.chatId === undefined;
  const { mutateAsync: createChat } = useCreateSparkyChat(profileId);
  // What is typed after a new chat's first message belongs to that chat, also
  // when it is left before it has an ID.
  const saving = useRef<{ chat: typeof current; draftKey: string }>(null);
  const openDraftKey = () =>
    isNewChat && current && saving.current?.chat === current
      ? saving.current.draftKey
      : shownDraftKey;
  const startChat = async () => {
    const save = { chat: current, draftKey: generateClientId() };
    saving.current = save;
    const settle = (chatId?: string) => {
      if (saving.current === save) saving.current = null;
      drafts.move(save.draftKey, draftKey({ chatId }));
    };
    let id: string;
    try {
      ({ id } = await createChat());
    } catch (error) {
      settle();
      throw error;
    }
    settle(id);
    // Unless another chat was opened meanwhile.
    setOpened((prev) =>
      prev === current ? { profileId, chatId: id, visit } : prev
    );
    return id;
  };

  const { mutate: renameChat } = useRenameSparkyChat(profileId);
  const { mutate: deleteChat, isPending: isDeleting } =
    useDeleteSparkyChat(profileId);
  const { mutate: clearCoach, isPending: isClearing } =
    useClearCoachThread(profileId);

  // What the confirmation is about. It keeps its words while it fades out.
  const [target, setTarget] = useState<
    { coachId: string; name: string } | { chatId: string | null; name: string }
  >();
  const [isConfirming, setIsConfirming] = useState(false);
  // The chat it names is not in the profile that was switched to.
  const [confirmingFor, setConfirmingFor] = useState(profileId);
  if (confirmingFor !== profileId) {
    setConfirmingFor(profileId);
    setIsConfirming(false);
  }
  const askToDelete = (chat: { id: string | null; title: string | null }) => {
    setTarget({
      chatId: chat.id,
      name: chat.title ?? t('chat.list.untitled'),
    });
    setIsConfirming(true);
  };
  const handleClearChat = () => {
    if (coachId) {
      setTarget({
        coachId,
        name: coach ? coachName(t, coach.builtin_key, coach.name) : '',
      });
      setIsConfirming(true);
    } else if (current?.chatId !== undefined) {
      const id = current.chatId;
      askToDelete(chats.find((chat) => chat.id === id) ?? { id, title: null });
    }
  };
  const handleConfirmed = () => {
    // The button can still be pressed while the question fades out.
    if (!target || !isConfirming) return;
    if ('coachId' in target) {
      clearCoach(target.coachId, {
        onSuccess: async () => {
          await rotateChatConversationId(
            chatConversationKey(profileId, target.coachId)
          );
          setClearings((prev) => ({
            ...prev,
            [target.coachId]: (prev[target.coachId] ?? 0) + 1,
          }));
        },
      });
      return;
    }
    const { chatId } = target;
    deleteChat(chatId, {
      onSuccess: async () => {
        drafts.drop(draftKey({ chatId }));
        await rotateChatConversationId(chatConversationKey(profileId, chatId));
        // Unless another chat was opened meanwhile.
        setOpened((prev) =>
          prev?.profileId === profileId && prev.chatId === chatId
            ? { profileId, chatId: undefined, visit: prev.visit + 1 }
            : prev
        );
      },
    });
  };

  // Chatbot is available if the user has any service they can actually use:
  // - their own active service
  // - an admin global (is_public) service
  const usableServices = services?.filter((service) => service.is_active) ?? [];

  const hasEnabledServices = usableServices.length > 0;

  // Without an AI provider the chat has nothing to answer with, but coaches
  // can still leave messages to read, so the panel stays while they are on.
  if (!hasEnabledServices && !coachesAvailable) {
    return null;
  }

  const handleServiceSwitch = (serviceId: string) => {
    updatePreferences({
      active_ai_service_id: serviceId,
      auto_clear_history: preferences?.auto_clear_history || 'never',
    });
    // Reset chat since we're switching providers
    reload();
    startAfresh();
  };

  const currentServiceId =
    preferences?.active_ai_service_id || activeService?.id || '';
  // Chat uses the signed-in person's own AI service, but the picker saves to the
  // account's preferences, which after a switch are the family member's.
  const showServicePicker = !isActingOnBehalf && usableServices.length > 1;

  const isCoachTarget = !!target && 'coachId' in target;

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      closeChat();
    }
  };

  return (
    <>
      <AlertDialog open={isConfirming} onOpenChange={setIsConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {isCoachTarget
                ? t('chat.clearCoach.title')
                : t('chat.deleteChat.title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {isCoachTarget
                ? t('chat.clearCoach.body', { name: target.name })
                : t('chat.deleteChat.body', { name: target?.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {isCoachTarget
                ? t('chat.clearCoach.cancel')
                : t('chat.deleteChat.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground"
              disabled={isClearing || isDeleting}
              onClick={handleConfirmed}
            >
              {isCoachTarget
                ? t('chat.clearCoach.clear')
                : t('chat.deleteChat.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* The chat stays open while the person uses the diary behind it. */}
      <DialogPrimitive.Root
        open={isChatOpen}
        onOpenChange={handleOpenChange}
        modal={false}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Content
            // Clicking or focusing the main app must NOT close the panel.
            onInteractOutside={(e) => e.preventDefault()}
            onPointerDownOutside={(e) => e.preventDefault()}
            className={cn(
              'fixed z-50 flex flex-col bg-background shadow-2xl border transition-all duration-300 ease-in-out',
              'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
              isMinimized
                ? 'bottom-4 right-4 h-14 w-[calc(100%-2rem)] sm:w-80 rounded-lg overflow-hidden'
                : 'inset-y-0 right-0 w-full sm:w-[500px] sm:max-w-[500px] border-l p-0'
            )}
          >
            <div className="flex flex-col h-full">
              <div className="p-4 border-b flex flex-col space-y-2 text-left">
                <div className="flex items-center justify-between gap-2">
                  <DialogPrimitive.Title
                    className="flex items-center gap-2 shrink-0 text-lg font-semibold text-foreground cursor-pointer"
                    onClick={() => isMinimized && setIsMinimized(false)}
                  >
                    <MessageCircle className="h-5 w-5" />
                    {t('chat.sparkyChat.sparkyAICoach', 'Sparky AI Coach')}
                  </DialogPrimitive.Title>
                  <DialogPrimitive.Description className="sr-only">
                    {t(
                      'chat.sparkyChat.yourPersonalAINutritionAnd',
                      'Your personal AI nutrition and fitness coach.'
                    )}
                  </DialogPrimitive.Description>

                  <div className="flex items-center gap-1 shrink-0">
                    {/* Provider switcher + clear history are hidden when minimized
                      to keep the collapsed bar compact. */}
                    {!isMinimized && showServicePicker && (
                      <Select
                        value={currentServiceId}
                        onValueChange={handleServiceSwitch}
                      >
                        <SelectTrigger
                          id="ai-provider-select"
                          className="h-8 text-xs max-w-[160px]"
                        >
                          <SelectValue
                            placeholder={t(
                              'chat.sparkyChat.selectProvider',
                              'Select provider'
                            )}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {usableServices.map((service) => (
                            <SelectItem key={service.id} value={service.id}>
                              {service.service_name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}

                    {!isMinimized && (
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={handleClearChat}
                        disabled={isNewChat || isClearing || isDeleting}
                        aria-label={
                          coachId
                            ? t('chat.sparkyChat.clearCoachChat')
                            : t('chat.sparkyChat.deleteChat')
                        }
                        className="shrink-0"
                      >
                        <Trash2 className="h-5 w-5" />
                      </Button>
                    )}

                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setIsMinimized((prev) => !prev)}
                      aria-label={
                        isMinimized
                          ? t('chat.sparkyChat.expandChat', 'Expand chat')
                          : t('chat.sparkyChat.minimizeChat', 'Minimize chat')
                      }
                      className="shrink-0"
                    >
                      {isMinimized ? (
                        <ChevronUp className="h-5 w-5" />
                      ) : (
                        <Minus className="h-5 w-5" />
                      )}
                    </Button>

                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={closeChat}
                      aria-label={t('chat.sparkyChat.closeChat', 'Close chat')}
                      className="shrink-0"
                    >
                      <X className="h-5 w-5" />
                    </Button>
                  </div>
                </div>
                {!isMinimized && coachesAvailable && <CoachThreadPicker />}
                {!isMinimized && !coachId && current && (
                  <ChatList
                    chats={chats}
                    openChat={
                      isNewChat
                        ? undefined
                        : chats.find((chat) => chat.id === current.chatId)
                    }
                    onOpen={({ id }) => id !== current.chatId && open(id)}
                    onNew={() => !isNewChat && open(undefined)}
                    onRename={({ id }, title) => renameChat({ id, title })}
                    onDelete={askToDelete}
                  />
                )}
              </div>

              {/* Keep the interface mounted when minimized so the conversation
                (and any in-flight streaming) is preserved on restore. */}
              <div
                className={cn(
                  'flex-1 overflow-hidden',
                  isMinimized && 'hidden'
                )}
              >
                {coachId || current ? (
                  <SparkyChatInterface
                    key={`${resetKey}:${threadKey}`}
                    chatId={current?.chatId}
                    onStartChat={startChat}
                    onReload={reload}
                    takeDraft={() => drafts.take(openDraftKey())}
                    keepDraft={(draft) => drafts.keep(openDraftKey(), draft)}
                    onClearChat={handleClearChat}
                  />
                ) : (
                  <p
                    role="status"
                    className="p-8 text-center text-sm text-muted-foreground"
                  >
                    {t('common.loading', 'Loading...')}
                  </p>
                )}
              </div>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
};

export default SparkyChat;
