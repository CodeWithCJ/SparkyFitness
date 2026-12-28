import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecentActivity } from '@/pages/CheckIn/RecentActivity';
import { CombinedMeasurement } from '@/types/checkin';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      _key: string,
      defaultValue?:
        | string
        | {
            count?: number;
            defaultValue_one?: string;
            defaultValue_other?: string;
          }
    ): string | undefined => {
      if (typeof defaultValue !== 'object') return defaultValue;
      const { count, defaultValue_one, defaultValue_other } = defaultValue;
      return (count === 1 ? defaultValue_one : defaultValue_other)?.replace(
        '{{count}}',
        String(count)
      );
    },
  }),
}));

const mockPreferences = {
  weightUnit: 'kg',
  energyUnit: 'kJ',
  convertEnergy: jest.fn((value: number, from: string, to: string) =>
    from === to ? value : from === 'kcal' ? value * 4.184 : value / 4.184
  ),
  measurementUnit: 'cm',
  measurementDecimalPlaces: 0,
  formatTime: (date: string) => `time(${date})`,
  formatDateInUserTimezone: (date: string) => `day(${date})`,
};

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => mockPreferences,
}));

const baseMeasurement: CombinedMeasurement = {
  id: '1',
  entry_date: '2026-06-22',
  entry_hour: 14,
  entry_timestamp: '2026-06-22T14:00:00Z',
  value: '72',
  type: 'custom',
  display_name: 'Body Battery Charged',
};

const defaultProps = {
  convertMeasurement: jest.fn((v: number) => v),
  convertWeight: jest.fn((v: number) => v),
  handleDeleteMeasurementClick: jest.fn(),
  recentMeasurements: [] as CombinedMeasurement[],
  shouldConvertCustomMeasurement: jest.fn(() => false),
};

