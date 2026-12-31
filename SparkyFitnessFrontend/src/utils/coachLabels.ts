import type { TFunction } from 'i18next';
import {
  COACH_SIGNALS,
  type CoachBecause,
  type CoachCondition,
  type CoachSignalKey,
  type CoachSignalKind,
} from '@workspace/shared';

export function coachName(
  t: TFunction,
  key: string | null,
  name: string | null
) {
  if (name) return name;
  return t(`coaches.names.${key ?? 'custom'}`, key ?? 'Coach');
}

export function coachDescription(t: TFunction, key: string | null) {
  return t(`coaches.descriptions.${key ?? 'custom'}`, '');
}

export function signalLabel(t: TFunction, signal: CoachSignalKey) {
  return t(`coaches.signals.${signal}`, signal);
}

export function opLabel(t: TFunction, op: CoachCondition['op']) {
  return t(`coaches.ops.${op}`, op);
}

const KINDS_WITH_UNIT: ReadonlySet<CoachSignalKind> = new Set<CoachSignalKind>([
  'percent',
  'hours',
  'minutes',
  'days',
]);

/**
 * The unit a signal's number is shown in, or '' when it has none. Kinds without
 * a unit skip the lookup: some locales still translate those retired keys.
 */
export function signalUnit(t: TFunction, signal: CoachSignalKey): string {
  const kind = COACH_SIGNALS[signal].kind;
  return KINDS_WITH_UNIT.has(kind) ? t(`coaches.units.${kind}`, '') : '';
}

export function ruleTitle(
  t: TFunction,
  coachKey: string | null,
  ruleId: string
) {
  return t(`coaches.rules.${coachKey ?? 'custom'}.${ruleId}`, ruleId);
}

/** "61%", "3 days", "2": only the percent sign sits on the number. */
function numberWithUnit(
  t: TFunction,
  signal: CoachSignalKey,
  value: number
): string {
  const unit = signalUnit(t, signal);
  const space = unit && COACH_SIGNALS[signal].kind !== 'percent' ? ' ' : '';
  return `${value}${space}${unit}`;
}

/** "protein % of goal 61%": one number behind a message. */
export function becauseText(t: TFunction, items: readonly CoachBecause[]) {
  return items
    .map((item) => {
      const value =
        typeof item.value === 'number'
          ? numberWithUnit(t, item.signal, item.value)
          : t(`coaches.directions.${item.value}`, item.value);
      return `${signalLabel(t, item.signal)}: ${value}`;
    })
    .join(' · ');
}
