import type { TFunction } from 'i18next';
import { machineStackSpan, type MachineWeightStack } from '@workspace/shared';

/** The lightest and heaviest weight, "4–109 kg", or a dash without weights. */
export function stackSpanText(
  t: TFunction,
  language: string,
  stack: MachineWeightStack | null | undefined
): string {
  const span = machineStackSpan(stack);
  if (span == null) return '–';
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 3 });
  return t('machines.stack.span', '{{lightest}}–{{heaviest}} {{unit}}', {
    lightest: format.format(span.lightest),
    heaviest: format.format(span.heaviest),
    unit:
      span.unit === 'kg'
        ? t('machines.stack.unitKg', 'kg')
        : t('machines.stack.unitLb', 'lb'),
  });
}
