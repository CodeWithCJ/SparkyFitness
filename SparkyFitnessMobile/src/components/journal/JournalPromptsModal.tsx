import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Modal,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  JOURNAL_MAX_PROMPTS,
  JOURNAL_PROMPT_MAX_LENGTH,
} from '@workspace/shared';
import FullScreenModalBody from '../FullScreenModalBody';
import { useUpdateJournalPrompts } from '../../hooks/useJournal';

interface JournalPromptsModalProps {
  visible: boolean;
  storedPrompts: string[] | null;
  defaultPrompts: string[];
  onClose: () => void;
}

export function JournalPromptsModal({
  visible,
  storedPrompts,
  defaultPrompts,
  onClose,
}: JournalPromptsModalProps) {
  const { t } = useTranslation();
  const updateMutation = useUpdateJournalPrompts();
  const [draft, setDraft] = useState<string[]>(
    () => storedPrompts ?? defaultPrompts
  );
  const [resetToDefaults, setResetToDefaults] = useState(false);
  const [error, setError] = useState('');
  const saving = updateMutation.isPending;

  const updateDraft = (index: number, value: string) => {
    setDraft((current) =>
      current.map((prompt, itemIndex) => (itemIndex === index ? value : prompt))
    );
    setResetToDefaults(false);
    setError('');
  };

  const removePrompt = (index: number) => {
    setDraft((current) =>
      current.filter((_, itemIndex) => itemIndex !== index)
    );
    setResetToDefaults(false);
    setError('');
  };

  const addPrompt = () => {
    if (draft.length >= JOURNAL_MAX_PROMPTS) {
      setError(
        t('journal.prompts.tooMany', {
          defaultValue: 'You can have up to {{max}} prompts.',
          max: JOURNAL_MAX_PROMPTS,
        })
      );
      return;
    }
    setDraft((current) => [...current, '']);
    setResetToDefaults(false);
    setError('');
  };

  const resetDefaults = () => {
    setDraft(defaultPrompts);
    setResetToDefaults(true);
    setError('');
  };

  const save = async () => {
    if (saving) return;
    if (resetToDefaults) {
      try {
        await updateMutation.mutateAsync(null);
        onClose();
      } catch (saveError) {
        setError(
          saveError instanceof Error
            ? saveError.message
            : t('journal.prompts.saveError', {
                defaultValue: 'Failed to save your prompts.',
              })
        );
      }
      return;
    }
    const cleaned = [
      ...new Set(draft.map((prompt) => prompt.trim()).filter(Boolean)),
    ];
    if (cleaned.length > JOURNAL_MAX_PROMPTS) {
      setError(
        t('journal.prompts.tooMany', {
          defaultValue: 'You can have up to {{max}} prompts.',
          max: JOURNAL_MAX_PROMPTS,
        })
      );
      return;
    }
    if (cleaned.some((prompt) => prompt.length > JOURNAL_PROMPT_MAX_LENGTH)) {
      setError(
        t('journal.prompts.tooLong', {
          defaultValue: 'Each prompt can have up to {{max}} characters.',
          max: JOURNAL_PROMPT_MAX_LENGTH,
        })
      );
      return;
    }
    try {
      await updateMutation.mutateAsync(cleaned);
      onClose();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : t('journal.prompts.saveError', {
              defaultValue: 'Failed to save your prompts.',
            })
      );
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <FullScreenModalBody>
        <View className="flex-row items-center justify-between border-b border-border-subtle px-4 py-3">
          <TouchableOpacity
            accessibilityRole="button"
            onPress={onClose}
            disabled={saving}
            hitSlop={8}
          >
            <Text className="text-base text-accent-primary">
              {t('journal.cancel', { defaultValue: 'Cancel' })}
            </Text>
          </TouchableOpacity>
          <Text className="text-base font-semibold text-text-primary">
            {t('journal.prompts.customizeTitle', {
              defaultValue: 'Customize reflection prompts',
            })}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => void save()}
            disabled={saving}
            hitSlop={8}
          >
            <Text className="text-base font-semibold text-accent-primary">
              {saving
                ? t('journal.prompts.saving', { defaultValue: 'Saving...' })
                : t('journal.prompts.save', { defaultValue: 'Save prompts' })}
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        >
          <Text className="mb-3 text-sm text-text-secondary">
            {t('journal.prompts.customizeHint', {
              defaultValue:
                'Add, change or remove the questions you see in the editor. Changes apply to your account.',
            })}
          </Text>

          {error ? (
            <Text
              accessibilityRole="alert"
              className="mb-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500"
            >
              {error}
            </Text>
          ) : null}

          {draft.length === 0 ? (
            <Text className="mb-3 rounded-xl border border-dashed border-border-subtle p-4 text-center text-sm text-text-muted">
              {t('journal.prompts.emptyList', {
                defaultValue: 'No prompts yet. Add your own question below.',
              })}
            </Text>
          ) : null}

          {draft.map((prompt, index) => (
            <View key={index} className="mb-2 flex-row items-center gap-2">
              <Text className="w-5 text-center text-xs font-semibold text-text-muted">
                {index + 1}
              </Text>
              <TextInput
                accessibilityLabel={t('journal.prompts.promptLabel', {
                  defaultValue: 'Prompt {{number}}',
                  number: index + 1,
                })}
                placeholder={t('journal.prompts.promptPlaceholder', {
                  defaultValue: 'Write a question...',
                })}
                placeholderTextColor="#94a3b8"
                value={prompt}
                maxLength={JOURNAL_PROMPT_MAX_LENGTH}
                onChangeText={(value) => updateDraft(index, value)}
                className="flex-1 rounded-lg border border-border-subtle bg-raised px-3 py-2 text-sm text-text-primary"
              />
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t('journal.prompts.removePrompt', {
                  defaultValue: 'Remove prompt {{number}}',
                  number: index + 1,
                })}
                onPress={() => removePrompt(index)}
                hitSlop={6}
                className="rounded-lg border border-border-subtle px-2 py-2"
              >
                <Text className="text-sm text-red-500">×</Text>
              </TouchableOpacity>
            </View>
          ))}

          <View className="mt-2 flex-row flex-wrap gap-2">
            <TouchableOpacity
              accessibilityRole="button"
              onPress={addPrompt}
              disabled={draft.length >= JOURNAL_MAX_PROMPTS}
              className="rounded-lg border border-border-subtle px-3 py-2"
            >
              <Text className="text-sm font-medium text-accent-primary">
                +{' '}
                {t('journal.prompts.addPrompt', { defaultValue: 'Add prompt' })}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={resetDefaults}
              disabled={resetToDefaults}
              className="rounded-lg border border-border-subtle px-3 py-2"
            >
              <Text className="text-sm font-medium text-text-secondary">
                {t('journal.prompts.resetDefaults', {
                  defaultValue: 'Reset to defaults',
                })}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </FullScreenModalBody>
    </Modal>
  );
}
