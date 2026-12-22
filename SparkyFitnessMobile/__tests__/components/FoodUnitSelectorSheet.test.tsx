import React from 'react';
import {
  fireEvent,
  render,
  waitFor,
  within,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import type { FoodUnitSelectionResult } from '../../src/types/foodUnitVariants';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';
import FoodUnitSelectorSheet from '../../src/components/FoodUnitSelectorSheet';

const mockIcon = jest.fn();
const mockPresent = jest.fn();
const mockDismiss = jest.fn();

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: {
    show: jest.fn(),
  },
}));

jest.mock('uniwind', () => ({
  useCSSVariable: (keys: string | string[]) => {
    if (!Array.isArray(keys)) {
      return 'token';
    }

    return keys.map((key) => {
      switch (key) {
        case '--color-surface':
          return 'surface';
        case '--color-raised':
          return 'raised';
        case '--color-border-subtle':
          return 'border';
        case '--color-border-strong':
          return 'borderStrong';
        case '--color-text-muted':
          return 'muted';
        case '--color-icon-success':
          return 'successIcon';
        case '--color-accent-primary':
          return 'accent';
        case '--color-bg-info':
          return 'infoBg';
        case '--color-text-info':
          return 'infoText';
        default:
          return 'token';
      }
    });
  },
  useUniwind: () => ({ theme: 'dark' }),
}));

jest.mock('../../src/components/Icon', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: (props: any) => {
      mockIcon(props);
      return <Text>{`icon-${props.name}`}</Text>;
    },
  };
});

jest.mock('@gorhom/bottom-sheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockBottomSheetModal = React.forwardRef(
    ({ children, onDismiss }: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        present: mockPresent,
        dismiss: () => {
          mockDismiss();
          onDismiss?.();
        },
      }));
      return <View>{children}</View>;
    }
  );
  MockBottomSheetModal.displayName = 'MockBottomSheetModal';

  return {
    __esModule: true,
    BottomSheetBackdrop: () => <View />,
    BottomSheetModal: MockBottomSheetModal,
    BottomSheetScrollView: ({ children }: any) => (
      <View testID="bottom-sheet-scroll">{children}</View>
    ),
  };
});

jest.mock('react-native-screens', () => ({
  FullWindowOverlay: ({ children }: any) => children,
}));

