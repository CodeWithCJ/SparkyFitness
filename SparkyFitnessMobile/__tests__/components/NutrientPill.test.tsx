import React from 'react';
import { render } from '@testing-library/react-native';
import NutrientPill from '../../src/components/NutrientPill';

describe('NutrientPill', () => {
  it('allows long labels, values and exercise notes to wrap', () => {
    const label = 'Polyunsaturated fatty acids';
    const note = '+123 g from exercise';
    const { getByText } = render(
      <NutrientPill
        label={label}
        consumed={12345}
        goal={67890}
        unit="mg"
        note={note}
      />
    );
    for (const text of [label, '12345mg / 67890mg', note]) {
      expect(getByText(text).props.numberOfLines).toBeUndefined();
    }
  });

  it('renders label and consumed/goal/unit text', () => {
    const { getByText } = render(
      <NutrientPill label="Protein" consumed={34} goal={97} />
    );
    expect(getByText('Protein')).toBeTruthy();
    expect(getByText('34g / 97g')).toBeTruthy();
  });

  it('omits the goal suffix when goal is undefined', () => {
    const { getByText } = render(
      <NutrientPill label="Protein" consumed={34} />
    );
    expect(getByText('34g')).toBeTruthy();
  });

  it('omits the goal suffix when goal is zero', () => {
    const { getByText } = render(
      <NutrientPill label="Protein" consumed={34} goal={0} />
    );
    expect(getByText('34g')).toBeTruthy();
  });

  it('defaults unit to "g" when not provided', () => {
    const { getByText } = render(
      <NutrientPill label="Protein" consumed={34} goal={97} />
    );
    expect(getByText('34g / 97g')).toBeTruthy();
  });

  it('uses a custom unit when provided', () => {
    const { getByText } = render(
      <NutrientPill label="Omega-3" consumed={200} goal={500} unit="mg" />
    );
    expect(getByText('200mg / 500mg')).toBeTruthy();
  });

  it('rounds consumed and goal values', () => {
    const { getByText } = render(
      <NutrientPill label="Protein" consumed={34.6} goal={96.7} />
    );
    expect(getByText('35g / 97g')).toBeTruthy();
  });
});
