import React, { useCallback, useEffect, useState } from 'react';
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
  /** Whether what is typed has not become the value yet (empty or out of range). */
  onPendingChange: (phase: BreathPhase, pending: boolean) => void;
}

const BreathStepField: React.FC<BreathStepFieldProps> = ({
  phase,
  value,
  onCommit,
  onPendingChange,
}) => {
  const { t } = useTranslation();
  const label = breathPhaseFieldLabel(phase, t);
  const stepper = useStepperDraft({
    value,
    min: breathPhaseMinSeconds(phase),
    max: BREATH_PHASE_MAX_SECONDS,
    onCommit,
  });
  const pending = stepper.value !== String(value);
  useEffect(() => {
    onPendingChange(phase, pending);
  }, [phase, pending, onPendingChange]);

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
  // Steps whose typed seconds are not valid yet: they settle when the field is
  // left, and saving before then would keep an earlier value.
  const [pending, setPending] = useState<ReadonlySet<BreathPhase>>(new Set());
  const handlePendingChange = useCallback(
    (phase: BreathPhase, isPending: boolean) =>
      setPending((current) => {
        if (current.has(phase) === isPending) return current;
        const next = new Set(current);
        if (isPending) next.add(phase);
        else next.delete(phase);
        return next;
      }),
    []
  );

  return (
    <View className="gap-3 p-4 my-2 bg-surface rounded-2xl border border-border-subtle">
      {BREATH_PHASES.map((phase) => (
        <BreathStepField
          key={phase}
          phase={phase}
          value={timing[phase]}
          onCommit={(value) => onChangeTiming({ ...timing, [phase]: value })}
          onPendingChange={handlePendingChange}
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
              disabled={!name.trim() || isSaving || pending.size > 0}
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
