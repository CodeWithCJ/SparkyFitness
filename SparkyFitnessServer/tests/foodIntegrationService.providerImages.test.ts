import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  mealie: {
    searchRecipes: vi.fn(),
    getRecipeDetails: vi.fn(),
    mapMealieRecipeToSparkyFood: vi.fn(),
  },
  tandoor: {
    searchRecipesPaginated: vi.fn(),
    getRecipeDetails: vi.fn(),
    mapTandoorRecipeToSparkyFood: vi.fn(),
  },
  norish: {
    searchRecipesPaginated: vi.fn(),
    getRecipeDetails: vi.fn(),
    mapNorishRecipeToSparkyFood: vi.fn(),
  },
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/foodProviderPolicy.js', () => ({
  foodProviderPolicyFor: vi.fn().mockResolvedValue({
    allowPrivateNetwork: true,
    reason: 'admin',
  }),
}));
vi.mock('../integrations/fatsecret/fatsecretService.js', () => ({
  getFatSecretAccessToken: vi.fn(),
  assertNoFatSecretApiError: vi.fn(),
  foodNutrientCache: new Map(),
  CACHE_DURATION_MS: 1,
  FATSECRET_API_BASE_URL: 'https://fatsecret.test',
}));
vi.mock('../integrations/mealie/mealieService.js', () => ({
  default: vi.fn(function () {
    return m.mealie;
  }),
}));
vi.mock('../integrations/tandoor/tandoorService.js', () => ({
  default: vi.fn(function () {
    return m.tandoor;
  }),
}));
vi.mock('../integrations/norish/norishService.js', () => ({
  default: vi.fn(function () {
    return m.norish;
  }),
}));

const service = (await import('../services/foodIntegrationService.js')).default;
const { signProviderImageSrc } =
  await import('../utils/foodProviderImageSignature.js');

const PROVIDER = '11111111-1111-4111-8111-111111111111';
const path = (src: string, origin: string) =>
  `/api/v2/food-provider-images/${PROVIDER}?src=${encodeURIComponent(src)}&sig=${signProviderImageSrc(PROVIDER, origin, src)}`;
const pagination = { page: 1, pageSize: 10, totalCount: 1, hasMore: false };
const variant = { serving_size: 1, serving_unit: 'serving' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Mealie pictures', () => {
  const food = {
    name: 'Soup',
    image_url:
      'https://mealie.lan/api/media/recipes/1/images/min-original.webp',
    image_source_url:
      'https://mealie.lan/api/media/recipes/1/images/original.webp',
  };

  beforeEach(() => {
    m.mealie.searchRecipes.mockResolvedValue({
      items: [{ slug: 'soup' }],
      pagination,
    });
    m.mealie.getRecipeDetails.mockResolvedValue({ slug: 'soup' });
    m.mealie.mapMealieRecipeToSparkyFood.mockReturnValue({ food, variant });
  });

  it('routes both sizes through the server in search results', async () => {
    const { items } = await service.searchMealieFoods(
      'soup',
      'https://mealie.lan',
      'key',
      'user-1',
      PROVIDER
    );
    expect(items[0].image_url).toBe(
      path(
        '/api/media/recipes/1/images/min-original.webp',
        'https://mealie.lan'
      )
    );
    expect(items[0].image_source_url).toBe(
      path('/api/media/recipes/1/images/original.webp', 'https://mealie.lan')
    );
  });

  it('routes both sizes through the server in details', async () => {
    const result = await service.getMealieFoodDetails(
      'soup',
      'https://mealie.lan',
      'key',
      'user-1',
      PROVIDER
    );
    expect(result?.food.image_source_url).toBe(
      path('/api/media/recipes/1/images/original.webp', 'https://mealie.lan')
    );
    expect(result?.variant).toBe(variant);
  });

  it('leaves the URLs alone when the provider is unknown or another host serves them', async () => {
    const noProvider = await service.getMealieFoodDetails(
      'soup',
      'https://mealie.lan',
      'key',
      'user-1',
      undefined
    );
    expect(noProvider?.food.image_url).toBe(food.image_url);
    const otherHost = await service.getMealieFoodDetails(
      'soup',
      'https://other.example.com',
      'key',
      'user-1',
      PROVIDER
    );
    expect(otherHost?.food.image_url).toBe(food.image_url);
  });
});

describe('Tandoor pictures', () => {
  it('routes a same-origin picture and keeps a CDN picture', async () => {
    m.tandoor.searchRecipesPaginated.mockResolvedValue({
      items: [{ id: 1 }, { id: 2 }],
      pagination,
    });
    m.tandoor.getRecipeDetails.mockResolvedValue({ id: 1 });
    m.tandoor.mapTandoorRecipeToSparkyFood
      .mockReturnValueOnce({
        food: { image_url: 'https://tandoor.lan/media/recipes/a.jpg' },
        variant,
      })
      .mockReturnValueOnce({
        food: { image_url: 'https://s3.example.com/a.jpg' },
        variant,
      });
    const { items } = await service.searchTandoorFoods(
      'q',
      'https://tandoor.lan',
      'key',
      'user-1',
      PROVIDER
    );
    expect(items[0].image_url).toBe(
      path('/media/recipes/a.jpg', 'https://tandoor.lan')
    );
    expect(items[1].image_url).toBe('https://s3.example.com/a.jpg');

    m.tandoor.mapTandoorRecipeToSparkyFood.mockReturnValue({
      food: { image_url: 'http://tandoor.lan:9090/media/b.jpg' },
      variant,
    });
    const detail = await service.getTandoorFoodDetails(
      '1',
      'tandoor.lan:8080',
      'key',
      'user-1',
      PROVIDER
    );
    expect(detail?.food.image_url).toBe('http://tandoor.lan:9090/media/b.jpg');
  });
});

describe('Norish pictures', () => {
  it('routes a picture on the instance origin and keeps a missing one null', async () => {
    m.norish.searchRecipesPaginated.mockResolvedValue({
      items: [{ id: 'a' }, { id: 'b' }],
      pagination,
    });
    m.norish.getRecipeDetails.mockResolvedValue({ id: 'a' });
    m.norish.mapNorishRecipeToSparkyFood
      .mockReturnValueOnce({
        food: { image_url: 'https://norish.lan/media/a.jpg' },
        variant,
      })
      .mockReturnValueOnce({ food: { image_url: null }, variant });
    const { items } = await service.searchNorishFoods(
      'q',
      'https://norish.lan/api/v1',
      'key',
      'user-1',
      PROVIDER
    );
    expect(items[0].image_url).toBe(path('/media/a.jpg', 'https://norish.lan'));
    expect(items[1].image_url).toBeNull();
  });
});
