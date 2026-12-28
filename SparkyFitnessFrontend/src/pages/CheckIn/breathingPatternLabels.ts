import type { TFunction } from 'i18next';
import {
  breathingPatternCaption,
  isBuiltinBreathingPatternKey,
  type BreathPhase,
  type BuiltinBreathingPatternKey,
  type SessionBreathPattern,
} from '@workspace/shared';

export const builtinPatternName = (
  t: TFunction,
  key: BuiltinBreathingPatternKey
): string => {
  switch (key) {
    case 'box':
      return t('mindfulness.pacer.boxName', 'Box Breathing');
    case 'relax':
      return t('mindfulness.pacer.relaxName', '4-7-8 Relaxation');
    case 'coherence':
      return t('mindfulness.pacer.coherenceName', 'Coherent Resonance');
    case 'extended_exhale':
      return t('mindfulness.pacer.extendedExhaleName', 'Extended Exhale');
  }
};

export const builtinPatternDescription = (
  t: TFunction,
  key: BuiltinBreathingPatternKey
): string => {
  switch (key) {
    case 'box':
      return t('mindfulness.pacer.boxDesc', 'Focus & Stress Relief');
    case 'relax':
      return t('mindfulness.pacer.relaxDesc', 'Deep Calm & Sleep Prep');
    case 'coherence':
      return t('mindfulness.pacer.coherenceDesc', 'HRV Maximization');
    case 'extended_exhale':
      return t(
        'mindfulness.pacer.extendedExhaleDesc',
        'Longer breath out, no holds'
      );
  }
};

/** What the guide says during a step. */
export const breathPhasePrompt = (t: TFunction, phase: BreathPhase): string => {
  switch (phase) {
    case 'inhale':
      return t('mindfulness.pacer.inhale', 'Inhale');
    case 'hold_in':
      return t('mindfulness.pacer.hold', 'Hold');
    case 'exhale':
      return t('mindfulness.pacer.exhale', 'Exhale');
    case 'hold_out':
      return t('mindfulness.pacer.rest', 'Rest');
  }
};

/** The step's name in the custom form, where the two holds need telling apart. */
export const breathPhaseFieldLabel = (
  t: TFunction,
  phase: BreathPhase
): string => {
  switch (phase) {
    case 'hold_in':
      return t('mindfulness.pacer.holdAfterInhale', 'Hold after inhale');
    case 'hold_out':
      return t('mindfulness.pacer.holdAfterExhale', 'Hold after exhale');
    default:
      return breathPhasePrompt(t, phase);
  }
};

/** A pattern as the guide's heading and a logged session show it. */
export const sessionBreathPatternLabel = (
  t: TFunction,
  pattern: SessionBreathPattern
): string => breathingPatternCaption(patternName(t, pattern), pattern);

const patternName = (t: TFunction, pattern: SessionBreathPattern): string =>
  isBuiltinBreathingPatternKey(pattern.key)
    ? builtinPatternName(t, pattern.key)
    : (pattern.name ?? t('mindfulness.pacer.customName', 'Custom'));
