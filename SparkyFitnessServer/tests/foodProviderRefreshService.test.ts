import { vi, beforeEach, describe, expect, it } from 'vitest';
import externalProviderService from '../services/externalProviderService.js';
import { resolveFoodProviderSource } from '../services/foodProviderRefreshService.js';
import { log } from '../config/logging.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/externalProviderService.js', () => ({
  default: { getExternalDataProvidersForUser: vi.fn() },
}));
vi.mock('../services/foodProviderDetailService.js', () => ({
  fetchProviderFoodDetails: vi.fn(),
  enrichWithCustomNutrients: vi.fn(),
}));

const resolve = (food: {
  provider_type?: string | null;
  provider_external_id?: string | null;
}) =>
  resolveFoodProviderSource({
    credentialUserId: 'user-1',
    dataUserId: 'user-1',
    food,
  });

describe('resolveFoodProviderSource', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      externalProviderService.getExternalDataProvidersForUser
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', is_active: true },
    ]);
  });

  it('resolves the active provider row for the food type', async () => {
    await expect(
      resolve({ provider_type: 'usda', provider_external_id: 'ext-1' })
    ).resolves.toEqual({
      ok: true,
      providerType: 'usda',
      externalId: 'ext-1',
      providerId: 'prov-1',
    });
  });

  it('reports a food without a source', async () => {
    await expect(resolve({ provider_type: 'usda' })).resolves.toEqual({
      ok: false,
      reason: 'no_source',
    });
  });

  it('needs an active provider row for a non-public provider', async () => {
    vi.mocked(
      externalProviderService.getExternalDataProvidersForUser
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', is_active: false },
    ]);
    await expect(
      resolve({ provider_type: 'usda', provider_external_id: 'ext-1' })
    ).resolves.toEqual({ ok: false, reason: 'no_active_provider' });
  });

  it('needs no provider row for Open Food Facts', async () => {
    vi.mocked(
      externalProviderService.getExternalDataProvidersForUser
    ).mockResolvedValue([]);
    await expect(
      resolve({ provider_type: 'openfoodfacts', provider_external_id: '123' })
    ).resolves.toMatchObject({ ok: true, providerType: 'openfoodfacts' });
  });

  it('uses the first active match and warns when several match', async () => {
    vi.mocked(
      externalProviderService.getExternalDataProvidersForUser
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', is_active: true },
      { id: 'prov-2', provider_type: 'usda', is_active: true },
    ]);
    await expect(
      resolve({ provider_type: 'usda', provider_external_id: 'ext-1' })
    ).resolves.toMatchObject({ providerId: 'prov-1' });
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('Multiple active usda providers'),
      expect.any(Array)
    );
  });
});
