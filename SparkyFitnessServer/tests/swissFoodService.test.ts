import { vi, beforeEach, describe, expect, it } from 'vitest';
import {
  mapSwissFood,
  searchSwissFoods,
  getSwissFoodDetails,
  SwissFoodDetail,
} from '../integrations/swissfood/swissFoodService.js';

vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

// Mock global fetch
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('swissFoodService - mapSwissFood', () => {
  it('should map a Swiss Food Detail object with standard nutrients correctly', () => {
    const mockDetail: SwissFoodDetail = {
      id: 350031,
      name: 'Buttermilk',
      foodid: 529,
      values: [
        {
          value: 34,
          component: { code: 'ENERCC', name: 'Energy, kilocalories' },
          unit: { code: 'kcal' },
        },
        {
          value: 3.4,
          component: { code: 'PROT625', name: 'Protein' },
          unit: { code: 'g' },
        },
        {
          value: 4,
          component: { code: 'CHO', name: 'Carbohydrates, available' },
          unit: { code: 'g' },
        },
        {
          value: 0.5,
          component: { code: 'FAT', name: 'Fat, total' },
          unit: { code: 'g' },
        },
        {
          value: 0.3,
          component: { code: 'FASAT', name: 'Fatty acids, saturated' },
          unit: { code: 'g' },
        },
        {
          value: 4,
          component: { code: 'SUGAR', name: 'Sugars' },
          unit: { code: 'g' },
        },
        {
          value: 57,
          component: { code: 'NA', name: 'Sodium' },
          unit: { code: 'mg' },
        },
        {
          value: 90.6,
          component: { code: 'WATER', name: 'Water' },
          unit: { code: 'g' },
        },
      ],
    };

    const result = mapSwissFood(mockDetail);

    expect(result.name).toBe('Buttermilk');
    expect(result.brand).toBe('Swiss Food Composition Database');
    expect(result.provider_external_id).toBe('350031');
    expect(result.provider_type).toBe('swissfood');
    expect(result.is_custom).toBe(false);

    expect(result.default_variant.serving_size).toBe(100);
    expect(result.default_variant.serving_unit).toBe('g');
    expect(result.default_variant.calories).toBe(34);
    expect(result.default_variant.protein).toBe(3.4);
    expect(result.default_variant.carbs).toBe(4);
    expect(result.default_variant.fat).toBe(0.5);
    expect(result.default_variant.saturated_fat).toBe(0.3);
    expect(result.default_variant.sugars).toBe(4);
    expect(result.default_variant.sodium).toBe(57);
    expect(result.default_variant.water_ml).toBe(90.6);
  });

  it('stores available carbohydrate as total carbohydrate (#4721)', () => {
    const result = mapSwissFood({
      id: 1,
      name: 'Almond',
      foodid: 1,
      values: [
        {
          value: 7.8,
          component: { code: 'CHO', name: 'Carbohydrates, available' },
          unit: { code: 'g' },
        },
        {
          value: 10.6,
          component: { code: 'FIBT', name: 'Dietary fibres' },
          unit: { code: 'g' },
        },
      ],
    });
    expect(result.default_variant.carbs).toBe(18.4);
    expect(result.default_variant.dietary_fiber).toBe(10.6);
  });

  it('should map alcohol from the ALC component', () => {
    const mockDetail: SwissFoodDetail = {
      id: 350100,
      name: 'Beer',
      foodid: 600,
      values: [
        {
          value: 3.9,
          component: { code: 'ALC', name: 'Alcohol' },
          unit: { code: 'g' },
        },
      ],
    };

    const result = mapSwissFood(mockDetail);

    expect(result.default_variant.alcohol_g).toBe(3.9);
  });

  it('should list the standard field behind each label, whatever the language', () => {
    const mockDetail: SwissFoodDetail = {
      id: 350031,
      name: 'Buttermilch',
      foodid: 529,
      values: [
        {
          value: 34,
          component: { code: 'ENERCC', name: 'Energie, Kalorien' },
          unit: { code: 'kcal' },
        },
        {
          value: 90.6,
          component: { code: 'WATER', name: 'Wasser' },
          unit: { code: 'g' },
        },
        {
          value: 9,
          component: { code: 'VITARAE', name: 'Vitamin A RAE' },
          unit: { code: 'µg' },
        },
        {
          value: 10,
          component: { code: 'VITARE', name: 'Vitamin A RE' },
          unit: { code: 'µg' },
        },
        {
          value: 8,
          component: { code: 'RETOL', name: 'Retinol' },
          unit: { code: 'µg' },
        },
        {
          value: 0.1,
          component: { code: 'NACL', name: 'Salz (NaCl)' },
          unit: { code: 'g' },
        },
      ],
    };

    const result = mapSwissFood(mockDetail);

    // Only the component each standard column was filled from: RE and retinol
    // are not what vitamin_a holds, and salt has no standard column.
    expect(result.default_variant.provider_nutrient_standard).toEqual({
      'Energie, Kalorien': 'calories',
      Wasser: 'water_ml',
      'Vitamin A RAE': 'vitamin_a',
    });
  });

  it('should use 0 for a standard field the food has no value for', () => {
    const mockDetail: SwissFoodDetail = {
      id: 350200,
      name: 'Water, still',
      foodid: 700,
      values: [
        {
          value: 99.9,
          component: { code: 'WATER', name: 'Water' },
          unit: { code: 'g' },
        },
        {
          // Listed by the API, but without a number.
          value: null as unknown as number,
          component: { code: 'SUGAR', name: 'Sugars' },
          unit: { code: 'g' },
        },
        {
          // Only the fallback code for vitamin A is present.
          value: 2,
          component: { code: 'VITARE', name: 'Vitamin A RE' },
          unit: { code: 'µg' },
        },
      ],
    };

    const result = mapSwissFood(mockDetail);

    // ALC is missing entirely: 0, and no label to badge.
    expect(result.default_variant.alcohol_g).toBe(0);
    // SUGAR is listed without a value: 0, still badged as the sugars field.
    expect(result.default_variant.sugars).toBe(0);
    expect(result.default_variant.vitamin_a).toBe(2);
    expect(result.default_variant.provider_nutrient_standard).toEqual({
      Water: 'water_ml',
      Sugars: 'sugars',
      'Vitamin A RE': 'vitamin_a',
    });
  });

  it('should handle empty or missing values gracefully', () => {
    const mockDetail: SwissFoodDetail = {
      id: 12345,
      name: 'Empty Food',
      foodid: 999,
      values: [],
    };

    const result = mapSwissFood(mockDetail);

    expect(result.name).toBe('Empty Food');
    expect(result.default_variant.calories).toBe(0);
    expect(result.default_variant.protein).toBe(0);
    expect(result.default_variant.carbs).toBe(0);
    expect(result.default_variant.fat).toBe(0);
  });
});

