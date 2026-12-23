import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { CHAT_WRITE_MODES } from '@workspace/shared';
import { useChatWriteMode } from '../hooks/useChatWriteMode';
import {
  chatWriteModeHint,
  chatWriteModeLabel,
  chatWriteModeLimit,
} from '../utils/chatWriteMode';

const ChatWriteModeSettings: React.FC = () => {
  const { t } = useTranslation();
  const { mode, save } = useChatWriteMode();
  if (!mode) return null;
  return (
    <View testID="chat-write-mode-section" className="mb-6">
      <Text className="text-text-primary text-base font-semibold mb-2">
        {t('aiSettings.chatWrite.title', {
          defaultValue: 'When Sparky wants to change your data',
        })}
      </Text>
      {CHAT_WRITE_MODES.map((value) => {
        const selected = value === mode;
        return (
          <Pressable
            key={value}
            testID={`chat-write-mode-${value}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            onPress={() => {
              if (!selected) save(value);
            }}
            className={`rounded-xl border p-3 mb-2 ${
              selected
                ? 'border-accent-primary bg-surface'
                : 'border-border-subtle'
            }`}
          >
            <Text className="text-text-primary text-base font-semibold">
              {`${selected ? '●' : '○'}  ${chatWriteModeLabel(t, value)}`}
            </Text>
            <Text className="text-text-primary text-sm mt-1">
              {chatWriteModeHint(t, value)}
            </Text>
            <Text className="text-text-secondary text-sm mt-1">
              {chatWriteModeLimit(t, value)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

export default ChatWriteModeSettings;
