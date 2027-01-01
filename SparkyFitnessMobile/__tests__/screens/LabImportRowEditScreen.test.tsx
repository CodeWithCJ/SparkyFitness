import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { useLabMarkerAliases } from '../../src/hooks/useLabResults';
import LabImportRowEditScreen from '../../src/screens/LabImportRowEditScreen';
import { planLabImport } from '../../src/utils/labReportImport';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));
jest.mock('../../src/components/FormScreenChrome', () => {
  const { Pressable, Text } = jest.requireActual('react-native');
  return {
    FooterSaveBar: ({
      onPress,
      disabled,
    }: {
      onPress: () => void;
      disabled?: boolean;
    }) => (
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityState={{ disabled: !!disabled }}
      >
        <Text>done-bar</Text>
      </Pressable>
    ),
  };
});
jest.mock('../../src/hooks/useLabResults', () => ({
  useLabMarkers: () => ({ markers: [] }),
  useLabMarkerAliases: jest.fn(() => ({ data: [] })),
  useLabMarkerNames: () => ({ data: [] }),
}));
jest.mock('../../src/hooks/useProfile', () => ({
  useProfile: () => ({ profile: { gender: 'male' } }),
}));

const [row] = planLabImport(
  [
    {
      name: 'Fasting Glucose (飯前血糖)',
      value: 95,
      unit: 'mg/dL',
      ref_low: null,
      ref_high: null,
      marker_key: null,
    },
  ],
  [],
  {},
  'male'
);

const popTo = jest.fn();
const navigation = { goBack: jest.fn(), popTo } as never;

const renderScreen = () =>
  render(
    <LabImportRowEditScreen
      navigation={navigation}
      route={{ params: { row: row!, edit: {}, value: '95' } } as never}
    />
  );

