import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text } from 'react-native';
import {
  KeyboardAvoidingView,
  KeyboardProvider,
} from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import { parseDecimalInput } from '../utils/numericInput';
import Button from './ui/Button';
import NamedPortionFields from './NamedPortionFields';
import SafeAreaModalBackdrop from './SafeAreaModalBackdrop';

export interface FoodUnitAmountSheetProps {
  /** The unit being added; null keeps the prompt closed. */
  name: string | null;
  /** Unit the amount is entered in: g, ml or the food's own unit. */
  unitLabel: string;
  /** Offer Skip, for editors where the nutrients can be typed instead. */
  allowSkip?: boolean;
  /** May reject: the prompt then stays open with an error. */
  onSave: (amount: number) => Promise<void> | void;
  onSkip?: () => void;
  onClose: () => void;
}

/** Asks how much one of a newly typed unit is. */
export default function FoodUnitAmountSheet(props: FoodUnitAmountSheetProps) {
  // A new name starts from an empty prompt.
  return props.name === null ? null : (
    <AmountPrompt key={props.name} {...props} name={props.name} />
  );
}

function AmountPrompt({
  name,
  unitLabel,
  allowSkip = false,
  onSave,
  onSkip,
  onClose,
}: FoodUnitAmountSheetProps & { name: string }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const parsed = parseDecimalInput(amount);
  const valid = Number.isFinite(parsed) && parsed > 0;

  const save = async () => {
    if (!valid || isSaving) return;
    setIsSaving(true);
    setFailed(false);
    try {
      await onSave(parsed);
    } catch {
      setFailed(true);
    } finally {
      setIsSaving(false);
    }
  };
  const close = () => {
    if (!isSaving) onClose();
  };

  return (
    <Modal
      supportedOrientations={['portrait', 'landscape']}
      visible
      transparent
      animationType="fade"
      onRequestClose={close}
    >
      <KeyboardProvider>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <SafeAreaModalBackdrop
            onPress={close}
            accessibilityLabel={t('common.cancel', { defaultValue: 'Cancel' })}
          >
            <Pressable
              className="bg-surface rounded-2xl p-5 shadow-lg border border-border-subtle max-h-full"
              onPress={(e) => e.stopPropagation()}
            >
              <ScrollView
                className="grow-0"
                contentContainerClassName="gap-4"
                bounces={false}
                keyboardShouldPersistTaps="handled"
              >
                <Text className="text-text-primary text-lg font-bold">
                  {t('foodUnitAmount.title', {
                    defaultValue: 'How much is 1 {{name}}?',
                    name,
                  })}
                </Text>
                <NamedPortionFields
                  amount={amount}
                  onAmountChange={(value) => {
                    setAmount(value);
                    setFailed(false);
                  }}
                  equalsLabel={t('foodUnitAmount.equals', {
                    defaultValue: '1 {{name}} =',
                    name,
                  })}
                  unitLabel={unitLabel}
                  error={
                    failed
                      ? t('foodUnitAmount.saveFailed', {
                          defaultValue: "Couldn't save the unit",
                        })
                      : null
                  }
                  disabled={isSaving}
                  autoFocusAmount
                />
                <Button
                  onPress={() => void save()}
                  disabled={!valid || isSaving}
                >
                  {t('foodUnitAmount.save', { defaultValue: 'Save' })}
                </Button>
                {allowSkip ? (
                  <>
                    <Text className="text-text-secondary text-sm">
                      {t('foodUnitAmount.skipHint', {
                        defaultValue:
                          'Skip to enter the nutrients for this unit yourself.',
                      })}
                    </Text>
                    <Button
                      variant="secondary"
                      onPress={onSkip}
                      disabled={isSaving}
                    >
                      {t('foodUnitAmount.skip', { defaultValue: 'Skip' })}
                    </Button>
                  </>
                ) : null}
                <Button variant="ghost" onPress={close} disabled={isSaving}>
                  {t('common.cancel', { defaultValue: 'Cancel' })}
                </Button>
              </ScrollView>
            </Pressable>
          </SafeAreaModalBackdrop>
        </KeyboardAvoidingView>
      </KeyboardProvider>
    </Modal>
  );
}
