import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): no type declarations shipped for supertest
import request from 'supertest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import foodIntegrationRoutes from '../routes/foodIntegrationRoutes.js';
import foodService from '../services/foodService.js';
import externalProviderService from '../services/externalProviderService.js';
import { resolveProviderCredentials } from '../services/externalFoodSearchService.js';
import { getCanadianNutrientFoodDetails } from '../integrations/cnf/cnfService.js';
import { getLivsmedelsverketFoodDetails } from '../integrations/livsmedelsverket/livsmedelsverketService.js';
import { getSwissFoodDetails } from '../integrations/swissfood/swissFoodService.js';
import { persistOAuthState } from '../utils/oauthState.js';
import {
  authorizeErrorStatus,
  ProviderNotConfiguredError,
} from '../utils/errors.js';
import errorHandler from '../middleware/errorHandler.js';

const guardedFetch = vi.hoisted(() => vi.fn());
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'user-1';
    req.authenticatedUserId = 'user-1';
    next();
  },
  isAdmin: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/foodService.js', () => ({
  default: { getFoodDataProviderDetails: vi.fn() },
}));
vi.mock('../services/externalProviderService.js', () => ({
  default: { getExternalDataProviderDetails: vi.fn() },
}));
vi.mock('../utils/outboundUrlPolicy.js', async (original) => ({
  ...(await original<typeof import('../utils/outboundUrlPolicy.js')>()),
  createGuardedFetch: () => guardedFetch,
}));

const app = express();
app.use('/foods', foodIntegrationRoutes);
app.use(errorHandler);

const completeRow = {
  is_active: true,
  app_id: 'id',
  app_key: 'key',
  base_url: 'https://food.example.com',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('x-provider-id of another provider', () => {
  it.each(['fatsecret', 'mealie', 'tandoor', 'norish', 'usda'])(
    'answers 400 on the %s routes',
    async (provider) => {
      vi.mocked(foodService.getFoodDataProviderDetails).mockResolvedValue({
        ...completeRow,
        provider_type: 'openfoodfacts',
      } as never);
      const res = await request(app)
        .get(`/foods/${provider}/search?query=egg`)
        .set('x-provider-id', 'provider-1');
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/check provider configuration/);
    }
  );

  it('is refused by the v2 credential lookup', async () => {
    const stored = vi.mocked(
      externalProviderService.getExternalDataProviderDetails
    );
    stored.mockResolvedValue({
      ...completeRow,
      provider_type: 'openfoodfacts',
    } as never);
    await expect(
      resolveProviderCredentials('user-1', 'provider-1', 'mealie')
    ).rejects.toMatchObject({ status: 400 });

    stored.mockResolvedValue({
      ...completeRow,
      provider_type: 'mealie',
    } as never);
    await expect(
      resolveProviderCredentials('user-1', 'provider-1', 'mealie')
    ).resolves.toMatchObject({ app_key: 'key' });
  });
});

describe('food details', () => {
  it('reject an id of the wrong format before any request', async () => {
    for (const details of [
      getCanadianNutrientFoodDetails,
      getLivsmedelsverketFoodDetails,
    ]) {
      await expect(details('abc')).rejects.toMatchObject({
        name: 'ValidationError',
      });
    }
    expect(guardedFetch).not.toHaveBeenCalled();
  });

  it.each([
    [404, 404],
    [500, 502],
    [401, 502],
  ])('map an upstream %i to %i', async (upstream, status) => {
    guardedFetch.mockImplementation(
      async () => new Response('', { status: upstream })
    );
    for (const details of [
      getSwissFoodDetails,
      getLivsmedelsverketFoodDetails,
    ]) {
      await expect(details('123')).rejects.toMatchObject({ status });
    }
  });
});

describe('authorize errors', () => {
  it('report missing client credentials as a configuration problem', async () => {
    const error = await persistOAuthState(
      { query: vi.fn().mockResolvedValue({ rows: [] }) } as never,
      { userId: 'user-1', providerType: 'fitbit' }
    ).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ProviderNotConfiguredError);
    expect(authorizeErrorStatus(error)).toBe(400);
  });

  it('keep 500 for an upstream error that carries a status', () => {
    const upstream = Object.assign(new Error('Unauthorized'), { status: 401 });
    expect(authorizeErrorStatus(upstream)).toBe(500);
  });
});
