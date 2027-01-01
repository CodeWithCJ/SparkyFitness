import { describe, expect, it } from 'vitest';
import {
  convertMetricServingForPreference,
  isUkEuOpenFoodFactsProduct,
  matchesNormalizedSearch,
  normalizeSearchText,
  toDisplayCarbs,
  toStoredTotalCarbs,
} from '@workspace/shared';
import { mapOpenNutritionRow } from '../integrations/opennutrition/openNutritionMapper.js';
import {
  isUserInitiatedWebhookSource,
  signWebhookPayload,
  validateWebhookUrl,
} from '../services/webhookService.js';

describe('#2376 diacritic-insensitive search helpers', () => {
  it('normalizes Latin accents and special characters', () => {
    expect(normalizeSearchText('Maçã Fuji')).toBe('maca fuji');
    expect(normalizeSearchText('Crème Brûlée')).toBe('creme brulee');
    expect(normalizeSearchText('Développé Couché')).toBe('developpe couche');
    expect(normalizeSearchText('Søren')).toBe('soren');
  });

  it('matches multi-word queries ignoring diacritics and case', () => {
    expect(matchesNormalizedSearch('Maçã Fuji Orgânica', 'maca organica')).toBe(
      true
    );
    expect(matchesNormalizedSearch('Pão de Queijo', 'pao queijo')).toBe(true);
    expect(matchesNormalizedSearch('Café Latte', 'espresso')).toBe(false);
  });
});

describe('#1835 UK/EU carbohydrate normalization helpers', () => {
  it('converts UK/EU carbs excluding fiber into canonical total carbs and back', () => {
    expect(toStoredTotalCarbs(20, 5, 'net')).toBe(25);
    expect(toStoredTotalCarbs(20, 5, 'excluding_fiber')).toBe(25);
    expect(toStoredTotalCarbs(25, 5, 'total')).toBe(25);

    expect(toDisplayCarbs(25, 5, 'excluding_fiber')).toBe(20);
    expect(toDisplayCarbs(25, 5, 'total')).toBe(25);
    expect(toDisplayCarbs(3, 5, 'excluding_fiber')).toBe(0);
  });

  it('detects UK/EU Open Food Facts products vs US/Canada', () => {
    expect(isUkEuOpenFoodFactsProduct(['en:united-kingdom'])).toBe(true);
    expect(isUkEuOpenFoodFactsProduct(['en:france', 'en:germany'])).toBe(true);
    expect(isUkEuOpenFoodFactsProduct(['en:slovakia'])).toBe(true);
    expect(isUkEuOpenFoodFactsProduct(['en:bulgaria'])).toBe(true);
    expect(isUkEuOpenFoodFactsProduct(['en:united-states'])).toBe(false);
    expect(
      isUkEuOpenFoodFactsProduct(['en:united-states', 'en:united-kingdom'])
    ).toBe(false);
    expect(isUkEuOpenFoodFactsProduct([])).toBe(false);
  });
});

describe('#3745 global food serving unit conversion', () => {
  it('converts g/ml to oz/fl oz only when preference is imperial', () => {
    expect(convertMetricServingForPreference(100, 'g', 'metric')).toEqual({
      quantity: 100,
      unit: 'g',
    });
    expect(convertMetricServingForPreference(100, 'g', 'imperial')).toEqual({
      quantity: 3.53,
      unit: 'oz',
    });
    expect(convertMetricServingForPreference(100, 'ml', 'imperial')).toEqual({
      quantity: 3.38,
      unit: 'fl oz',
    });
    expect(convertMetricServingForPreference(1, 'slice', 'imperial')).toEqual({
      quantity: 1,
      unit: 'slice',
    });
  });
});

describe('#3788 OpenNutrition TSV row mapper', () => {
  it('maps JSON-encoded nutrition_100g and serving fields', () => {
    const mapped = mapOpenNutritionRow({
      id: 'on-123',
      name: 'Spicy Chicken Sandwich',
      brand: 'FastFoodChain',
      ean_13: '0123456789012',
      serving: JSON.stringify({
        metric: { quantity: 215, unit: 'g' },
      }),
      nutrition_100g: JSON.stringify({
        calories: 250,
        protein: 14.5,
        carbohydrates: 24.2,
        total_fat: 10.1,
        dietary_fiber: 2.0,
        sodium: 520,
      }),
    });

    expect(mapped).toEqual({
      externalId: 'on-123',
      name: 'Spicy Chicken Sandwich',
      brand: 'FastFoodChain',
      barcode: '0123456789012',
      servingSize: 215,
      servingUnit: 'g',
      calories: 250,
      protein: 14.5,
      carbs: 24.2,
      fat: 10.1,
      saturatedFat: 0,
      dietaryFiber: 2,
      sugars: 0,
      sodium: 520,
      cholesterol: 0,
    });
  });
});

describe('#2737 outbound webhook helpers', () => {
  it('validates URLs and rejects cloud metadata endpoints', () => {
    expect(validateWebhookUrl('https://n8n.example.com/hook')).toBe(
      'https://n8n.example.com/hook'
    );
    expect(() =>
      validateWebhookUrl('http://169.254.169.254/latest/meta-data/')
    ).toThrow();
    expect(() => validateWebhookUrl('ftp://example.com/hook')).toThrow();
  });

  it('signs payloads deterministically and excludes external sync sources', () => {
    const sig = signWebhookPayload('{"event":"food.logged"}', 'my-secret');
    expect(sig.startsWith('sha256=')).toBe(true);
    expect(sig.length).toBeGreaterThan(15);

    expect(isUserInitiatedWebhookSource('manual')).toBe(true);
    expect(isUserInitiatedWebhookSource('Manual')).toBe(true);
    expect(isUserInitiatedWebhookSource('sparky')).toBe(true);
    expect(isUserInitiatedWebhookSource(undefined)).toBe(true);
    expect(isUserInitiatedWebhookSource('garmin')).toBe(false);
    expect(isUserInitiatedWebhookSource('health_connect')).toBe(false);
    expect(isUserInitiatedWebhookSource('apple_health')).toBe(false);
    expect(isUserInitiatedWebhookSource('healthkit')).toBe(false);
  });
});
