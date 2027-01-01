import React from 'react';
import { Dimensions } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import MeasurementsSummary from '../../src/components/MeasurementsSummary';

jest.mock('../../src/components/Icon', () => 'Icon');

jest.mock('../../src/components/icons/measurements', () => ({
  MeasurementIcons: {},
}));

jest.mock('uniwind', () => ({
  useCSSVariable: jest.fn(() => ['#000', '#666']),
}));

describe('MeasurementsSummary', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test.each([
    [360, 328, 1, 'w-[48%]', 'flex-row'],
    [360, 328, 1.12, 'w-[48%]', 'flex-row'],
    [360, 328, 1.15, 'w-[48%]', 'flex-row'],
    [360, 328, 1.35, 'w-full', 'flex-row'],
    [320, 288, 1, 'w-[48%]', 'flex-row'],
    [320, 288, 1.15, 'w-[48%]', 'flex-row'],
    [360, 328, 3.2, 'w-full', 'flex-col'],
    [320, 288, 3.571, 'w-full', 'flex-col'],
    [1024, 328, 3.2, 'w-full', 'flex-col'],
    [1024, 680, 3.2, 'w-full', 'flex-row'],
    [1024, 680, 1.5, 'w-[48%]', 'flex-row'],
  ])(
    'lays out a %i dp window, %i dp grid and %f font scale',
    (width, gridWidth, fontScale, widthClass, direction) => {
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        width,
        height: 800,
        scale: 3,
        fontScale,
      });
      const { getByTestId, getByText } = render(
        <MeasurementsSummary
          measurements={{
            entry_date: '2024-06-15',
            weight: 123.4,
            steps: 10000,
          }}
        />
      );
      fireEvent(getByTestId('measurements-grid'), 'layout', {
        nativeEvent: { layout: { width: gridWidth } },
      });

      const tile = getByTestId('measurement-tile-weight');
      expect(tile.props.className).toContain(widthClass);
      expect(tile.props.className).toContain(direction);
      expect(getByText('123.4 kg').props.numberOfLines).toBeUndefined();
      expect(getByText('Weight').props.numberOfLines).toBeUndefined();
    }
  );

  test('opens the measurement editor from the summary', () => {
    const onPress = jest.fn();
    const { getByTestId } = render(
      <MeasurementsSummary
        measurements={{ entry_date: '2024-06-15', weight: 75 }}
        onPress={onPress}
      />
    );
    fireEvent.press(getByTestId('measurement-tile-weight'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('the header and each tile are separately focusable, and the tile names its reading', () => {
    const onPress = jest.fn();
    const { getByRole } = render(
      <MeasurementsSummary
        measurements={{ entry_date: '2024-06-15', weight: 75 }}
        onPress={onPress}
      />
    );
    // Neither nests the other, which is what lets each be reached
    // independently by a screen reader.
    expect(getByRole('button', { name: 'Edit measurements' })).toBeTruthy();
    expect(
      getByRole('button', { name: 'Edit measurements, Weight, 75 kg' })
    ).toBeTruthy();
  });

  test('renders null when no measurements or custom measurements', () => {
    const { toJSON } = render(<MeasurementsSummary measurements={undefined} />);
    expect(toJSON()).toBeNull();
  });

  test('renders null when measurements object has no values and no custom measurements', () => {
    const { toJSON } = render(
      <MeasurementsSummary measurements={{ entry_date: '2024-06-15' }} />
    );
    expect(toJSON()).toBeNull();
  });

  test('renders a blood pressure tile from a reading, even with no other measurements', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        bloodPressureReadings={[{ systolic: 128, diastolic: 82 }]}
      />
    );
    expect(getByText('Blood pressure')).toBeTruthy();
    expect(getByText('128/82')).toBeTruthy();
  });

  test('renders a separate tile for each blood pressure reading, not an average', () => {
    const { getByTestId, getAllByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        bloodPressureReadings={[
          { systolic: 120, diastolic: 80 },
          { systolic: 130, diastolic: 85 },
        ]}
      />
    );
    expect(getByTestId('measurement-tile-blood_pressure-0')).toBeTruthy();
    expect(getByTestId('measurement-tile-blood_pressure-1')).toBeTruthy();
    expect(getAllByText('Blood pressure')).toHaveLength(2);
    expect(getAllByText('120/80')).toHaveLength(1);
    expect(getAllByText('130/85')).toHaveLength(1);
  });

  test('pressing the blood pressure tile calls onPressBloodPressure, not the grid onPress', () => {
    const onPress = jest.fn();
    const onPressBloodPressure = jest.fn();
    const { getByTestId } = render(
      <MeasurementsSummary
        measurements={{ entry_date: '2024-06-15', weight: 75 }}
        bloodPressureReadings={[{ systolic: 128, diastolic: 82 }]}
        onPress={onPress}
        onPressBloodPressure={onPressBloodPressure}
      />
    );
    fireEvent.press(getByTestId('measurement-tile-blood_pressure-1'));
    expect(onPressBloodPressure).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('measurement-tile-weight'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('the blood pressure tile announces its reading, not just the action', () => {
    const onPressBloodPressure = jest.fn();
    const { getByRole } = render(
      <MeasurementsSummary
        measurements={undefined}
        bloodPressureReadings={[{ systolic: 128, diastolic: 82 }]}
        onPressBloodPressure={onPressBloodPressure}
      />
    );
    expect(
      getByRole('button', { name: 'Open blood pressure, 128/82' })
    ).toBeTruthy();
  });

  test('falls back to the grid onPress when onPressBloodPressure is not supplied', () => {
    const onPress = jest.fn();
    const { getByTestId } = render(
      <MeasurementsSummary
        measurements={undefined}
        bloodPressureReadings={[{ systolic: 128, diastolic: 82 }]}
        onPress={onPress}
      />
    );
    fireEvent.press(getByTestId('measurement-tile-blood_pressure-0'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  test('renders built-in measurement rows', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={{
          entry_date: '2024-06-15',
          weight: 75,
          steps: 10000,
        }}
      />
    );
    expect(getByText('Weight')).toBeTruthy();
    expect(getByText('Steps')).toBeTruthy();
  });

  test('uses preferred mass and energy units and keeps body water a percentage', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={{
          entry_date: '2024-06-15',
          muscle_mass_kg: 20,
          bone_mass_kg: 3,
          body_water_percentage: 50.5,
          bmr: 1000,
        }}
        weightMode="lbs"
        energyUnit="kJ"
      />
    );
    expect(getByText('44.1 lbs')).toBeTruthy();
    expect(getByText('6.6 lbs')).toBeTruthy();
    expect(getByText('50.5%')).toBeTruthy();
    expect(getByText(/4,?184 kJ/)).toBeTruthy();
  });

  test('uses decimal commas for Polish and retains stone rollover', async () => {
    const language = i18n.language;
    await initializeI18n('pl');
    try {
      const measurements = {
        entry_date: '2024-06-15',
        muscle_mass_kg: 20.5,
        bone_mass_kg: 3.2,
        body_water_percentage: 50.5,
      };
      const { getByText, rerender, unmount } = render(
        <MeasurementsSummary measurements={measurements} />
      );
      expect(getByText('20,5 kg')).toBeTruthy();
      expect(getByText('3,2 kg')).toBeTruthy();
      expect(getByText('50,5%')).toBeTruthy();
      rerender(
        <MeasurementsSummary
          measurements={{ ...measurements, muscle_mass_kg: 63.5 }}
          weightMode="st_lbs"
        />
      );
      expect(getByText('10st 0lb')).toBeTruthy();
      unmount();
    } finally {
      await i18n.changeLanguage(language);
    }
  });

  test('renders custom measurement rows', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'entry-1',
            category_id: 'cat-1',
            value: '120',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              id: 'cat-1',
              name: 'Blood Pressure',
              measurement_type: 'mmHg',
              frequency: 'Daily',
            },
          },
          {
            id: 'entry-2',
            category_id: 'cat-2',
            value: '95',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              id: 'cat-2',
              name: 'Blood Sugar',
              display_name: 'Glucose',
              measurement_type: 'mg/dL',
              frequency: 'Daily',
            },
          },
        ]}
      />
    );
    expect(getByText('Blood Pressure').props.numberOfLines).toBeUndefined();
    expect(getByText('120 mmHg').props.numberOfLines).toBeUndefined();
    expect(getByText('Glucose')).toBeTruthy();
    expect(getByText('95 mg/dL')).toBeTruthy();
  });

  test('renders both built-in and custom measurements', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={{
          entry_date: '2024-06-15',
          weight: 75,
        }}
        customMeasurements={[
          {
            id: 'entry-1',
            category_id: 'cat-1',
            value: '120',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              id: 'cat-1',
              name: 'Blood Pressure',
              measurement_type: 'mmHg',
              frequency: 'Daily',
            },
          },
        ]}
      />
    );
    expect(getByText('Weight')).toBeTruthy();
    expect(getByText('Blood Pressure')).toBeTruthy();
    expect(getByText('120 mmHg')).toBeTruthy();
  });

  test('shows measurements section header', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={{ entry_date: '2024-06-15', weight: 75 }}
        customMeasurements={[]}
      />
    );
    expect(getByText('Measurements')).toBeTruthy();
  });

  test('preserves empty numeric values and formats precise numeric values', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'numeric',
            category_id: 'cat-1',
            value: '1.23456789',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Glucose',
              display_name: null,
              measurement_type: 'mg/dL',
              frequency: 'Daily',
              data_type: 'numeric',
            },
          },
          {
            id: 'boolean',
            category_id: 'cat-2',
            value: '   ',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Blank',
              display_name: null,
              measurement_type: 'm',
              frequency: 'Daily',
              data_type: 'numeric',
            },
          },
          {
            id: 'invalid',
            category_id: 'cat-3',
            value: 'not-a-number',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Note',
              display_name: null,
              measurement_type: '',
              frequency: 'Daily',
              data_type: 'numeric',
            },
          },
        ]}
      />
    );
    expect(getByText('1.23456789 mg/dL').props.numberOfLines).toBeUndefined();
    expect(getByText('Blank')).toBeTruthy();
    expect(getByText('m')).toBeTruthy();
    expect(getByText('not-a-number')).toBeTruthy();
  });

  test('does not turn empty or whitespace numeric values into zero', () => {
    const { queryByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'empty',
            category_id: 'cat-empty',
            value: '',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Empty',
              display_name: null,
              measurement_type: 'm',
              frequency: 'Daily',
              data_type: 'numeric',
            },
          },
          {
            id: 'spaces',
            category_id: 'cat-spaces',
            value: '   ',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Spaces',
              display_name: null,
              measurement_type: 'm',
              frequency: 'Daily',
              data_type: 'numeric',
            },
          },
        ]}
      />
    );
    expect(queryByText('0 m')).toBeNull();
  });

  test('Diary shows only manual custom entries', () => {
    const manualEntry = {
      id: 'entry-manual',
      category_id: 'cat-1',
      value: '120',
      entry_date: '2024-06-15',
      source: 'manual',
      custom_categories: {
        id: 'cat-1',
        name: 'Blood Pressure',
        measurement_type: 'mmHg',
        frequency: 'Daily',
      },
    };
    const syncedEntry = {
      id: 'entry-sync',
      category_id: 'cat-2',
      value: '75',
      entry_date: '2024-06-15',
      source: 'healthkit',
      custom_categories: {
        id: 'cat-2',
        name: 'Resting Heart Rate',
        measurement_type: 'bpm',
        frequency: 'Daily',
      },
    };
    const { getByText, queryByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[manualEntry, syncedEntry]}
      />
    );
    // Manual entry appears.
    expect(getByText('Blood Pressure')).toBeTruthy();
    expect(getByText('120 mmHg')).toBeTruthy();
    // Synced entry does NOT appear as a Diary tile.
    expect(queryByText('Resting Heart Rate')).toBeNull();
  });

  test('Diary shows nothing when only synced custom entries exist', () => {
    const { toJSON } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'entry-sync',
            category_id: 'cat-1',
            value: '75',
            entry_date: '2024-06-15',
            source: 'garmin',
            custom_categories: {
              name: 'Heart Rate',
              measurement_type: 'bpm',
              frequency: 'Daily',
            },
          },
        ]}
      />
    );
    expect(toJSON()).toBeNull();
  });

  test('Diary leaves out a manual copy of a raw data series (#3848)', () => {
    const { toJSON } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'entry-raw',
            category_id: 'cat-raw',
            value:
              '{"{\\"time\\":\\"2024-06-15T08:00:00+00:00\\",\\"stress_level\\":30}"}',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Raw Stress Data',
              measurement_type: 'JSON',
              frequency: 'Daily',
            },
          },
        ]}
      />
    );
    expect(toJSON()).toBeNull();
  });

  test('Diary still shows a long note that starts with a bracket in an ordinary text category', () => {
    const note = `[Morning] ${'slept badly and woke up twice. '.repeat(10)}`;
    const { getByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'entry-journal',
            category_id: 'cat-journal',
            value: note,
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Journal',
              measurement_type: 'N/A',
              frequency: 'Daily',
              data_type: 'text',
            },
          },
        ]}
      />
    );
    expect(note.length).toBeGreaterThan(200);
    expect(getByText(/^\[Morning\]/).props.numberOfLines).toBeUndefined();
    expect(getByText('Journal')).toBeTruthy();
  });

  test('manual entry with value 0 still appears', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'entry-zero',
            category_id: 'cat-1',
            value: '0',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Zero',
              measurement_type: '',
              frequency: 'Daily',
              data_type: 'numeric',
            },
          },
        ]}
      />
    );
    // The rendered value text must show the literal 0 (not empty) so a real
    // zero cannot be silently dropped by formatting.
    expect(getByText('0')).toBeTruthy();
    expect(getByText('Zero')).toBeTruthy();
  });

  test('manual boolean false still appears', () => {
    const { getByText } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'entry-false',
            category_id: 'cat-1',
            value: 'false',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Flag',
              measurement_type: '',
              frequency: 'Daily',
              data_type: 'boolean',
            },
          },
        ]}
      />
    );
    // Boolean false is a real value: the tile renders 'false' text.
    expect(getByText('false')).toBeTruthy();
    expect(getByText('Flag')).toBeTruthy();
  });

  test('mixture of manual and synced entries shows only manual tiles', () => {
    const { getByText, queryByText } = render(
      <MeasurementsSummary
        measurements={{ entry_date: '2024-06-15', weight: 75 }}
        customMeasurements={[
          {
            id: 'e1',
            category_id: 'c1',
            value: '50',
            entry_date: '2024-06-15',
            source: 'manual',
            custom_categories: {
              name: 'Manual A',
              measurement_type: '',
              frequency: 'Daily',
            },
          },
          {
            id: 'e2',
            category_id: 'c2',
            value: '60',
            entry_date: '2024-06-15',
            source: 'oura',
            custom_categories: {
              name: 'Oura Metric',
              measurement_type: '',
              frequency: 'Daily',
            },
          },
          {
            id: 'e3',
            category_id: 'c3',
            value: '70',
            entry_date: '2024-06-15',
            source: 'withings',
            custom_categories: {
              name: 'Withings Metric',
              measurement_type: '',
              frequency: 'Daily',
            },
          },
        ]}
      />
    );
    expect(getByText('Weight')).toBeTruthy();
    expect(getByText('Manual A')).toBeTruthy();
    expect(queryByText('Oura Metric')).toBeNull();
    expect(queryByText('Withings Metric')).toBeNull();
  });

  test('Diary excludes custom entries with a null/missing source', () => {
    const { toJSON } = render(
      <MeasurementsSummary
        measurements={undefined}
        customMeasurements={[
          {
            id: 'entry-null',
            category_id: 'cat-1',
            value: '75',
            entry_date: '2024-06-15',
            source: null,
            custom_categories: {
              name: 'Null Source',
              measurement_type: '',
              frequency: 'Daily',
            },
          },
        ]}
      />
    );
    // Strict contract: only literal 'manual' creates a tile.
    expect(toJSON()).toBeNull();
  });
});
