import React from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from '../Icon';

export default function DashboardSheet({
  title,
  full,
  onClose,
  children,
}: {
  title: string;
  full?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const color = useCSSVariable('--color-text-primary') as string;
  return (
    <Modal
      visible
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        className="flex-1 justify-end bg-black/50"
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ paddingTop: insets.top }}
      >
        {!full && (
          <Pressable
            className="absolute inset-0"
            importantForAccessibility="no"
            onPress={onClose}
          />
        )}
        <View
          accessibilityViewIsModal
          className="rounded-t-3xl bg-surface overflow-hidden"
          style={{
            maxHeight: '96%',
            ...(full ? { flex: 1 } : {}),
            paddingBottom: insets.bottom,
          }}
        >
          {!full && (
            <View className="self-center mt-2 h-1 w-8 rounded-full bg-text-muted" />
          )}
          <View className="flex-row items-center justify-between border-b border-border-subtle px-4 py-2">
            <Text
              accessibilityRole="header"
              className="flex-1 text-xl font-bold text-text-primary"
            >
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.close', { defaultValue: 'Close' })}
              onPress={onClose}
              className="min-h-12 min-w-12 items-center justify-center"
            >
              <Icon name="close" size={22} color={color} />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 16, gap: 12 }}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
