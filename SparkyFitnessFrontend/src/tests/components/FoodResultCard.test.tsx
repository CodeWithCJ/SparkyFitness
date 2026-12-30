import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';
import FoodResultCard from '@/components/FoodSearch/FoodResultCard';
import type { Food } from '@/types/food';

jest.mock('@/components/FoodSearch/NutrientGrid', () => ({
  NutrientGrid: () => <div data-testid="nutrient-grid" />,
}));

jest.mock('@/hooks/useAllergenPreferences', () => ({
  useAllergenPreferences: () => ({ data: [] }),
}));

// FoodHealthBadges reads the front-of-pack region; the badge itself has its own suite.
jest.mock('@/contexts/PreferencesContext', () => ({
  ...jest.requireActual('@/contexts/PreferencesContext'),
  usePreferences: () => ({ frontOfPackRegion: 'none' }),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ isShown: () => true }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'user-1',
  }),
}));

jest.mock('@/api/Foods/foodService', () => ({
  getFoodDetailsV2: jest.fn(),
  searchFoodsV2: jest.fn(),
}));

jest.mock('@/api/Foods/enhancedCustomFoodFormService', () => ({
  loadFoodVariants: jest.fn().mockResolvedValue([]),
  saveFood: jest.fn(),
  createFoodVariant: jest.fn(),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const renderCard = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui}
    </QueryClientProvider>
  );

const nutrientConfig = {
  visibleNutrients: ['calories'],
  energyUnit: 'kcal' as const,
  convertEnergy: (value: number) => value,
  getEnergyUnitString: (unit: 'kcal' | 'kJ') => unit,
  customNutrients: [],
};

const createFood = (overrides: Partial<Food> = {}): Food => ({
  id: 'food-1',
  name: 'Greek Yogurt',
  is_custom: true,
  user_id: 'user-1',
  default_variant: {
    id: 'variant-1',
    serving_size: 1,
    serving_unit: 'cup',
    calories: 120,
    protein: 10,
    carbs: 8,
    fat: 4,
    source: 'ai_estimate',
    ai_confidence: 'high',
  },
  ...overrides,
});

describe('FoodResultCard', () => {
  it('renders the AI badge when the default variant is AI-estimated', () => {
    renderCard(
      <FoodResultCard
        item={createFood()}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    expect(screen.getByText(/AI Good estimate/i)).toBeInTheDocument();
  });

  it('does not render the AI badge for manual default variants', () => {
    renderCard(
      <FoodResultCard
        item={createFood({
          default_variant: {
            id: 'variant-1',
            serving_size: 1,
            serving_unit: 'cup',
            calories: 120,
            protein: 10,
            carbs: 8,
            fat: 4,
            source: 'manual',
            ai_confidence: null,
          },
        })}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    expect(screen.queryByText(/AI /i)).not.toBeInTheDocument();
  });

  it('renders the provider verified badge for verified foods', () => {
    renderCard(
      <FoodResultCard
        item={createFood({
          provider_type: 'yazio',
          provider_external_id: 'yazio-pretzel-1',
          provider_verified: true,
        })}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    const badge = screen.getByTestId('provider-verified-badge');
    expect(badge).toHaveAccessibleName('Verified food');
    expect(badge).not.toHaveTextContent(/Verified/i);
    expect(badge.querySelector('svg')).toBeInTheDocument();
  });

  it('renders provider serving descriptions with gram amounts', () => {
    renderCard(
      <FoodResultCard
        item={createFood({
          default_variant: {
            id: 'variant-1',
            serving_size: 1,
            serving_unit: 'whole',
            serving_description: '1 whole (20 g)',
            calories: 50,
            protein: 1,
            carbs: 10,
            fat: 1,
          },
        })}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    expect(screen.getByText('Per 1 whole (20 g)')).toBeInTheDocument();
  });

  it('lists the other units a provider result offers', () => {
    renderCard(
      <FoodResultCard
        item={createFood({
          default_variant: {
            id: 'g100',
            serving_size: 100,
            serving_unit: 'g',
            calories: 157,
            protein: 5.8,
            carbs: 30.7,
            fat: 0.9,
          },
          variants: [
            {
              id: 'g100',
              serving_size: 100,
              serving_unit: 'g',
              calories: 157,
              protein: 5.8,
              carbs: 30.7,
              fat: 0.9,
            },
            {
              id: 'cup',
              serving_size: 1,
              serving_unit: 'cup, cooked',
              calories: 221,
              protein: 8.1,
              carbs: 43.2,
              fat: 1.3,
            },
            {
              id: 'unnamed',
              serving_size: 1,
              serving_unit: 'quantity not specified',
              calories: 157,
              protein: 5.8,
              carbs: 30.7,
              fat: 0.9,
            },
            {
              id: 'oz',
              serving_size: 1,
              serving_unit: 'oz, dry, yields',
              calories: 45,
              protein: 1.6,
              carbs: 8.7,
              fat: 0.3,
            },
          ],
        })}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    expect(
      screen.getByText('Other units: 1 cup, cooked · 1 oz, dry, yields')
    ).toBeInTheDocument();
    expect(screen.getByText('Per 100 g')).toBeInTheDocument();
  });

  it('shows the units an online result already carries and asks for no details', async () => {
    const { getFoodDetailsV2 } = jest.requireMock('@/api/Foods/foodService');
    getFoodDetailsV2.mockClear();
    const base = {
      serving_size: 100,
      serving_unit: 'g',
      calories: 157,
      protein: 5.8,
      carbs: 30.7,
      fat: 0.9,
    };

    renderCard(
      <FoodResultCard
        item={createFood({
          provider_type: 'usda',
          provider_external_id: '168928',
          is_custom: false,
          default_variant: base,
          variants: [
            base,
            { ...base, serving_size: 1, serving_unit: 'cup, cooked' },
            { ...base, serving_size: 1, serving_unit: 'oz, dry, yields' },
          ],
        })}
        isOnline={true}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    expect(
      screen.getByText('Other units: 1 cup, cooked · 1 oz, dry, yields')
    ).toBeInTheDocument();
    // A details call per row would spend the server's shared Open Food Facts
    // product read, so an online row must not make one.
    expect(getFoodDetailsV2).not.toHaveBeenCalled();
  });

  it('lists the other units of a local food from its saved variants', async () => {
    const { loadFoodVariants } = jest.requireMock(
      '@/api/Foods/enhancedCustomFoodFormService'
    );
    const base = {
      serving_size: 100,
      serving_unit: 'g',
      calories: 157,
      protein: 5.8,
      carbs: 30.7,
      fat: 0.9,
    };
    loadFoodVariants.mockResolvedValue([
      base,
      { ...base, serving_size: 1, serving_unit: 'cup, cooked' },
      { ...base, serving_size: 1, serving_unit: 'slice (30 g)' },
    ]);

    renderCard(
      <FoodResultCard
        item={createFood({ default_variant: base })}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    await waitFor(
      () =>
        expect(
          screen.getByText('Other units: 1 cup, cooked · 1 slice (30 g)')
        ).toBeInTheDocument(),
      { timeout: 3000 }
    );
  });

  it('shows no other units when the food has only its default serving', () => {
    renderCard(
      <FoodResultCard
        item={createFood()}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    expect(screen.queryByText(/Other units/i)).not.toBeInTheDocument();
  });

  it('renders Private badge for meals owned by active user', () => {
    renderCard(
      <FoodResultCard
        item={{
          id: 'meal-1',
          user_id: 'user-1',
          name: 'My Meal',
          is_public: false,
        }}
        isMeal={true}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );
    expect(screen.getByText(/Private/i)).toBeInTheDocument();
  });

  it('renders Public badge for meals marked is_public', () => {
    renderCard(
      <FoodResultCard
        item={{
          id: 'meal-1',
          user_id: 'user-1',
          name: 'Some Meal',
          is_public: true,
        }}
        isMeal={true}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );
    expect(screen.getByText(/Public/i)).toBeInTheDocument();
  });

  it('renders the row star only when isFavorite is set', () => {
    renderCard(
      <FoodResultCard
        item={createFood()}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );
    expect(screen.queryByLabelText('Favorite')).not.toBeInTheDocument();

    renderCard(
      <FoodResultCard
        item={createFood()}
        isFavorite
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );
    expect(screen.getByLabelText('Favorite')).toBeInTheDocument();
  });

  it('renders Family badge for meals owned by other user', () => {
    renderCard(
      <FoodResultCard
        item={{
          id: 'meal-1',
          user_id: 'user-2',
          name: 'Some Meal',
          is_public: false,
        }}
        isMeal={true}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );
    expect(screen.getByText(/Family/i)).toBeInTheDocument();
  });

  describe('summary foods with partial or missing nutrition', () => {
    it('shows real calories and "Tap for full nutrition" when has_core_nutrition is false but has_calories is true', () => {
      renderCard(
        <FoodResultCard
          item={createFood({
            has_core_nutrition: false,
            has_calories: true,
            default_variant: {
              id: 'v1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 0,
              carbs: 0,
              fat: 0,
            },
          })}
          nutrientConfig={nutrientConfig}
          onCardClick={jest.fn()}
        />
      );
      expect(screen.getByText(/120 kcal/i)).toBeInTheDocument();
      expect(screen.getByText(/Tap for full nutrition/i)).toBeInTheDocument();
      expect(screen.queryByTestId('nutrient-grid')).not.toBeInTheDocument();
    });

    it('shows "Tap for nutrition" and no fake 0 kcal when both flags are false', () => {
      renderCard(
        <FoodResultCard
          item={createFood({
            has_core_nutrition: false,
            has_calories: false,
            default_variant: {
              id: 'v1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 0,
              protein: 0,
              carbs: 0,
              fat: 0,
            },
          })}
          nutrientConfig={nutrientConfig}
          onCardClick={jest.fn()}
        />
      );
      expect(screen.getByText(/Tap for nutrition/i)).toBeInTheDocument();
      expect(screen.queryByText(/0 kcal/i)).not.toBeInTheDocument();
      expect(screen.queryByTestId('nutrient-grid')).not.toBeInTheDocument();
    });

    it('renders normal nutrient grid when flags are undefined (legacy behavior)', () => {
      renderCard(
        <FoodResultCard
          item={createFood({
            has_core_nutrition: undefined,
            has_calories: undefined,
          })}
          nutrientConfig={nutrientConfig}
          onCardClick={jest.fn()}
        />
      );
      expect(screen.getByTestId('nutrient-grid')).toBeInTheDocument();
    });
  });

  describe('provider credit (#4628)', () => {
    const credit = { name: 'Nutrition data by Food Info' };

    it.each([
      ['a search result', true],
      ['a saved food', false],
    ])('links the credit on %s without selecting it', (_name, isOnline) => {
      const onCardClick = jest.fn();
      renderCard(
        <FoodResultCard
          item={createFood({ provider_type: 'food-info' })}
          isOnline={isOnline}
          providerLabel="My renamed provider"
          nutrientConfig={nutrientConfig}
          onCardClick={onCardClick}
        />
      );

      const link = screen.getByRole('link', credit);
      expect(link).toHaveAttribute(
        'href',
        'https://food-info.org/?utm_source=api-credit'
      );
      fireEvent.click(link);
      expect(onCardClick).not.toHaveBeenCalled();
    });

    it('shows no credit for other providers', () => {
      renderCard(
        <FoodResultCard
          item={createFood({ provider_type: 'usda' })}
          isOnline
          nutrientConfig={nutrientConfig}
        />
      );
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });
});