describe('LabImportRowEditScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(useLabMarkerAliases)
      .mockReturnValue({ isSuccess: true, data: [] } as never);
  });

  it('starts the marker search empty when the printed name finds nothing', () => {
    const { getByLabelText, getByText } = renderScreen();
    fireEvent.press(
      getByLabelText('Change the marker, now Fasting Glucose (飯前血糖)')
    );

    expect(getByLabelText('Search markers (HbA1c, LDL, ...)').props.value).toBe(
      ''
    );
    fireEvent.press(getByText('Fasting Glucose'));
    expect(getByText('Built-in')).toBeTruthy();
  });

  it('moves the result to a built-in marker and fills in its range', () => {
    const { getByLabelText, getByText, getByDisplayValue } = renderScreen();
    expect(getByText('New marker')).toBeTruthy();
    expect(
      getByText('On the report: Fasting Glucose (飯前血糖) · 95 mg/dL')
    ).toBeTruthy();

    fireEvent.press(
      getByLabelText('Change the marker, now Fasting Glucose (飯前血糖)')
    );
    fireEvent.changeText(
      getByLabelText('Search markers (HbA1c, LDL, ...)'),
      'glucose'
    );
    fireEvent.press(getByText('Fasting Glucose'));

    expect(getByText('Built-in')).toBeTruthy();
    expect(getByDisplayValue('70')).toBeTruthy();
    expect(getByDisplayValue('99')).toBeTruthy();

    fireEvent.press(getByText('done-bar'));
    expect(popTo).toHaveBeenCalledWith(
      'LabReportImport',
      {
        rowEdit: {
          key: '0',
          edit: { marker: { kind: 'builtin', key: 'fasting_glucose' } },
          value: '95',
        },
      },
      { merge: true }
    );
  });

  it.each([false, true])(
    'remembers a ratio learned and lost inside the editor (draft started: %s)',
    (started) => {
      const [scan] = planLabImport(
        [
          {
            name: 'BUN/Creatinine Ratio',
            marker_key: 'bun_creatinine_ratio',
            value: 16,
            unit: '',
            ref_low: 9,
            ref_high: 25,
          },
        ],
        [],
        {},
        null,
        {},
        { unverified: [] }
      );
      const route = { params: { row: scan, edit: {}, value: '16' } } as never;
      const screen = () => (
        <LabImportRowEditScreen navigation={navigation} route={route} />
      );
      const lookup = jest.mocked(useLabMarkerAliases);
      const failed = { isSuccess: false, data: [] } as never;
      lookup.mockReturnValue(failed);
      const { getByLabelText, getByText, rerender } = render(screen());
      if (started) fireEvent.changeText(getByLabelText('Low'), '7');
      lookup.mockReturnValue({ isSuccess: true, data: [] } as never);
      rerender(screen());
      expect(getByLabelText('Unit').props.value).toBe('ratio');
      expect(getByLabelText('High').props.value).toBe('25');
      lookup.mockReturnValue(failed);
      rerender(screen());
      fireEvent.changeText(getByLabelText('Unit'), 'mg/L');
      expect(getByLabelText('Low').props.value).toBe('');
      expect(getByLabelText('High').props.value).toBe('');
      fireEvent.changeText(getByLabelText('Low'), '6');
      fireEvent.press(getByText('done-bar'));
      expect(popTo.mock.calls[0][1].rowEdit.edit).toMatchObject({
        unit: 'mg/L',
        range: { low: 6, high: null },
      });
    }
  );

  it('drops edited bounds when the unit changes to another scale', () => {
    const { getByLabelText, getByText } = renderScreen();
    fireEvent.changeText(getByLabelText('Low'), '70');
    fireEvent.changeText(getByLabelText('High'), '100');
    fireEvent.changeText(getByLabelText('Unit'), 'mmol/L');
    expect(getByLabelText('Low').props.value).toBe('');
    expect(getByLabelText('High').props.value).toBe('');
    fireEvent.press(getByText('done-bar'));
    expect(popTo.mock.calls[0][1].rowEdit.edit).toEqual({ unit: 'mmol/L' });
  });

  it.each([true, false])(
    'uses the current alias for draft bounds and Done (sodium: %s)',
    (sodium) => {
      const alias = {
        alias_name: 'Serum Na',
        alias_marker_key: null,
        marker_key: 'sodium',
        custom_marker_id: null,
      };
      const [scan] = planLabImport(
        [
          {
            name: 'Serum Na',
            marker_key: null,
            value: 140,
            unit: 'mEq/L',
            ref_low: 135,
            ref_high: 145,
          },
        ],
        [],
        {},
        null,
        {},
        sodium ? [] : [alias]
      );
      const route = { params: { row: scan, edit: {}, value: '140' } } as never;
      const screen = () => (
        <LabImportRowEditScreen navigation={navigation} route={route} />
      );
      const lookup = jest.mocked(useLabMarkerAliases);
      lookup.mockReturnValue({
        isSuccess: true,
        data: sodium ? [] : [alias],
      } as never);
      const { getByLabelText, getByText, rerender } = render(screen());
      fireEvent.changeText(getByLabelText('Low'), '136');
      fireEvent.changeText(getByLabelText('High'), '144');
      lookup.mockReturnValue({
        isSuccess: true,
        data: sodium ? [alias] : [],
      } as never);
      rerender(screen());
      fireEvent.changeText(getByLabelText('Unit'), 'mmol/L');
      expect(getByLabelText('Low').props.value).toBe(sodium ? '136' : '');
      expect(getByLabelText('High').props.value).toBe(sodium ? '144' : '');
      fireEvent.press(getByText('done-bar'));
      expect(popTo.mock.calls[0][1].rowEdit.edit).toEqual({
        unit: 'mmol/L',
        ...(sodium ? { range: { low: 136, high: 144 } } : {}),
      });
    }
  );

  it('keeps a reopened sodium correction through an equivalent unit change', () => {
    const edit = { unit: 'mmol/L', range: { low: 136, high: 144 } };
    const [sodium] = planLabImport(
      [
        {
          name: 'Sodium',
          marker_key: 'sodium',
          value: 140,
          unit: 'mmol/L',
          ref_low: 135,
          ref_high: 145,
        },
      ],
      [],
      {},
      null,
      { '0': edit }
    );
    const { getByLabelText, getByText } = render(
      <LabImportRowEditScreen
        navigation={navigation}
        route={{ params: { row: sodium, edit, value: '140' } } as never}
      />
    );
    fireEvent.changeText(getByLabelText('Unit'), 'mEq/L');
    expect(getByLabelText('Low').props.value).toBe('136');
    fireEvent.press(getByText('done-bar'));
    expect(popTo.mock.calls[0][1].rowEdit.edit).toMatchObject({
      unit: 'mEq/L',
      range: edit.range,
    });
  });

  it('hands back a typed unit and range', () => {
    const { getByLabelText, getByText } = renderScreen();

    fireEvent.changeText(getByLabelText('Unit'), 'mmol/L');
    fireEvent.changeText(getByLabelText('Low'), '3,9');
    fireEvent.changeText(getByLabelText('High'), '5.5');
    fireEvent.press(getByText('done-bar'));

    expect(popTo).toHaveBeenCalledWith(
      'LabReportImport',
      {
        rowEdit: {
          key: '0',
          edit: { unit: 'mmol/L', range: { low: 3.9, high: 5.5 } },
          value: '95',
        },
      },
      { merge: true }
    );
  });

  it('does not hand back a range that runs backwards or a value that is not a number', () => {
    const { getByLabelText, getByText } = renderScreen();

    fireEvent.changeText(getByLabelText('Low'), '9');
    fireEvent.changeText(getByLabelText('High'), '1');
    expect(
      getByText('Enter numbers, with the low value not above the high value.')
    ).toBeTruthy();
    fireEvent.press(getByText('done-bar'));

    fireEvent.changeText(getByLabelText('High'), '');
    fireEvent.changeText(getByLabelText('Result'), 'abc');
    expect(getByText('Enter the result as a number.')).toBeTruthy();
    fireEvent.press(getByText('done-bar'));

    expect(popTo).not.toHaveBeenCalled();
  });

  it('does not hand back a unit too long to save', () => {
    const { getByLabelText, getByText } = renderScreen();

    fireEvent.changeText(getByLabelText('Unit'), 'u'.repeat(41));
    expect(
      getByText('This unit is too long. Shorten it to 40 characters or fewer.')
    ).toBeTruthy();
    fireEvent.press(getByText('done-bar'));

    expect(popTo).not.toHaveBeenCalled();
  });

  it('flags a unit too long to save on a row whose name is too long too', () => {
    const [longRow] = planLabImport(
      [
        {
          name: 'x'.repeat(121),
          value: 95,
          unit: 'mg/dL',
          ref_low: null,
          ref_high: null,
          marker_key: null,
        },
      ],
      [],
      {},
      'male'
    );
    const { getByLabelText, getByText } = render(
      <LabImportRowEditScreen
        navigation={navigation}
        route={{ params: { row: longRow!, edit: {}, value: '95' } } as never}
      />
    );

    fireEvent.changeText(getByLabelText('Unit'), 'u'.repeat(41));
    expect(
      getByText(
        'This name is too long for a marker. Pick a marker, or search for a shorter name and add it.'
      )
    ).toBeTruthy();
    expect(
      getByText('This unit is too long. Shorten it to 40 characters or fewer.')
    ).toBeTruthy();
    fireEvent.press(getByText('done-bar'));

    expect(popTo).not.toHaveBeenCalled();
  });
});
