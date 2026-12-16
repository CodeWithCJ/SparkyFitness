import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import FoodUnitAmountSheet from '../../src/components/FoodUnitAmountSheet';

describe('FoodUnitAmountSheet', () => {
  const press = async (element: Parameters<typeof fireEvent.press>[0]) => {
    await act(async () => {
      fireEvent.press(element);
    });
  };

  it('saves the typed amount and offers Skip only when allowed', async () => {
    const onSave = jest.fn();
    const screen = render(
      <FoodUnitAmountSheet
        name="Jar"
        unitLabel="g"
        onSave={onSave}
        onClose={jest.fn()}
      />
    );
    expect(screen.getByText('How much is 1 Jar?')).toBeTruthy();
    expect(screen.queryByText('Skip')).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('Portion amount'), '500');
    await press(screen.getByText('Save'));
    expect(onSave).toHaveBeenCalledWith(500);
  });

  it('stays open with an error when saving fails', async () => {
    const screen = render(
      <FoodUnitAmountSheet
        name="Jar"
        unitLabel="g"
        allowSkip
        onSave={jest.fn().mockRejectedValue(new Error('offline'))}
        onSkip={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(screen.getByText('Skip')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Portion amount'), '500');
    await press(screen.getByText('Save'));
    expect(screen.getByText("Couldn't save the unit")).toBeTruthy();
    expect(screen.getByText('How much is 1 Jar?')).toBeTruthy();
  });

  it('shows the unit beside the amount box and says what Skip does', () => {
    const screen = render(
      <FoodUnitAmountSheet
        name="Bottle"
        unitLabel="ml"
        allowSkip
        onSave={jest.fn()}
        onSkip={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(screen.getByText('ml')).toBeTruthy();
    expect(screen.getByText('1 Bottle =')).toBeTruthy();
    expect(
      screen.getByText('Skip to enter the nutrients for this unit yourself.')
    ).toBeTruthy();
  });
});