describe('FoodUnitSelectorSheet', () => {
  const variants = [
    {
      id: 'variant-g',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
    },
  ];
  const mockToast = Toast as unknown as { show: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows the new title and removes the old inline conversion UI', () => {
    const screen = render(
      <FoodUnitSelectorSheet
        variants={variants as any}
        selectedVariantId="variant-g"
        onSelect={jest.fn()}
        renderTrigger={() => <></>}
      />
    );

    expect(screen.getByText('Select Unit')).toBeTruthy();
    expect(screen.queryByText('Available Units')).toBeNull();
    expect(screen.queryByText('100 g (120 kcal)')).toBeNull();
    expect(screen.queryByText('Custom')).toBeNull();
    expect(screen.queryByText('Custom unit...')).toBeNull();
    expect(screen.queryByText('Use Unit')).toBeNull();
  });

  it('updates both serving labels when the energy preference loads', () => {
    const current = variants[0];
    const logged = { ...current, protein: 6, isLoggedSnapshot: true as const };
    const sheet = () => (
      <FoodUnitSelectorSheet
        variants={[logged, current]}
        selectedVariantId={logged.id}
        selectedSelection={{ kind: 'existing', variant: logged }}
        onSelect={jest.fn()}
        renderTrigger={() => <></>}
      />
    );
    const screen = render(sheet());
    expect(screen.getByText('100 g (120 kcal) — Logged')).toBeTruthy();
    jest.mocked(useEnergyUnit).mockReturnValue('kJ');
    try {
      screen.rerender(sheet());
      expect(screen.getByText('100 g (502 kJ) — Logged')).toBeTruthy();
      expect(screen.getByText('100 g (502 kJ) — Current')).toBeTruthy();
    } finally {
      jest.mocked(useEnergyUnit).mockReturnValue('kcal');
    }
  });

  it.each(['g', 'scoop'])(
    'lets the user switch between logged and current %s with the same ID',
    async (unit) => {
      const current = { ...variants[0], serving_unit: unit };
      const logged = {
        ...current,
        protein: 6,
        isLoggedSnapshot: true as const,
      };
      const onSelect = jest.fn();
      const renderSheet = (variant: typeof current | typeof logged) => (
        <FoodUnitSelectorSheet
          variants={[logged, current]}
          selectedVariantId={variant.id}
          selectedSelection={{ kind: 'existing', variant }}
          onSelect={onSelect}
          renderTrigger={() => <></>}
        />
      );
      const screen = render(renderSheet(logged));
      expect(screen.getByText(/— Logged$/)).toBeTruthy();
      fireEvent.press(screen.getByText(/— Current$/));
      await waitFor(() =>
        expect(onSelect).toHaveBeenCalledWith({
          kind: 'existing',
          variant: current,
        })
      );
      screen.rerender(renderSheet(current));
      expect(
        screen.getByTestId('food-unit-custom-variant-variant-g').props
          .accessibilityState.selected
      ).toBe(true);
      fireEvent.press(screen.getByText(/— Logged$/));
      await waitFor(() =>
        expect(onSelect).toHaveBeenLastCalledWith({
          kind: 'existing',
          variant: logged,
        })
      );
    }
  );

  it('keeps Current nutrition through two conversions without a saved draft ID', async () => {
    const current = { ...variants[0], protein: 9, glycemic_index: 'high' };
    const logged = {
      ...current,
      protein: 6,
      glycemic_index: 'low',
      isLoggedSnapshot: true as const,
    };
    const onSelect = jest.fn<void, [FoodUnitSelectionResult]>();
    const sheet = (selection: FoodUnitSelectionResult) => (
      <FoodUnitSelectorSheet
        variants={[logged, current]}
        selectedVariantId={
          selection.kind === 'existing' ? selection.variant.id : undefined
        }
        selectedSelection={selection}
        onSelect={onSelect}
        renderTrigger={() => <></>}
      />
    );
    const screen = render(sheet({ kind: 'existing', variant: current }));
    fireEvent.press(screen.getByTestId('food-unit-option-oz'));
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    const ounces = onSelect.mock.calls[0][0];
    expect(ounces.kind).toBe('draft');
    expect(ounces.variant.protein).toBeCloseTo(2.55);

    screen.rerender(sheet(ounces));
    fireEvent.press(screen.getByTestId('food-unit-option-lb'));
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(2));
    const pounds = onSelect.mock.calls[1][0].variant;
    expect(pounds.protein).toBeCloseTo(40.82, 1);
    expect(pounds.glycemic_index).toBe('high');
  });

  it.each(['incomplete', 'AI-estimated'])(
    'does not use an %s cup draft to calculate milliliters',
    async (kind) => {
      const onSelect = jest.fn();
      const screen = render(
        <FoodUnitSelectorSheet
          variants={variants}
          selectedSelection={{
            kind: 'draft',
            requiresNutritionUpdate: kind === 'incomplete',
            variant: {
              ...variants[0],
              id: undefined,
              serving_unit: 'cup',
              serving_size: 1,
              source: kind === 'AI-estimated' ? 'ai_estimate' : 'manual',
            },
          }}
          onSelect={onSelect}
          renderTrigger={() => <></>}
        />
      );
      fireEvent.press(screen.getByTestId('food-unit-option-ml'));
      await waitFor(() =>
        expect(onSelect).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: 'draft',
            requiresNutritionUpdate: true,
          })
        )
      );
    }
  );

  it('highlights the selected grouped row and uses stronger green checkmarks for compatible units', () => {
    const screen = render(
      <FoodUnitSelectorSheet
        variants={variants as any}
        selectedVariantId="variant-g"
        selectedSelection={{
          kind: 'existing',
          variant: variants[0] as any,
        }}
        onSelect={jest.fn()}
        renderTrigger={() => <></>}
      />
    );

    const selectedRowStyle =
      screen.getByTestId('food-unit-option-g').props.style;
    expect(selectedRowStyle).toEqual(
      expect.objectContaining({
        backgroundColor: 'raised',
      })
    );

    const checkmarkCalls = mockIcon.mock.calls
      .map(([props]) => props)
      .filter((props) => props.name === 'checkmark');
    expect(checkmarkCalls.length).toBeGreaterThan(0);
    expect(checkmarkCalls.every((props) => props.color === 'successIcon')).toBe(
      true
    );
    expect(screen.queryByText('icon-chevron-forward')).toBeNull();
  });

  it('shows sparkles instead of green checks for saved AI standard-unit variants', () => {
    const aiCupVariant = {
      id: 'variant-cup-ai',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'cup',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
      source: 'ai_estimate',
      ai_confidence: 'medium',
    };

    const screen = render(
      <FoodUnitSelectorSheet
        variants={[variants[0], aiCupVariant] as any}
        selectedVariantId="variant-g"
        selectedSelection={{
          kind: 'existing',
          variant: variants[0] as any,
        }}
        onSelect={jest.fn()}
        renderTrigger={() => <></>}
      />
    );

    const aiRow = screen.getByTestId('food-unit-option-cup');
    expect(within(aiRow).queryByText('icon-sparkles')).toBeTruthy();
    expect(within(aiRow).queryByText('icon-checkmark')).toBeNull();
  });

  it('highlights the selected grouped unit row for a draft/manual selection', () => {
    const screen = render(
      <FoodUnitSelectorSheet
        variants={variants as any}
        selectedVariantId="__food-form-draft-unit__"
        selectedSelection={{
          kind: 'draft',
          variant: {
            serving_size: 1,
            serving_unit: 'cup',
            calories: 120,
            protein: 10,
            carbs: 8,
            fat: 4,
          } as any,
          requiresNutritionUpdate: true,
        }}
        onSelect={jest.fn()}
        renderTrigger={() => <></>}
      />
    );

    const selectedRowStyle = screen.getByTestId('food-unit-option-cup').props
      .style;
    expect(selectedRowStyle).toEqual(
      expect.objectContaining({
        backgroundColor: 'raised',
      })
    );
    expect(screen.getByTestId('food-unit-option-g')).toBeTruthy();
    expect(
      within(screen.getByTestId('food-unit-option-cup')).queryByText(
        'icon-checkmark'
      )
    ).toBeNull();
    expect(
      within(screen.getByTestId('food-unit-option-g')).queryByText(
        'icon-checkmark'
      )
    ).toBeTruthy();
  });

  it('keeps selected saved custom units visible in their own section', () => {
    const customVariant = {
      id: 'variant-fillet',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'fillet',
      calories: 180,
      protein: 28,
      carbs: 0,
      fat: 7,
    };

    const screen = render(
      <FoodUnitSelectorSheet
        variants={[variants[0], customVariant] as any}
        selectedVariantId="variant-fillet"
        selectedSelection={{
          kind: 'existing',
          variant: customVariant as any,
        }}
        onSelect={jest.fn()}
        renderTrigger={() => <></>}
      />
    );

    expect(screen.getByText('Saved Custom Units')).toBeTruthy();

    const selectedRowStyle = screen.getByTestId(
      'food-unit-custom-variant-variant-fillet'
    ).props.style;
    expect(selectedRowStyle).toEqual(
      expect.objectContaining({
        backgroundColor: 'raised',
      })
    );
    expect(screen.queryByText('100 g (120 kcal)')).toBeNull();
  });

  it('immediately selects compatible units', async () => {
    const onSelect = jest.fn();
    const screen = render(
      <FoodUnitSelectorSheet
        variants={variants as any}
        selectedVariantId="variant-g"
        onSelect={onSelect}
        renderTrigger={() => <></>}
      />
    );

    fireEvent.press(screen.getByText('kg'));

    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith({
        kind: 'draft',
        variant: expect.objectContaining({
          serving_size: 1,
          serving_unit: 'kg',
          calories: 1200,
        }),
      });
    });
    expect(mockToast.show).not.toHaveBeenCalled();
  });

  it('returns the saved variant when re-picking its unit', async () => {
    const onSelect = jest.fn();
    const screen = render(
      <FoodUnitSelectorSheet
        variants={variants as any}
        selectedVariantId="__food-form-draft-unit__"
        selectedSelection={{
          kind: 'draft',
          variant: {
            serving_size: 100,
            serving_unit: 'kg',
            calories: 120000,
          } as any,
        }}
        onSelect={onSelect}
        renderTrigger={() => <></>}
      />
    );

    fireEvent.press(screen.getByText('g'));

    await waitFor(() => {
      expect(onSelect).toHaveBeenCalledWith({
        kind: 'existing',
        variant: variants[0],
      });
    });
  });

  it('dismisses the sheet for incompatible units without rendering a selector banner', async () => {
    const onSelect = jest.fn();
    const screen = render(
      <FoodUnitSelectorSheet
        variants={variants as any}
        selectedVariantId="variant-g"
        selectedSelection={{
          kind: 'existing',
          variant: variants[0] as any,
        }}
        onSelect={onSelect}
        renderTrigger={() => <></>}
      />
    );

    fireEvent.press(screen.getByText('cup'));

    await waitFor(() => {
      expect(onSelect).toHaveBeenCalled();
    });
    expect(mockDismiss).toHaveBeenCalled();
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(
      screen.queryByText('Please update the nutrition values manually.')
    ).toBeNull();
    expect(
      within(screen.getByTestId('food-unit-option-cup')).queryByText(
        'icon-checkmark'
      )
    ).toBeNull();
  });

  it('shows compatible checkmarks via a non-AI sibling donor when the selected variant is AI-estimated', () => {
    // Even when the current selection is an AI variant (cup AI), a sibling
    // manual variant (tbsp) acts as a math donor — so tsp and ml still get
    // green checkmarks because tbsp can math-convert to them. Matches web's
    // cross-row donor behavior.
    const aiCupVariant = {
      id: 'variant-cup-ai',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'cup',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
      source: 'ai_estimate',
      ai_confidence: 'high',
    };
    const tbspVariant = {
      id: 'variant-tbsp',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'tbsp',
      calories: 24,
      protein: 2,
      carbs: 1,
      fat: 1,
    };

    const screen = render(
      <FoodUnitSelectorSheet
        variants={[aiCupVariant, tbspVariant] as any}
        selectedVariantId="variant-cup-ai"
        selectedSelection={{
          kind: 'existing',
          variant: aiCupVariant as any,
        }}
        onSelect={jest.fn()}
        renderTrigger={() => <></>}
      />
    );

    // tsp option should now show a checkmark because the manual tbsp donor
    // provides a valid math path (tbsp → tsp is intra-volume).
    expect(
      within(screen.getByTestId('food-unit-option-tsp')).queryByText(
        'icon-checkmark'
      )
    ).not.toBeNull();
  });

  it('shows an error toast when saving a compatible draft unit fails', async () => {
    const onSelect = jest.fn().mockRejectedValue(new Error('save failed'));
    const screen = render(
      <FoodUnitSelectorSheet
        variants={variants as any}
        selectedVariantId="variant-g"
        onSelect={onSelect}
        renderTrigger={() => <></>}
      />
    );

    fireEvent.press(screen.getByText('kg'));

    await waitFor(() => {
      expect(mockToast.show).toHaveBeenCalledWith({
        type: 'error',
        text1: 'Could not update that unit',
        text2: 'Please try again.',
      });
    });
  });
});
