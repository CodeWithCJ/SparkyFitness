import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import UnitChip from '../../src/components/UnitChip';

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) => <View testID={`icon-${name}`} />,
  };
});

describe('UnitChip', () => {
  it('shows the weight unit with a swap glyph so it reads as a toggle, and tells a screen reader what a tap does', () => {
    const onPress = jest.fn();
    const { getByText, getByLabelText, getByTestId } = render(
      <UnitChip
        kind="weight"
        weightUnit="kg"
        distanceUnit="km"
        switched={false}
        onPress={onPress}
      />
    );
    expect(getByText('kg')).toBeTruthy();
    expect(getByTestId('icon-swap-horizontal')).toBeTruthy();
    fireEvent.press(
      getByLabelText('Weight unit: kg. Double-tap to use lb for this workout')
    );
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('marks a switched unit with the swap glyph and a hint', () => {
    const { getByTestId, getByLabelText } = render(
      <UnitChip
        kind="weight"
        weightUnit="lbs"
        distanceUnit="km"
        switched
        onPress={jest.fn()}
      />
    );
    expect(getByTestId('icon-swap-horizontal')).toBeTruthy();
    expect(
      getByLabelText('Weight unit: lb. Double-tap to use kg for this workout')
        .props.accessibilityHint
    ).toBe('Shown in lb for this workout only');
  });

  it('labels a distance and a carry distance in their own units', () => {
    const run = render(
      <UnitChip
        kind="distance"
        weightUnit="kg"
        distanceUnit="miles"
        switched
        onPress={jest.fn()}
      />
    );
    expect(run.getByText('mi')).toBeTruthy();
    run.unmount();
    const carry = render(
      <UnitChip
        kind="distance"
        weightUnit="kg"
        distanceUnit="km"
        carry
        switched={false}
        onPress={jest.fn()}
      />
    );
    expect(carry.getByText('m')).toBeTruthy();
    expect(
      carry.getByLabelText(/Distance unit: m\. Double-tap to use yd/)
    ).toBeTruthy();
  });
});
