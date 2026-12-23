import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { CHAT_WRITE_MODES } from '@workspace/shared';
import BottomSheetPicker from './BottomSheetPicker';
import { useChatWriteMode } from '../hooks/useChatWriteMode';
import { chatWriteModeHint, chatWriteModeLabel } from '../utils/chatWriteMode';

const ChatWriteModeSettings: React.FC = () => {
  const { t } = useTranslation();
  const { mode, save } = useChatWriteMode();
  if (!mode) return null;
  const title = t('aiSettings.chatWrite.title', {
    defaultValue: 'When Sparky wants to change your data',
  });
  return (
    <View testID="chat-write-mode-section" className="mb-6">
      <Text className="text-text-primary text-base font-semibold mb-2">
        {title}
      </Text>
      <BottomSheetPicker
        value={mode}
        options={CHAT_WRITE_MODES.map((value) => ({
          value,
          label: chatWriteModeLabel(t, value),
        }))}
        title={title}
        onSelect={save}
      />
      <Text className="text-text-secondary text-sm mt-2">
        {chatWriteModeHint(t, mode)}
      </Text>
    </View>
  );
};

export default ChatWriteModeSettings;