describe('swissFoodService - searchSwissFoods', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('should fetch and map search results correctly', async () => {
    const mockSearchResponse = [
      {
        id: 350031,
        foodName: 'Buttermilk',
        generic: true,
        categoryNames: 'Milk and yoghurt beverages',
        foodid: 529,
      },
    ];

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockSearchResponse,
    });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        id: 350031,
        name: 'Buttermilk',
        foodid: 529,
        values: [
          {
            value: 34,
            component: { code: 'ENERCC', name: 'Energy, kilocalories' },
            unit: { code: 'kcal' },
          },
        ],
      }),
    });

    const result = await searchSwissFoods('milk', 1, 20, 'en');

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('foods?search=milk&limit=20&offset=0&lang=en'),
      expect.any(Object)
    );

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('food/350031?lang=en'),
      expect.any(Object)
    );

    expect(result.foods).toHaveLength(1);
    expect(result.foods[0].name).toBe('Buttermilk');
    expect(result.foods[0].provider_external_id).toBe('350031');
    expect(result.foods[0].provider_type).toBe('swissfood');
    expect(result.foods[0].default_variant.calories).toBe(34);
    expect(result.pagination.hasMore).toBe(false);
  });

  it('should fallback to default zero nutrients if detail fetch fails during search', async () => {
    const mockSearchResponse = [
      {
        id: 350031,
        foodName: 'Buttermilk',
        generic: true,
        categoryNames: 'Milk and yoghurt beverages',
        foodid: 529,
      },
    ];

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockSearchResponse,
    });

    mockFetch.mockRejectedValueOnce(new Error('Detail fetch failed'));

    const result = await searchSwissFoods('milk', 1, 20, 'en');

    expect(result.foods).toHaveLength(1);
    expect(result.foods[0].name).toBe('Buttermilk');
    expect(result.foods[0].default_variant.calories).toBe(0);
  });

  it('should fallback to en when query language is unsupported', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => [],
    });

    await searchSwissFoods('milk', 1, 20, 'es');

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('lang=en'),
      expect.any(Object)
    );
  });

  it('does not echo the upstream response body on error', async () => {
    // A user-pointed base_url could reflect an internal service's body back to
    // the caller; the error must carry only the status, never the body.
    const textSpy = vi.fn().mockResolvedValue('INTERNAL SECRET BODY');
    mockFetch.mockResolvedValueOnce({ ok: false, status: 500, text: textSpy });

    await expect(searchSwissFoods('milk', 1, 20, 'en')).rejects.toThrow(
      'Swiss Food API returned status 500'
    );
    expect(textSpy).not.toHaveBeenCalled();
  });
});

describe('swissFoodService - getSwissFoodDetails', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('should fetch and map food details correctly', async () => {
    const mockDetailResponse = {
      id: 350031,
      name: 'Buttermilk',
      foodid: 529,
      values: [
        {
          value: 34,
          component: { code: 'ENERCC', name: 'Energy, kilocalories' },
          unit: { code: 'kcal' },
        },
      ],
    };

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockDetailResponse,
    });

    const result = await getSwissFoodDetails('350031', 'en');

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('food/350031?lang=en'),
      expect.any(Object)
    );

    expect(result.name).toBe('Buttermilk');
    expect(result.default_variant.calories).toBe(34);
  });

  it('should fallback to en details when language is unsupported', async () => {
    const mockDetailResponse = {
      id: 350031,
      name: 'Buttermilk',
      foodid: 529,
      values: [],
    };

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockDetailResponse,
    });

    await getSwissFoodDetails('350031', 'ru');

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('food/350031?lang=en'),
      expect.any(Object)
    );
  });
});
