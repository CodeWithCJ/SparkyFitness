import type { TFunction } from 'i18next';

export function testResultLabel(t: TFunction, result: string): string {
  switch (result) {
    case 'negative':
      return t('cycleTests.results.negative', { defaultValue: 'Negative' });
    case 'low':
      return t('cycleTests.results.low', { defaultValue: 'Low' });
    case 'high':
      return t('cycleTests.results.high', { defaultValue: 'High' });
    case 'peak':
      return t('cycleTests.results.peak', { defaultValue: 'Peak' });
    case 'invalid':
      return t('cycleTests.results.invalid', { defaultValue: 'Invalid' });
    case 'faint':
      return t('cycleTests.results.faint', { defaultValue: 'Faint' });
    case 'positive':
      return t('cycleTests.results.positive', { defaultValue: 'Positive' });
    default:
      return result;
  }
}

export function testTypeLabel(t: TFunction, type: 'opk' | 'hpt'): string {
  return type === 'opk'
    ? t('cycleTests.ovulation', { defaultValue: 'Ovulation' })
    : t('cycleTests.pregnancy', { defaultValue: 'Pregnancy' });
}
