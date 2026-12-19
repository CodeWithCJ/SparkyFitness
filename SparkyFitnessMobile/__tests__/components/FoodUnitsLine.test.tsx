import React from 'react';
import { render, screen } from '@testing-library/react-native';
import FoodUnitsLine from '../../src/components/FoodUnitsLine';

const base = { serving_size: 100, serving_unit: 'g' };

describe('FoodUnitsLine', () => {
  it('lists the other units and leaves out the default and a nameless portion', () => {
    render(
      <FoodUnitsLine
        units={[
          base,
          { serving_size: 1, serving_unit: 'cup, cooked' },
          { serving_size: 1, serving_unit: 'quantity not specified' },
          { serving_size: 1, serving_unit: 'oz, dry, yields' },
        ]}
        defaultVariant={base}
      />
    );

    expect(
      screen.getByText('Other units: 1 cup, cooked · 1 oz, dry, yields')
    ).toBeTruthy();
  });

  it('shows nothing when the food has only its default serving', () => {
    render(<FoodUnitsLine units={[base]} defaultVariant={base} />);

    expect(screen.queryByText(/Other units/i)).toBeNull();
  });

  it('shows nothing before the units are loaded', () => {
    render(<FoodUnitsLine defaultVariant={base} />);

    expect(screen.queryByText(/Other units/i)).toBeNull();
  });
});
