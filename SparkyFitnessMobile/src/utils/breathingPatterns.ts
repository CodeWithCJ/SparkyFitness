import type { TFunction } from 'i18next';
import {
  breathingPatternCaption,
  isBuiltinBreathingPatternKey,
  type BreathPhase,
  type BuiltinBreathingPatternKey,
  type SessionBreathPattern,
} from '@workspace/shared';

export function builtinPatternName(
  key: BuiltinBreathingPatternKey,
  t: TFunction
): string {
  switch (key) {
    case 'box':
      return t('mindfulness.breathwork.boxName', {
        defaultValue: 'Box Breathing',
      });
    case 'relax':
      return t('mindfulness.breathwork.relaxName', {
        defaultValue: '4-7-8 Relax',
      });
    case 'coherence':
      return t('mindfulness.breathwork.coherenceName', {
        defaultValue: 'Coherence',
      });
    case 'extended_exhale':
      return t('mindfulness.breathwork.extendedExhaleName', {
        defaultValue: 'Extended Exhale',
      });
  }
}

export function builtinPatternDescription(
  key: BuiltinBreathingPatternKey,
  t: TFunction
): string {
  switch (key) {
    case 'box':
      return t('mindfulness.breathwork.boxDescription', {
        defaultValue: '4-4-4-4 • Focus & Calm',
      });
    case 'relax':
      return t('mindfulness.breathwork.relaxDescription', {
        defaultValue: 'Deep calm & sleep prep',
      });
    case 'coherence':
      return t('mindfulness.breathwork.coherenceDescription', {
        defaultValue: '5-5 • Balance & HR drop',
      });
    case 'extended_exhale':
      return t('mindfulness.breathwork.extendedExhaleDescription', {
        defaultValue: '4-6 • Longer breath out, no holds',
      });
  }
}

/** What the guide says during a step. */
export function breathPhasePrompt(phase: BreathPhase, t: TFunction): string {
  switch (phase) {
    case 'inhale':
      return t('mindfulness.breathwork.inhale', { defaultValue: 'Inhale' });
    case 'hold_in':
    case 'hold_out':
      return t('mindfulness.breathwork.hold', { defaultValue: 'Hold' });
    case 'exhale':
      return t('mindfulness.breathwork.exhale', { defaultValue: 'Exhale' });
  }
}

/** The step's name in the custom form, where the two holds need telling apart. */
export function breathPhaseFieldLabel(
  phase: BreathPhase,
  t: TFunction
): string {
  switch (phase) {
    case 'hold_in':
      return t('mindfulness.breathwork.holdAfterInhale', {
        defaultValue: 'Hold after inhale',
      });
    case 'hold_out':
      return t('mindfulness.breathwork.holdAfterExhale', {
        defaultValue: 'Hold after exhale',
      });
    default:
      return breathPhasePrompt(phase, t);
  }
}

export function breathingPatternName(
  pattern: Pick<SessionBreathPattern, 'key' | 'name'>,
  t: TFunction
): string {
  return isBuiltinBreathingPatternKey(pattern.key)
    ? builtinPatternName(pattern.key, t)
    : (pattern.name ??
        t('mindfulness.breathwork.customName', { defaultValue: 'Custom' }));
}

/** The pattern a logged breathing session used, or null when it has none. */
export function sessionBreathPatternLabel(
  session: {
    session_type: string;
    breath_pattern?: SessionBreathPattern | null;
  },
  t: TFunction
): string | null {
  const pattern = session.breath_pattern;
  if (session.session_type !== 'breathwork' || !pattern) return null;
  return breathingPatternCaption(breathingPatternName(pattern, t), pattern);
}
