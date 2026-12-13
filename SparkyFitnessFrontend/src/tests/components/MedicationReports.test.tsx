import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import MedicationReports from '@/pages/Reports/MedicationReports';
import { SPREADSHEET_FORMULA } from '@workspace/shared';

const unparse = jest.fn((_rows: unknown[], _config?: unknown) => 'csv');
jest.mock('papaparse', () => ({
  __esModule: true,
  default: {
    unparse: (rows: unknown[], config?: unknown) => unparse(rows, config),
  },
}));

jest.mock('react-i18next', () => ({
  Trans: ({
    defaults,
    components,
  }: {
    defaults: string;
    components?: Record<string, React.ReactElement>;
  }) => {
    const match = defaults.match(/^<strong>(.*?)<\/strong>(.*)$/s);
    if (!match || !components?.['strong']) return defaults;
    return (
      <>
        {React.cloneElement(components['strong'], {}, match[1])}
        {match[2]}
      </>
    );
  },
  useTranslation: () => ({
    // Like i18next: t(key, options) or t(key, defaultValue, options).
    t: (
      key: string,
      defaultValueOrOptions?: string | Record<string, unknown>,
      maybeOptions?: Record<string, unknown>
    ) => {
      const options =
        typeof defaultValueOrOptions === 'string'
          ? maybeOptions
          : defaultValueOrOptions;
      const defaultValue =
        typeof defaultValueOrOptions === 'string'
          ? defaultValueOrOptions
          : options?.['defaultValue'];
      if (typeof defaultValue !== 'string') return key;

      return defaultValue.replace(/{{(\w+)}}/g, (_match, name: string) =>
        String(options?.[name] ?? `{{${name}}}`)
      );
    },
  }),
}));

let mockWeightUnit: 'kg' | 'lbs' | 'st_lbs' = 'lbs';
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDateInUserTimezone: (date: string | Date) => String(date),
    weightUnit: mockWeightUnit,
    convertWeight: (value: number) => value,
    timezone: 'UTC',
    dateFormat: 'yyyy-MM-dd',
  }),
}));

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'user-1' }),
}));

let mockProfile: { target_weight: number } | null = null;
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: mockProfile }),
}));

jest.mock('@/hooks/useMedicationDisplayPreferences', () => ({
  useMedicationDisplayPreferences: () => ({ data: [] }),
  useUpsertMedicationDisplayPreferenceMutation: () => ({ mutate: jest.fn() }),
}));

jest.mock('@/pages/Reports/MedicationLogTable', () => () => null);

jest.mock('recharts', () => {
  const Container = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  const Nothing = () => null;
  return {
    useXAxisScale: () => undefined,
    usePlotArea: () => undefined,
    ResponsiveContainer: Container,
    LineChart: Container,
    BarChart: Container,
    // Renders the legend name, so the weight unit in it can be checked.
    Line: ({ name }: { name?: string }) => (name ? <span>{name}</span> : null),
    Bar: Nothing,
    XAxis: Nothing,
    YAxis: Nothing,
    CartesianGrid: Nothing,
    Tooltip: Nothing,
    Legend: Nothing,
  };
});