describe('RecentActivity', () => {
  afterEach(() => {
    mockPreferences.energyUnit = 'kJ';
    mockPreferences.convertEnergy.mockClear();
  });
  it.each([
    ['kJ', '6276 kJ'],
    ['kcal', '1500 kcal'],
  ])(
    'formats composition and BMR in %s even with translated labels',
    (unit, expected) => {
      mockPreferences.energyUnit = unit;
      const day = { ...baseMeasurement, type: 'standard' as const };
      render(
        <RecentActivity
          {...defaultProps}
          recentMeasurements={[
            {
              ...day,
              id: '1',
              standardField: 'muscle_mass_kg',
              display_name: 'Muskelmasse',
              value: 32,
            },
            {
              ...day,
              id: '2',
              standardField: 'bone_mass_kg',
              display_name: 'Knochenmasse',
              value: 3,
            },
            {
              ...day,
              id: '3',
              standardField: 'body_water_percentage',
              display_name: 'Körperwasser',
              value: 50,
              display_unit: '%',
            },
            {
              ...day,
              id: '4',
              standardField: 'bmr',
              display_name: 'Grundumsatz',
              value: 1500,
              display_unit: 'kcal',
            },
          ]}
        />
      );
      expect(screen.getByText('32 kg')).toBeInTheDocument();
      expect(screen.getByText('3 kg')).toBeInTheDocument();
      expect(screen.getByText('50 %')).toBeInTheDocument();
      expect(mockPreferences.convertEnergy).toHaveBeenCalledWith(
        1500,
        'kcal',
        unit
      );
      expect(screen.getByText(expected)).toBeInTheDocument();
    }
  );

  it('hides N/A unit for custom measurements', () => {
    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        value: '72',
        custom_categories: {
          id: 'cat1',
          name: 'Body Battery Charged',
          measurement_type: 'N/A',
          frequency: 'daily',
          data_type: null,
          display_name: 'Body Battery Charged',
        },
      },
    ];

    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('72')).toBeInTheDocument();
    expect(screen.queryByText(/N\/A/)).not.toBeInTheDocument();
  });

  it('rounds decimal values for custom measurements with N/A unit', () => {
    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        display_name: 'BMI',
        value: '23.700000762939453',
        custom_categories: {
          id: 'cat2',
          name: 'BMI',
          measurement_type: 'N/A',
          frequency: 'daily',
          data_type: null,
          display_name: 'BMI',
        },
      },
    ];

    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('24')).toBeInTheDocument();
    expect(screen.queryByText(/23\.7/)).not.toBeInTheDocument();
  });

  it('rounds decimal values for standard measurements with non-standard units', () => {
    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        type: 'standard',
        display_name: 'Fitness Age',
        value: '29.322887991352367',
        display_unit: 'years',
      },
    ];

    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('29 years')).toBeInTheDocument();
    expect(screen.queryByText(/29\.3/)).not.toBeInTheDocument();
  });

  it('hides N/A unit for standard measurements', () => {
    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        type: 'standard',
        display_name: 'Body Battery Current',
        value: '93',
        display_unit: 'N/A',
      },
    ];

    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('93')).toBeInTheDocument();
    expect(screen.queryByText(/N\/A/)).not.toBeInTheDocument();
  });

  it('preserves valid units for custom measurements', () => {
    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        display_name: 'Steps',
        value: '813',
        custom_categories: {
          id: 'cat3',
          name: 'Steps',
          measurement_type: 'steps',
          frequency: 'daily',
          data_type: null,
          display_name: 'Steps',
        },
      },
    ];

    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('813 steps')).toBeInTheDocument();
  });

  it('preserves valid units for standard measurements', () => {
    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        type: 'standard',
        display_name: 'Lactate Threshold HR',
        value: '172',
        display_unit: 'bpm',
      },
    ];

    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('172 bpm')).toBeInTheDocument();
  });

  it('falls back to raw value when value is not a valid number', () => {
    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        display_name: 'Some Metric',
        value: 'abc',
        custom_categories: {
          id: 'cat4',
          name: 'Some Metric',
          measurement_type: 'N/A',
          frequency: 'daily',
          data_type: null,
          display_name: 'Some Metric',
        },
      },
    ];

    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('abc')).toBeInTheDocument();
  });

  it('respects measurementDecimalPlaces preference', () => {
    mockPreferences.measurementDecimalPlaces = 1;

    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        display_name: 'BMI',
        value: '23.700000762939453',
        custom_categories: {
          id: 'cat5',
          name: 'BMI',
          measurement_type: 'N/A',
          frequency: 'daily',
          data_type: null,
          display_name: 'BMI',
        },
      },
    ];

    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('23.7')).toBeInTheDocument();

    mockPreferences.measurementDecimalPlaces = 0;
  });

  // #3848: only a row of a raw data series saved by hand (for example a copy
  // the old check-in field saved) reaches the list, kept so it can be deleted;
  // it is summarised instead of printing the series.
  it('summarises a row of a raw data series saved by hand', () => {
    const series =
      '{"{\\"time\\":\\"2026-06-22T08:00:00+00:00\\",\\"stress_level\\":30}"}';
    const measurements: CombinedMeasurement[] = [
      {
        ...baseMeasurement,
        value: series,
        display_name: 'Raw Stress Data',
        custom_categories: {
          id: 'cat-stress',
          name: 'Raw Stress Data',
          display_name: null,
          measurement_type: 'JSON',
          data_type: 'text',
          frequency: 'Daily',
        } as unknown as CombinedMeasurement['custom_categories'],
      },
    ];
    render(
      <RecentActivity {...defaultProps} recentMeasurements={measurements} />
    );

    expect(screen.getByText('Data series, 1 reading')).toBeInTheDocument();
    expect(screen.queryByText(/stress_level/)).not.toBeInTheDocument();

    // The row is listed to be deleted: its delete button reaches the handler.
    fireEvent.click(screen.getByRole('button'));
    expect(defaultProps.handleDeleteMeasurementClick).toHaveBeenCalledWith(
      measurements[0]
    );
  });

  describe('when each row says it happened (#3849)', () => {
    const syncedAt = '2026-06-25T09:15:00Z';

    it('shows a standard value with its own day, not the last sync time', () => {
      render(
        <RecentActivity
          {...defaultProps}
          recentMeasurements={[
            {
              ...baseMeasurement,
              type: 'standard',
              display_name: 'Weight',
              value: 80,
              display_unit: 'kg',
              entry_date: '2026-06-20',
              entry_hour: null,
              entry_timestamp: syncedAt,
            },
          ]}
        />
      );

      expect(screen.getByText('day(2026-06-20)')).toBeInTheDocument();
      expect(screen.queryByText(/time\(/)).not.toBeInTheDocument();
      expect(screen.queryByText(new RegExp(syncedAt))).not.toBeInTheDocument();
    });

    it('shows a Daily custom measurement with its own day only', () => {
      render(
        <RecentActivity
          {...defaultProps}
          recentMeasurements={[
            {
              ...baseMeasurement,
              entry_date: '2026-06-21',
              entry_timestamp: syncedAt,
              custom_categories: {
                id: 'daily',
                name: 'Body Battery Charged',
                measurement_type: 'N/A',
                frequency: 'Daily',
                data_type: null,
                display_name: 'Body Battery Charged',
              },
            },
          ]}
        />
      );

      expect(screen.getByText('day(2026-06-21)')).toBeInTheDocument();
      expect(screen.queryByText(/time\(/)).not.toBeInTheDocument();
    });

    it('keeps the time for an Hourly custom measurement, dated by its own day', () => {
      render(
        <RecentActivity
          {...defaultProps}
          recentMeasurements={[
            {
              ...baseMeasurement,
              // Backdated from the form: saved on a later day.
              entry_timestamp: '2026-06-24T14:00:00Z',
              custom_categories: {
                id: 'hourly',
                name: 'Stress',
                measurement_type: 'N/A',
                frequency: 'Hourly',
                data_type: null,
                display_name: 'Stress',
              },
            },
          ]}
        />
      );

      expect(
        screen.getByText(/time\(2026-06-24T14:00:00Z\)/)
      ).toBeInTheDocument();
      expect(screen.getByText(/day\(2026-06-22\)/)).toBeInTheDocument();
      expect(
        screen.queryByText(/day\(2026-06-24T14:00:00Z\)/)
      ).not.toBeInTheDocument();
    });
  });
});
