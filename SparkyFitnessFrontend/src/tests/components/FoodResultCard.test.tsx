import { render, screen } from '@testing-library/react';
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

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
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
    render(
      <FoodResultCard
        item={createFood()}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );

    expect(screen.getByText(/AI Good estimate/i)).toBeInTheDocument();
  });

  it('does not render the AI badge for manual default variants', () => {
    render(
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
    render(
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
    render(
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

  it('renders Private badge for meals owned by active user', () => {
    render(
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
    render(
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
    const { rerender } = render(
      <FoodResultCard
        item={createFood()}
        nutrientConfig={nutrientConfig}
        onCardClick={jest.fn()}
      />
    );
    expect(screen.queryByLabelText('Favorite')).not.toBeInTheDocument();

    rerender(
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
    render(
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
      render(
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
      render(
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
      render(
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
});
