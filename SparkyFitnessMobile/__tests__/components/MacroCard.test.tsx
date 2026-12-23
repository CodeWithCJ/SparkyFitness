import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import MacroCard from '../../src/components/MacroCard';
import { RESOURCE_MAP } from '../../src/localization/generatedLocaleResources';
import { catalogText } from '../helpers/catalogText';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

describe('MacroCard', () => {
  const baseProps = {
    label: 'Carbs',
    consumed: 50,
    goal: 200,
    color: '#00ff00',
    overfillColor: '#ff0000',
  };

  it('renders label and consumed/goal text', () => {
    const { getByText } = render(<MacroCard {...baseProps} />);
    expect(getByText('Carbs')).toBeTruthy();
    expect(getByText('50g / 200g')).toBeTruthy();
  });

  it.each([undefined, 0])(
    'omits the goal, progress and bar for goal %s',
    (goal) => {
      const { getByText, queryByText, queryByTestId } = render(
        <MacroCard {...baseProps} goal={goal} />
      );
      expect(getByText('50g')).toBeTruthy();
      expect(queryByText(/%/)).toBeNull();
      expect(queryByTestId('macro-progress-track')).toBeNull();
    }
  );

  it('keeps long labels separate from the wrapping values and anchors the bar below them', () => {
    const label = 'A very long custom nutrient name';
    const { toJSON, getByText } = render(
      <MacroCard {...baseProps} label={label} />
    );
    expect(toJSON()).toMatchObject({
      children: [
        { children: [label] },
        {
          props: { className: expect.stringContaining('flex-wrap') },
          children: [{ type: 'Text' }, { children: ['25% · 150g left'] }],
        },
        {
          props: {
            testID: 'macro-progress-track',
            style: { marginTop: 'auto' },
          },
        },
      ],
    });
    expect(getByText('50g / 200g')).toBeTruthy();
  });

  it('keeps the exercise note above the bottom-aligned track', () => {
    const { toJSON } = render(
      <MacroCard {...baseProps} note="+10g from exercise" />
    );
    expect(toJSON()).toMatchObject({
      children: [
        { children: ['Carbs'] },
        { type: 'View' },
        { children: ['+10g from exercise'] },
        {
          props: {
            testID: 'macro-progress-track',
            style: { marginTop: 'auto' },
          },
        },
      ],
    });
  });

  it.each([
    [
      129,
      60,
      catalogText('de', 'dailyNutritionDetails.left', { value: 86, unit: 'g' }),
    ],
    [215, 100, catalogText('de', 'dailyNutritionDetails.met')],
    [
      258,
      120,
      catalogText('de', 'dailyNutritionDetails.over', { value: 43, unit: 'g' }),
    ],
  ])(
    'localizes goal progress for %ig consumed',
    async (consumed, percent, remaining) => {
      const expected = catalogText(
        'de',
        'dailyNutritionDetails.percentRemaining',
        { percent, remaining }
      );
      const label = catalogText('de', 'nutrients.netCarbs');
      const i18n = createInstance();
      await i18n.init({
        lng: 'de',
        resources: RESOURCE_MAP,
        fallbackLng: 'en',
        returnEmptyString: false,
      });
      const { getByTestId, getByText } = render(
        <I18nextProvider i18n={i18n}>
          <MacroCard
            {...baseProps}
            label={label}
            consumed={consumed}
            goal={215}
          />
        </I18nextProvider>
      );

      fireEvent(getByTestId('macro-progress-track'), 'layout', {
        nativeEvent: { layout: { width: 168 } },
      });

      expect(getByText(label)).toBeTruthy();
      expect(getByText(`${consumed}g / 215g`)).toBeTruthy();
      expect(getByText(expected)).toBeTruthy();
    }
  );

  it('defaults to the 2-column width class when widthClassName is not provided', () => {
    const { toJSON } = render(<MacroCard {...baseProps} />);
    const root = toJSON() as { props: { className: string } };
    expect(root.props.className).toContain('w-[48%]');
  });

  it('applies a custom widthClassName when provided', () => {
    const { toJSON } = render(
      <MacroCard {...baseProps} widthClassName="w-[31%]" />
    );
    const root = toJSON() as { props: { className: string } };
    expect(root.props.className).toContain('w-[31%]');
  });

  it('does not shrink text by default (compact=false)', () => {
    const { getByText } = render(<MacroCard {...baseProps} />);
    expect(getByText('Carbs').props.className).toContain('text-sm');
  });

  it('shrinks label/value text when compact is true', () => {
    const { getByText } = render(<MacroCard {...baseProps} compact />);
    expect(getByText('Carbs').props.className).toContain('text-xs');
    expect(getByText('50g / 200g').props.className).toContain('text-[11px]');
  });
});
