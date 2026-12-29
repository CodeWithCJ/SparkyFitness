import {
  FOOD_PROVIDER_TYPES,
  getProviderDisplayName,
} from '@/utils/foodProviderLabels';
import { FOOD_PROVIDER_REGISTRY } from '@workspace/shared';

describe('getProviderDisplayName', () => {
  it.each<[string, string]>([
    ['openfoodfacts', 'Open Food Facts'],
    ['usda', 'USDA'],
    ['fatsecret', 'FatSecret'],
    ['mealie', 'Mealie'],
    ['tandoor', 'Tandoor'],
    ['yazio', 'Yazio'],
    ['norish', 'Norish'],
    ['swissfood', 'SwissFood'],
    ['canadian-nutrient-file', 'Canadian Nutrient File'],
    ['livsmedelsverket', 'Swedish Food Agency (Livsmedelsverket)'],
    ['bls', 'German Nutrient Database (BLS)'],
    ['fineli', 'Fineli'],
    ['matvaretabellen', 'Matvaretabellen'],
    ['cooktool', 'CookTool'],
    ['nutrientgraph', 'NutrientGraph'],
    ['food-info', 'Food Info'],
    ['nutritionix', 'Nutritionix'],
  ])('maps %s to %s', (providerType: string, expected: string) => {
    expect(getProviderDisplayName(providerType)).toBe(expected);
  });

  it('labels null as Manual', () => {
    expect(getProviderDisplayName(null)).toBe('Manual');
  });

  it('labels undefined as Manual', () => {
    expect(getProviderDisplayName()).toBe('Manual');
  });

  it('passes through unknown provider types verbatim', () => {
    expect(getProviderDisplayName('mystery')).toBe('mystery');
  });
});

describe('FOOD_PROVIDER_TYPES', () => {
  it('covers the active backend providers without legacy nutritionix', () => {
    expect(FOOD_PROVIDER_TYPES).toHaveLength(22);
    expect(FOOD_PROVIDER_TYPES).not.toContain('nutritionix');
    expect(FOOD_PROVIDER_TYPES).toContain('openfoodfacts');
    expect(FOOD_PROVIDER_TYPES).toContain('opennutrition');
    expect(FOOD_PROVIDER_TYPES).toContain('usda');
    expect(FOOD_PROVIDER_TYPES).toContain('canadian-nutrient-file');
    expect(FOOD_PROVIDER_TYPES).toContain('livsmedelsverket');
    expect(FOOD_PROVIDER_TYPES).toContain('bls');
    expect(FOOD_PROVIDER_TYPES).toContain('fineli');
    expect(FOOD_PROVIDER_TYPES).toContain('matvaretabellen');
    expect(FOOD_PROVIDER_TYPES).toContain('cofid');
    expect(FOOD_PROVIDER_TYPES).toContain('frida');
    expect(FOOD_PROVIDER_TYPES).toContain('ausnut');
    expect(FOOD_PROVIDER_TYPES).toContain('ciqual');
    expect(FOOD_PROVIDER_TYPES).toContain('cooktool');
    expect(FOOD_PROVIDER_TYPES).toContain('nutrientgraph');
    expect(FOOD_PROVIDER_TYPES).toContain('food-info');
    expect(FOOD_PROVIDER_TYPES).toContain('custom');
  });

  it("registers 'bls' with its full name as the shortName", () => {
    expect(FOOD_PROVIDER_TYPES).toContain('bls');
    expect(FOOD_PROVIDER_REGISTRY.bls.shortName).toBe(
      'German Nutrient Database (BLS)'
    );
    expect(getProviderDisplayName('bls')).toBe(
      FOOD_PROVIDER_REGISTRY.bls.shortName
    );
  });
});
