import i18n, { initializeI18n } from '../../src/localization/i18n';
import {
  localizeAiEstimateQuality,
  localizeAiConfidenceLevel,
} from '../../src/utils/foodPhotoEstimate';
import { catalogText } from '../helpers/catalogText';

/**
 * Regression coverage for the FoodForm AI provenance badge and the
 * FoodUnitSelectorSheet accessibility label. Two semantically distinct models
 * are exercised:
 * - estimate-QUALITY (localizeAiEstimateQuality): complete badge phrases
 *   (EN "Good/Fair/Rough estimate"; PL via foodForm.ai.estimateQuality.*),
 *   used by the FoodForm provenance badge.
 * - confidence-LEVEL (localizeAiConfidenceLevel): High/Medium/Low, used by the
 *   explicit "confidence" accessibility phrase.
 * This verifies the pure localization path without rendering the components.
 */
describe('AI badge/confidence localization', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  test('localizeAiEstimateQuality produces complete EN badge phrases', async () => {
    await i18n.changeLanguage('en');
    expect(localizeAiEstimateQuality(i18n.t, 'high')).toBe('Good estimate');
    expect(localizeAiEstimateQuality(i18n.t, 'medium')).toBe('Fair estimate');
    expect(localizeAiEstimateQuality(i18n.t, 'low')).toBe('Rough estimate');
  });

  test('localizeAiEstimateQuality produces complete, grammatical PL badge phrases', async () => {
    await i18n.changeLanguage('pl');
    const high = localizeAiEstimateQuality(i18n.t, 'high');
    const medium = localizeAiEstimateQuality(i18n.t, 'medium');
    const low = localizeAiEstimateQuality(i18n.t, 'low');

    expect(high).toBe(catalogText('pl', 'foodForm.ai.estimateQuality.high'));
    expect(medium).toBe(
      catalogText('pl', 'foodForm.ai.estimateQuality.medium')
    );
    expect(low).toBe(catalogText('pl', 'foodForm.ai.estimateQuality.low'));
  });

  test('localizeAiConfidenceLevel maps confidence LEVELS (High/Medium/Low) in EN and PL', async () => {
    await i18n.changeLanguage('en');
    expect(localizeAiConfidenceLevel(i18n.t, 'high')).toBe('High');
    expect(localizeAiConfidenceLevel(i18n.t, 'medium')).toBe('Medium');
    expect(localizeAiConfidenceLevel(i18n.t, 'low')).toBe('Low');

    await i18n.changeLanguage('pl');
    expect(localizeAiConfidenceLevel(i18n.t, 'high')).toBe(
      catalogText('pl', 'foodUnit.confidence.high')
    );
    expect(localizeAiConfidenceLevel(i18n.t, 'medium')).toBe(
      catalogText('pl', 'foodUnit.confidence.medium')
    );
    expect(localizeAiConfidenceLevel(i18n.t, 'low')).toBe(
      catalogText('pl', 'foodUnit.confidence.low')
    );
  });

  test('dedicated confidence-level keys do not collide with estimate-quality keys', async () => {
    await i18n.changeLanguage('pl');
    expect(i18n.t('foodUnit.confidence.high', { defaultValue: 'High' })).toBe(
      catalogText('pl', 'foodUnit.confidence.high')
    );
    expect(
      i18n.t('foodForm.ai.estimateQuality.high', {
        defaultValue: 'Good estimate',
      })
    ).toBe(catalogText('pl', 'foodForm.ai.estimateQuality.high'));
  });

  test('returns null for unknown/absent confidence in both helpers', async () => {
    expect(localizeAiEstimateQuality(i18n.t, null)).toBeNull();
    expect(localizeAiConfidenceLevel(i18n.t, undefined)).toBeNull();
    expect(localizeAiConfidenceLevel(i18n.t, 'unknown' as any)).toBeNull();
  });

  test('the accessibility phrase uses confidence LEVELS, not English or quality labels', async () => {
    await i18n.changeLanguage('en');
    const enLevel = localizeAiConfidenceLevel(i18n.t, 'high');
    const enLabel = enLevel
      ? i18n.t('foodUnit.aiEstimateWithConfidence', {
          defaultValue: 'AI estimate ({{confidence}} confidence)',
          confidence: enLevel,
        })
      : i18n.t('foodUnit.aiEstimate', { defaultValue: 'AI estimate' });
    expect(enLabel).toBe('AI estimate (High confidence)');

    await i18n.changeLanguage('pl');
    const plLevel = localizeAiConfidenceLevel(i18n.t, 'high');
    const plLabel = plLevel
      ? i18n.t('foodUnit.aiEstimateWithConfidence', {
          defaultValue: 'AI estimate ({{confidence}} confidence)',
          confidence: plLevel,
        })
      : i18n.t('foodUnit.aiEstimate', { defaultValue: 'AI estimate' });
    // PL must use natural confidence phrasing, not English.
    expect(plLabel).not.toContain('Good');
    expect(plLabel).not.toContain('AI estimate');
    expect(plLabel).toBe(
      catalogText('pl', 'foodUnit.aiEstimateWithConfidence', {
        confidence: plLevel!,
      })
    );
  });

  test('the confidence-less fallback is localized', async () => {
    await i18n.changeLanguage('en');
    expect(i18n.t('foodUnit.aiEstimate', { defaultValue: 'AI estimate' })).toBe(
      'AI estimate'
    );

    await i18n.changeLanguage('pl');
    expect(i18n.t('foodUnit.aiEstimate', { defaultValue: 'AI estimate' })).toBe(
      catalogText('pl', 'foodUnit.aiEstimate')
    );
  });
});
