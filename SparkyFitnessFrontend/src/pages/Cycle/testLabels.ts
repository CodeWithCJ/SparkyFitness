import i18n from 'i18next';

const RESULT_DEFAULTS: Record<string, string> = {
  negative: 'Negative',
  low: 'Low',
  high: 'High',
  peak: 'Peak',
  invalid: 'Invalid',
  faint: 'Faint',
  positive: 'Positive',
};

export function testResultLabel(result: string): string {
  return i18n.t(`cycle.tests.result.${result}`, {
    defaultValue: RESULT_DEFAULTS[result] ?? result,
  });
}

export function testTypeLabel(type: 'opk' | 'hpt'): string {
  return type === 'opk'
    ? i18n.t('cycle.tests.ovulation', 'Ovulation')
    : i18n.t('cycle.tests.pregnancy', 'Pregnancy');
}
