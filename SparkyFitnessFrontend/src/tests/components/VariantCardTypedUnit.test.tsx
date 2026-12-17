import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { VariantCard } from '@/components/FoodSearch/VariantCard';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/components/FoodSearch/NutrientFormGrid', () => ({
  NutrientGrid: () => null,
}));
jest.mock('@/components/FoodUnitSelector/AiEstimateSection', () => ({
  AiEstimateSection: () => null,
}));

function setup(portionUnit: 'g' | null) {
  const onAddPortion = jest.fn().mockReturnValue(true);
  const onUseUnit = jest.fn();
  render(
    <VariantCard
      index={0}
      variant={{
        serving_size: 100,
        serving_unit: 'g',
        calories: 100,
        protein: 1,
        carbs: 1,
        fat: 1,
      }}
      variantError=""
      visibleNutrients={['calories']}
      energyUnit="kcal"
      convertEnergy={(value) => value}
      showCompatibleUnitIndicators={false}
      food={{ id: 'food-1', name: 'Test Food' }}
      defaultVariant={null}
      aiEstimateAnchorUnit={null}
      aiEstimatesAvailable={false}
      aiEstimatedUnit={null}
      compatibleUnits={[]}
      onApplyAiEstimate={jest.fn()}
      onUpdate={jest.fn()}
      onDuplicate={jest.fn()}
      onRemove={jest.fn()}
      typedUnit={{
        existingUnits: ['g'],
        portionUnit,
        onAddPortion,
        onUseUnit,
      }}
    />
  );
  fireEvent.click(screen.getByRole('combobox'));
  fireEvent.change(screen.getByPlaceholderText('Pick or type a unit'), {
    target: { value: 'My bottle' },
  });
  fireEvent.click(screen.getByRole('option', { name: 'Use "My bottle"' }));
  return { onAddPortion, onUseUnit };
}

describe('VariantCard typed unit', () => {
  it('adds a named portion when the size is given', () => {
    const { onAddPortion, onUseUnit } = setup('g');
    fireEvent.change(screen.getByLabelText('Weight (g)'), {
      target: { value: '750' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onAddPortion).toHaveBeenCalledWith({
      name: 'My bottle',
      amount: 750,
      unit: 'g',
    });
    expect(onUseUnit).not.toHaveBeenCalled();
  });

  it('makes the row that unit when the size is skipped', () => {
    const { onUseUnit, onAddPortion } = setup('g');
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(onUseUnit).toHaveBeenCalledWith(0, 'My bottle');
    expect(onAddPortion).not.toHaveBeenCalled();
  });

  it('asks nothing without a weight or volume serving', () => {
    const { onUseUnit } = setup(null);
    expect(onUseUnit).toHaveBeenCalledWith(0, 'My bottle');
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });
});
