import { useCallback, useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { BottomSheetModal, BottomSheetTextInput } from '@gorhom/bottom-sheet';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  SPARKY_CHAT_TITLE_MAX_LENGTH,
  type SparkyChatSummary,
} from '@workspace/shared';
import { useAppLocale } from '../../localization/i18n';
import { formatCompactRelativeTime } from '../../utils/dateUtils';
import Icon from '../Icon';
import Button from '../ui/Button';
import {
  SheetScrollBody,
  useSheetBackdrop,
  useSheetEdgeInsets,
  useSheetHardwareBack,
} from '../ui/sheetChrome';

type Stage =
  { kind: 'list' } | { kind: 'options' | 'rename'; chat: SparkyChatSummary };

/** The open chat's name, which opens the list of chats, and a New button. */
export default function ChatList({
  chats,
  openChatId,
  onShow,
  onOpen,
  onNew,
  onRename,
  onDelete,
}: {
  /** Last used first; undefined when they did not load. */
  chats: SparkyChatSummary[] | undefined;
  /** null is the original chat, undefined a new one without messages. */
  openChatId: string | null | undefined;
  /** The list is about to show: the time to load it again. */
  onShow: () => void;
  onOpen: (chat: SparkyChatSummary) => void;
  onNew: () => void;
  onRename: (chat: SparkyChatSummary, title: string) => void;
  onDelete: (chat: SparkyChatSummary) => void;
}) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const sheetRef = useRef<BottomSheetModal>(null);
  const { sheetStyle } = useSheetEdgeInsets();
  const renderBackdrop = useSheetBackdrop();
  const [surface, muted, primary, danger] = useCSSVariable([
    '--color-surface',
    '--color-text-muted',
    '--color-text-primary',
    '--color-icon-danger',
  ]) as [string, string, string, string];
  const [stage, setStage] = useState<Stage>({ kind: 'list' });
  const [draft, setDraft] = useState('');
  const [isShown, setIsShown] = useState(false);

  const nameOf = (chat: SparkyChatSummary) =>
    chat.title ?? t('chat.list.untitled', { defaultValue: 'Untitled chat' });
  const openChat = chats?.find((chat) => chat.id === openChatId);
  const newChat = t('chat.list.newChat', { defaultValue: 'New chat' });
  // The original chat is there even before the list says what it is called.
  const openName = openChat
    ? nameOf(openChat)
    : openChatId === null
      ? t('chat.list.label', { defaultValue: 'Your chats' })
      : newChat;
  const title = draft.trim();

  const dismiss = useCallback(() => sheetRef.current?.dismiss(), []);
  // Back leaves the options or the name first, then the list.
  useSheetHardwareBack(isShown, () =>
    stage.kind === 'list' ? dismiss() : setStage({ kind: 'list' })
  );
  const save = () => {
    if (stage.kind !== 'rename' || !title) return;
    onRename(stage.chat, title);
    dismiss();
  };

  const heading =
    stage.kind === 'list'
      ? t('chat.list.label', { defaultValue: 'Your chats' })
      : stage.kind === 'rename'
        ? t('chat.list.renameTitle', { defaultValue: 'Rename chat' })
        : nameOf(stage.chat);

  return (
    <View className="flex-row items-center gap-2 px-3 py-2">
      <Pressable
        testID="chat-list-open"
        accessibilityRole="button"
        accessibilityLabel={t('chat.list.open', {
          defaultValue: '{{name}}. Show your chats',
          name: openName,
        })}
        onPress={() => {
          setStage({ kind: 'list' });
          onShow();
          // The composer's keyboard would cover the list.
          Keyboard.dismiss();
          sheetRef.current?.present();
        }}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 rounded-lg border border-border-subtle bg-surface px-3 active:opacity-70"
      >
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 text-base text-text-primary"
        >
          {openName}
        </Text>
        <Icon name="chevron-down" size={16} color={muted} />
      </Pressable>
      <Pressable
        testID="chat-list-new"
        accessibilityRole="button"
        accessibilityLabel={newChat}
        onPress={onNew}
        className="min-h-11 flex-row items-center gap-1 rounded-lg border border-border-subtle bg-surface px-3 active:opacity-70"
      >
        <Icon name="add" size={16} color={primary} />
        <Text className="text-base text-text-primary">
          {t('chat.list.new', { defaultValue: 'New' })}
        </Text>
      </Pressable>

      <BottomSheetModal
        ref={sheetRef}
        // As one element, its rows could not be reached with VoiceOver.
        accessible={false}
        style={sheetStyle}
        enableDynamicSizing
        keyboardBehavior="interactive"
        keyboardBlurBehavior="restore"
        android_keyboardInputMode="adjustPan"
        backdropComponent={renderBackdrop}
        backgroundStyle={{ backgroundColor: surface }}
        handleIndicatorStyle={{ backgroundColor: muted }}
        onAnimate={(_from, to) => {
          if (to >= 0) setIsShown(true);
        }}
        onChange={(index) => {
          if (index >= 0) setIsShown(true);
        }}
        onDismiss={() => setIsShown(false)}
      >
        <SheetScrollBody className="px-4 pb-safe-or-8">
          <Text
            accessibilityRole="header"
            numberOfLines={2}
            className="mb-3 text-center text-lg font-semibold text-text-primary"
          >
            {heading}
          </Text>

          {stage.kind === 'list' && !chats && (
            <View className="items-center gap-3 py-4">
              <Text className="text-center text-base text-text-secondary">
                {t('chat.list.loadFailed', {
                  defaultValue: 'Could not load your chats.',
                })}
              </Text>
              <Button variant="secondary" onPress={onShow}>
                {t('chat.retry', { defaultValue: 'Retry' })}
              </Button>
            </View>
          )}
          {stage.kind === 'list' && chats?.length === 0 && (
            <Text className="py-4 text-center text-base text-text-secondary">
              {t('chat.list.empty', {
                defaultValue: 'No chats yet. Send a message to start one.',
              })}
            </Text>
          )}
          {stage.kind === 'list' &&
            chats?.map((chat) => {
              const isOpen = chat.id === openChatId;
              return (
                <View
                  key={chat.id ?? 'original'}
                  className={`flex-row items-center rounded-lg ${isOpen ? 'bg-raised' : ''}`}
                >
                  <Pressable
                    testID={`chat-row-${chat.id ?? 'original'}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isOpen }}
                    onPress={() => {
                      dismiss();
                      onOpen(chat);
                    }}
                    className="min-h-14 min-w-0 flex-1 justify-center px-3 py-2 active:opacity-70"
                  >
                    <Text
                      numberOfLines={1}
                      className={`text-base text-text-primary ${isOpen ? 'font-semibold' : ''}`}
                    >
                      {nameOf(chat)}
                    </Text>
                    <Text className="text-sm text-text-secondary">
                      {formatCompactRelativeTime(
                        new Date(chat.last_message_at),
                        t,
                        locale
                      )}
                    </Text>
                  </Pressable>
                  <Pressable
                    testID={`chat-options-${chat.id ?? 'original'}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('chat.list.options', {
                      defaultValue: 'Options for {{name}}',
                      name: nameOf(chat),
                    })}
                    onPress={() => setStage({ kind: 'options', chat })}
                    className="h-12 w-12 items-center justify-center active:opacity-70"
                  >
                    <Icon name="ellipsis-horizontal" size={20} color={muted} />
                  </Pressable>
                </View>
              );
            })}

          {stage.kind === 'options' && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('chat.list.rename', {
                  defaultValue: 'Rename',
                })}
                onPress={() => {
                  setDraft(stage.chat.title ?? '');
                  setStage({ kind: 'rename', chat: stage.chat });
                }}
                className="min-h-12 flex-row items-center gap-3 px-3 active:opacity-70"
              >
                <Icon name="pencil" size={20} color={primary} />
                <Text className="text-base text-text-primary">
                  {t('chat.list.rename', { defaultValue: 'Rename' })}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('chat.list.delete', {
                  defaultValue: 'Delete',
                })}
                onPress={() => {
                  dismiss();
                  onDelete(stage.chat);
                }}
                className="min-h-12 flex-row items-center gap-3 px-3 active:opacity-70"
              >
                <Icon name="trash" size={20} color={danger} />
                <Text className="text-base text-icon-danger">
                  {t('chat.list.delete', { defaultValue: 'Delete' })}
                </Text>
              </Pressable>
            </>
          )}

          {stage.kind === 'rename' && (
            <View className="gap-4">
              <BottomSheetTextInput
                autoFocus
                // Not `value`, which can lose letters typed quickly.
                defaultValue={stage.chat.title ?? ''}
                onChangeText={setDraft}
                onSubmitEditing={save}
                returnKeyType="done"
                maxLength={SPARKY_CHAT_TITLE_MAX_LENGTH}
                accessibilityLabel={t('chat.list.name', {
                  defaultValue: 'Chat name',
                })}
                className="rounded-lg bg-raised px-3 py-2.5 text-base text-text-primary"
                style={{ lineHeight: 20 }}
              />
              <Button variant="primary" disabled={!title} onPress={save}>
                {t('common.save', { defaultValue: 'Save' })}
              </Button>
            </View>
          )}
        </SheetScrollBody>
      </BottomSheetModal>
    </View>
  );
}