describe('MedicationReports localization', () => {
  afterEach(() => {
    mockWeightUnit = 'lbs';
    mockProfile = null;
    unparse.mockClear();
  });

  it('interpolates the selected weight unit in the weight trend title', () => {
    render(
      <MedicationReports
        startDate="2026-08-01"
        endDate="2026-08-01"
        nutritionData={[]}
        tabularData={[]}
        exerciseEntries={[]}
        measurementData={[]}
        customCategories={[]}
        customMeasurementsData={[]}
        sleepAnalyticsData={[]}
        medications={[]}
        medicationEntries={[]}
        symptomEntries={[]}
        injections={[]}
        titrationSteps={[]}
      />
    );

    expect(
      screen.getByText('Weight Trend vs. Target Weight (lbs)')
    ).toBeInTheDocument();
    expect(screen.queryByText(/{{\w+}}/)).not.toBeInTheDocument();
  });

  it('labels stones-and-pounds weights in pounds, the unit they are charted in', () => {
    mockWeightUnit = 'st_lbs';
    mockProfile = { target_weight: 70 };
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    render(
      <MedicationReports
        startDate="2026-08-01"
        endDate="2026-08-01"
        nutritionData={[]}
        tabularData={[]}
        exerciseEntries={[]}
        measurementData={[]}
        customCategories={[]}
        customMeasurementsData={[]}
        sleepAnalyticsData={[]}
        medications={[]}
        medicationEntries={[]}
        symptomEntries={[]}
        injections={[]}
        titrationSteps={[]}
      />
    );

    expect(
      screen.getByText('Weight Trend vs. Target Weight (lbs)')
    ).toBeInTheDocument();
    // Chart legend and the printed report's target weight.
    expect(screen.getByText('Weight (lbs)')).toBeInTheDocument();
    expect(screen.getByText('Target Weight (lbs)')).toBeInTheDocument();
    expect(screen.getByText('70.0 lbs')).toBeInTheDocument();
    expect(screen.queryByText(/st_lbs/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Download CSV Data/ }));
    const rows = unparse.mock.calls[0]?.[0] as Record<string, unknown>[];
    expect(Object.keys(rows[0] ?? {})).toContain('Weight (lbs)');
    expect(Object.keys(rows[0] ?? {}).join(' ')).not.toContain('st_lbs');
  });

  it('preserves emphasized recommendation labels after localization', () => {
    render(
      <MedicationReports
        startDate="2026-08-01"
        endDate="2026-08-01"
        nutritionData={[
          { date: '2026-08-01', water: 1000 },
          { date: '2026-08-02', water: 2000 },
          { date: '2026-08-03', water: 3000 },
          { date: '2026-08-04', water: 4000 },
          { date: '2026-08-05', water: 5000 },
        ]}
        tabularData={[]}
        exerciseEntries={[]}
        measurementData={[]}
        customCategories={[]}
        customMeasurementsData={[]}
        sleepAnalyticsData={[]}
        medications={[]}
        medicationEntries={[]}
        symptomEntries={[
          {
            id: 'symptom-1',
            entry_date: '2026-08-01',
            symptom_name_snapshot: 'constipation',
            severity: 3,
          },
          {
            id: 'symptom-2',
            entry_date: '2026-08-02',
            symptom_name_snapshot: 'constipation',
            severity: 2,
          },
          {
            id: 'symptom-3',
            entry_date: '2026-08-03',
            symptom_name_snapshot: 'constipation',
            severity: 3,
          },
          {
            id: 'symptom-4',
            entry_date: '2026-08-04',
            symptom_name_snapshot: 'constipation',
            severity: 2,
          },
          {
            id: 'symptom-5',
            entry_date: '2026-08-05',
            symptom_name_snapshot: 'constipation',
            severity: 1,
          },
        ]}
        injections={[]}
        titrationSteps={[]}
      />
    );

    expect(screen.getByText('Strong Hydration Benefit:').tagName).toBe(
      'STRONG'
    );
  });
});

// CWE-1236: the prescriber CSV is written so a spreadsheet never runs a cell
// as a formula.
describe('MedicationReports prescriber CSV', () => {
  it('asks Papa to write formula-like cells as text', () => {
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    render(
      <MedicationReports
        startDate="2026-08-01"
        endDate="2026-08-01"
        nutritionData={[]}
        tabularData={[]}
        exerciseEntries={[]}
        measurementData={[]}
        customCategories={[]}
        customMeasurementsData={[]}
        sleepAnalyticsData={[]}
        medications={[]}
        medicationEntries={[]}
        symptomEntries={[]}
        injections={[]}
        titrationSteps={[]}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Download CSV Data/ }));

    expect(unparse).toHaveBeenCalledTimes(1);
    expect(unparse.mock.calls[0]?.[1]).toEqual({
      quotes: true,
      escapeFormulae: SPREADSHEET_FORMULA,
    });
  });
});
