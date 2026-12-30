import React from 'react';
import { mockWindowSize } from '../../helpers/mockWindowSize';
import { Linking, TouchableOpacity } from 'react-native';
import {
  fireEvent,
  render as rtlRender,
  screen,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OnlineResultRow } from '../../../src/components/foodSearch/FoodSearchResultRow';
import type { ExternalFoodItem } from '../../../src/types/externalFoods';

// The row reads the food's other units from the provider after it settles;
// this suite is about the nutrients line, so no request is made.
jest.mock('../../../src/services/api/externalFoodSearchApi', () => ({
  fetchExternalFoodDetails: jest.fn().mockResolvedValue({ variants: [] }),
}));

const render = (ui: React.ReactElement) =>
  rtlRender(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false, gcTime: Infinity } },
        })
      }
    >
      {ui}
    </QueryClientProvider>
  );

jest.mock('../../../src/components/FoodThumbnail', () => () => null);
jest.mock('../../../src/components/AllergenBadges', () => () => null);
jest.mock('../../../src/components/FoodImageSourceProvider', () => ({
  useFoodImageSourceContext: () => () => undefined,
}));
jest.mock('../../../src/components/LightboxProvider', () => ({
  useOpenLightbox: () => jest.fn(),
}));
jest.mock('../../../src/hooks/useEnergyUnit', () => ({
  useEnergyUnit: () => 'kcal',
}));

const createExternalFood = (
  overrides: Partial<ExternalFoodItem> = {}
): ExternalFoodItem => ({
  id: 'ext-1',
  name: 'Banana',
  brand: null,
  calories: 89,
  protein: 1.1,
  carbs: 22.8,
  fat: 0.3,
  serving_size: 100,
  serving_unit: 'g',
  ...overrides,
});

describe('OnlineResultRow', () => {
  it.each([
    [360, 1, false],
    [360, 1.15, false],
    [360, 1.6, true],
    [360, 3.571, true],
    [1024, 2.6, false],
    [1024, 3.2, true],
  ])(
    'keeps provider results legible and selectable at %i dp / %fx',
    (width, fontScale, stacked) => {
      const dimensions = mockWindowSize(width, fontScale);
      try {
        const onSelect = jest.fn();
        const item = createExternalFood({ brand: 'Example brand' });
        render(
          <OnlineResultRow
            item={item}
            badge="Example provider"
            providerId="example"
            accentColor="#007AFF"
            loadingFoodId={null}
            getProviderColor={() => '#007AFF'}
            onSelect={onSelect}
          />
        );
        expect(
          screen.root.findByType(TouchableOpacity).props.style
        ).toMatchObject({ flexDirection: stacked ? 'column' : 'row' });
        fireEvent.press(screen.getByText('89 kcal'));
        expect(onSelect).toHaveBeenCalledWith(item, 'example');
      } finally {
        dimensions.mockRestore();
      }
    }
  );

  it('responds to narrower and wider rows inside the tablet column', () => {
    const dimensions = mockWindowSize(1024, 2.6);
    try {
      render(
        <OnlineResultRow
          item={createExternalFood()}
          accentColor="#007AFF"
          loadingFoodId={null}
          getProviderColor={() => '#007AFF'}
          onSelect={jest.fn()}
        />
      );
      const row = screen.root.findByType(TouchableOpacity);
      fireEvent(screen.root, 'layout', {
        nativeEvent: { layout: { width: 688 } },
      });
      expect(row.props.style).toMatchObject({ flexDirection: 'column' });
      fireEvent(screen.root, 'layout', {
        nativeEvent: { layout: { width: 720 } },
      });
      expect(row.props.style).toMatchObject({ flexDirection: 'row' });
    } finally {
      dimensions.mockRestore();
    }
  });

  it('renders calories and "Tap for full nutrition" when has_core_nutrition is false but has_calories is true', () => {
    render(
      <OnlineResultRow
        item={createExternalFood({
          calories: 120,
          protein: 0,
          carbs: 0,
          fat: 0,
          has_core_nutrition: false,
          has_calories: true,
        })}
        accentColor="#007AFF"
        loadingFoodId={null}
        getProviderColor={() => '#007AFF'}
        onSelect={jest.fn()}
        showMacros={true}
      />
    );

    expect(screen.getByText('120 kcal')).toBeTruthy();
    expect(screen.getByText('Tap for full nutrition')).toBeTruthy();
    expect(screen.queryByText(/Protein/i)).toBeNull();
  });

  it('renders "Tap for nutrition" and no fake "0 kcal" when both flags are false', () => {
    render(
      <OnlineResultRow
        item={createExternalFood({
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0,
          has_core_nutrition: false,
          has_calories: false,
        })}
        accentColor="#007AFF"
        loadingFoodId={null}
        getProviderColor={() => '#007AFF'}
        onSelect={jest.fn()}
        showMacros={true}
      />
    );

    expect(screen.getByText('Tap for nutrition')).toBeTruthy();
    expect(screen.queryByText('0 kcal')).toBeNull();
    expect(screen.queryByText(/Protein/i)).toBeNull();
  });

  it('renders standard macros and calories when flags are undefined (legacy behavior)', () => {
    render(
      <OnlineResultRow
        item={createExternalFood({
          calories: 89,
          protein: 1.1,
          carbs: 22.8,
          fat: 0.3,
          has_core_nutrition: undefined,
          has_calories: undefined,
        })}
        accentColor="#007AFF"
        loadingFoodId={null}
        getProviderColor={() => '#007AFF'}
        onSelect={jest.fn()}
        showMacros={true}
      />
    );

    expect(screen.getByText('89 kcal')).toBeTruthy();
    expect(screen.getByText(/Protein/i)).toBeTruthy();
  });

  it('links the credit of Food Info without selecting the food (#4628)', () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const onSelect = jest.fn();
    render(
      <OnlineResultRow
        item={createExternalFood({ provider_type: 'food-info' })}
        badge="My renamed provider"
        accentColor="#007AFF"
        loadingFoodId={null}
        getProviderColor={() => '#007AFF'}
        onSelect={onSelect}
      />
    );

    fireEvent.press(
      screen.getByRole('link', { name: 'Nutrition data by Food Info' })
    );
    expect(openURL).toHaveBeenCalledWith(
      'https://food-info.org/?utm_source=api-credit'
    );
    expect(onSelect).not.toHaveBeenCalled();
    openURL.mockRestore();
  });

  it('shows no credit for other providers', () => {
    render(
      <OnlineResultRow
        item={createExternalFood({ provider_type: 'usda' })}
        accentColor="#007AFF"
        loadingFoodId={null}
        getProviderColor={() => '#007AFF'}
        onSelect={jest.fn()}
      />
    );
    expect(screen.queryByRole('link')).toBeNull();
  });
});
