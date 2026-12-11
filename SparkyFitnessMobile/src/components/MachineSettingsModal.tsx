import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Modal,
  Pressable,
  Text,
  View,
  type TextInputInstance,
} from 'react-native';
import {
  KeyboardAvoidingView,
  KeyboardProvider,
} from 'react-native-keyboard-controller';
import { GYM_MACHINE_NOTES_MAX } from '@workspace/shared';
import Button from './ui/Button';
import SafeAreaModalBackdrop from './SafeAreaModalBackdrop';
import FormInput from './FormInput';

interface MachineSettingsModalProps {
  visible: boolean;
  /** The machine's name, shown in the title. */
  machineName: string;
  initialNotes: string;
  saving?: boolean;
  onCancel: () => void;
  onSubmit: (notes: string) => void;
}

/**
 * Centered prompt for the settings of a machine (seat, pads, grip) during a
 * workout. Built like `ActiveWorkoutRenameModal`: a native Modal has its own
 * window, so it mounts a local keyboard provider.
 */
export default function MachineSettingsModal({
  visible,
  machineName,
  initialNotes,
  saving = false,
  onCancel,
  onSubmit,
}: MachineSettingsModalProps) {
  const { t } = useTranslation();
  const inputRef = useRef<TextInputInstance>(null);
  // While the save runs the dialog stays: closing it would unmount the editor
  // before its result is applied to the running workout.
  const cancel = () => {
    if (!saving) onCancel();
  };
  const [value, setValue] = useState(initialNotes);
  // Start from the saved settings each time the dialog opens.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setValue(initialNotes);
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={cancel}
      onShow={() => inputRef.current?.focus()}
    >
      <KeyboardProvider>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <SafeAreaModalBackdrop
            onPress={cancel}
            accessibilityLabel={t('common.cancel', { defaultValue: 'Cancel' })}
          >
            {/* Absorb taps on the card so only the backdrop dismisses. */}
            <Pressable
              className="bg-surface rounded-2xl p-5"
              onPress={() => {}}
              accessible={false}
            >
              <Text className="text-lg font-semibold text-text-primary">
                {t('machines.settingsTitle', {
                  defaultValue: 'Machine settings',
                })}
              </Text>
              <Text
                className="text-sm text-text-secondary mt-0.5 mb-3"
                numberOfLines={1}
              >
                {machineName}
              </Text>
              <FormInput
                ref={inputRef}
                value={value}
                onChangeText={setValue}
                maxLength={GYM_MACHINE_NOTES_MAX}
                multiline
                textAlignVertical="top"
                style={{ minHeight: 96 }}
                placeholder={t('machines.notesPlaceholder', {
                  defaultValue: 'e.g. Seat 4, back pad 2, low grip',
                })}
                accessibilityLabel={t('machines.notes', {
                  defaultValue: 'Settings & notes',
                })}
              />
              <Text className="text-xs text-text-muted mt-2">
                {t('machines.settingsHint', {
                  defaultValue:
                    'Saved on the machine, so every workout that uses it shows the change.',
                })}
              </Text>
              <View className="flex-row justify-end gap-2 mt-4">
                <Button variant="ghost" onPress={cancel} disabled={saving}>
                  {t('common.cancel', { defaultValue: 'Cancel' })}
                </Button>
                <Button
                  variant="primary"
                  onPress={() => onSubmit(value)}
                  loading={saving}
                  disabled={saving}
                >
                  {t('common.save', { defaultValue: 'Save' })}
                </Button>
              </View>
            </Pressable>
          </SafeAreaModalBackdrop>
        </KeyboardAvoidingView>
      </KeyboardProvider>
    </Modal>
  );
}
