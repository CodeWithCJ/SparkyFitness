import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  BREATH_PHASE_MAX_SECONDS,
  BREATH_PHASES,
  BREATHING_PATTERN_NAME_MAX,
  breathPhaseMinSeconds,
  type BreathPhase,
  type BreathTiming,
} from '@workspace/shared';
import FormInput from '../FormInput';
import StepperInput, { useStepperDraft } from '../StepperInput';
import Button from '../ui/Button';
import { breathPhaseFieldLabel } from '../../utils/breathingPatterns';

interface BreathStepFieldProps {
  phase: BreathPhase;
  value: number;
  onCommit: (value: number) => void;
}

const BreathStepField: React.FC<BreathStepFieldProps> = ({
  phase,
  value,
  onCommit,
}) => {
  const { t } = useTranslation();
  const label = breathPhaseFieldLabel(phase, t);
  const stepper = useStepperDraft({
    value,
    min: breathPhaseMinSeconds(phase),
    max: BREATH_PHASE_MAX_SECONDS,
    onCommit,
  });

  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="flex-1 text-text-primary text-sm">
        {t('mindfulness.breathwork.stepSeconds', {
          step: label,
          defaultValue: '{{step}} (sec)',
        })}
      </Text>
      <StepperInput
        {...stepper}
        compact
        keyboardType="number-pad"
        accessibilityLabels={{
          input: label,
          decrement: t('mindfulness.breathwork.decreaseStep', {
            step: label,
            defaultValue: 'Decrease {{step}}',
          }),
          increment: t('mindfulness.breathwork.increaseStep', {
            step: label,
            defaultValue: 'Increase {{step}}',
          }),
        }}
      />
    </View>
  );
};

interface CustomBreathFormProps {
  timing: BreathTiming;
  onChangeTiming: (timing: BreathTiming) => void;
  name: string;
  onChangeName: (name: string) => void;
  /** Without it (an older server) a pattern can be used but not saved. */
  onSave?: () => void;
  isSaving: boolean;
}

/** The seconds of each step, and a name to keep the pattern under. */
export const CustomBreathForm: React.FC<CustomBreathFormProps> = ({
  timing,
  onChangeTiming,
  name,
  onChangeName,
  onSave,
  isSaving,
}) => {
  const { t } = useTranslation();

  return (
    <View className="gap-3 p-4 my-2 bg-surface rounded-2xl border border-border-subtle">
      {BREATH_PHASES.map((phase) => (
        <BreathStepField
          key={phase}
          phase={phase}
          value={timing[phase]}
          onCommit={(value) => onChangeTiming({ ...timing, [phase]: value })}
        />
      ))}

      {onSave && (
        <View className="gap-2 pt-3 border-t border-border-subtle">
          <View className="flex-row items-center gap-2">
            <FormInput
              className="flex-1"
              value={name}
              onChangeText={onChangeName}
              maxLength={BREATHING_PATTERN_NAME_MAX}
              placeholder={t('mindfulness.breathwork.patternName', {
                defaultValue: 'Pattern name',
              })}
              accessibilityLabel={t('mindfulness.breathwork.patternName', {
                defaultValue: 'Pattern name',
              })}
            />
            <Button
              variant="secondary"
              onPress={onSave}
              disabled={!name.trim() || isSaving}
            >
              {t('common.save', { defaultValue: 'Save' })}
            </Button>
          </View>
          <Text className="text-text-muted text-xs">
            {t('mindfulness.breathwork.saveHint', {
              defaultValue:
                'Saving under a name you already use replaces that pattern.',
            })}
          </Text>
        </View>
      )}
    </View>
  );
};
