import { beforeEach, describe, expect, it, vi } from 'vitest';
import externalProviderRepository from '../models/externalProviderRepository.js';
import preferenceService from '../services/preferenceService.js';
import { resolveFoodProviderOrder } from '../services/foodProviderLookupService.js';

vi.mock('../models/externalProviderRepository.js', () => ({
  default: { getActiveProvidersByTypes: vi.fn() },
}));
vi.mock('../services/preferenceService.js', () => ({
  default: { getUserPreferences: vi.fn() },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/externalFoodSearchService.js', () => ({
  searchProviderFoods: vi.fn(),
}));

const USER = 'user-1';
const ACTIVE = [
  { id: 'custom-1', provider_type: 'custom', provider_name: 'Instance DB' },
  { id: 'off-1', provider_type: 'openfoodfacts', provider_name: 'OFF' },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(
    externalProviderRepository.getActiveProvidersByTypes
  ).mockResolvedValue(ACTIVE as never);
  vi.mocked(preferenceService.getUserPreferences).mockResolvedValue(
    {} as never
  );
});

describe('resolveFoodProviderOrder custom provider opt-in', () => {
  it('does not send automatic lookups to an instance custom source by default', async () => {
    const targets = await resolveFoodProviderOrder(USER);
    expect(targets.map((t) => t.provider_type)).toEqual(['openfoodfacts']);
  });

  it('includes the custom source when the user chose it as default', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      default_food_data_provider_id: 'custom-1',
    } as never);
    const targets = await resolveFoodProviderOrder(USER);
    expect(targets.map((t) => t.id ?? t.provider_type)).toEqual([
      'custom-1',
      'off-1',
    ]);
  });

  it('still allows an explicit custom provider search', async () => {
    const targets = await resolveFoodProviderOrder(USER, 'custom');
    expect(targets.map((t) => t.id)).toEqual(['custom-1']);
  });
});
