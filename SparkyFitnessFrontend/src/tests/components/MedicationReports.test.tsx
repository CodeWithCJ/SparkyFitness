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

jest.mock('@/pages/Reports/MedicationLogTable', () => ({
  __esModule: true,
  default: ({ showSymptoms }: { showSymptoms?: boolean }) => (
    <p>
      {showSymptoms === false
        ? 'Log table without symptoms'
        : 'Log table with symptoms'}
    </p>
  ),
}));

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

// While Symptoms is turned off on purpose (Settings > Features), the parts of
// the report built from symptom logs leave it.
describe('MedicationReports while symptoms is off', () => {
  const symptomEntries = [
    {
      id: 'symptom-1',
      entry_date: '2026-08-01',
      symptom_name_snapshot: 'nausea',
      severity: 4,
    },
  ];

  const renderReport = (showSymptoms?: boolean) =>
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
        symptomEntries={symptomEntries}
        injections={[]}
        titrationSteps={[]}
        showSymptoms={showSymptoms}
      />
    );

  const symptomTexts = [
    'Reported Side-Effects',
    'Nausea Severity vs. GLP-1 Medication Dose',
    'Informational Symptom & Side-Effect Correlations',
    'Hydration vs. Constipation',
    'Protein Intake vs. Nausea',
    'Sleep Duration vs. Fatigue',
    'GLP-1 Dose vs. Nausea Severity',
  ];
  const symptomSwitches = [
    'Nausea vs. Dose Chart',
    'Hydration vs. Constipation Card',
    'Protein vs. Nausea Card',
    'Sleep vs. Fatigue Card',
    'Dose size vs. Nausea Card',
  ];
  const severityColumns = [
    'Nausea Severity (1-10)',
    'Constipation Severity (1-10)',
    'Fatigue Severity (1-10)',
  ];

  const downloadedColumns = (): string[] => {
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: /Download CSV Data/ }));
    expect(unparse).toHaveBeenCalledTimes(1);
    const rows = unparse.mock.calls[0]?.[0] as Record<string, unknown>[];
    return Object.keys(rows[0] ?? {});
  };

  beforeEach(() => {
    unparse.mockClear();
  });

  it('shows the side-effect KPI, the nausea chart and the symptom correlations by default', () => {
    renderReport();

    for (const text of symptomTexts) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getByText('Log table with symptoms')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Analyze dose correlations, side effects, and adherence trends.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Download a coherent report including medication details, logs, schedules, symptoms, and weight data for your doctor.'
      )
    ).toBeInTheDocument();
  });

  it('leaves out the side-effect KPI, the nausea chart and the symptom correlations', () => {
    renderReport(false);

    for (const text of symptomTexts) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
    expect(
      screen.getByText('Weight Trend vs. Target Weight (lbs)')
    ).toBeInTheDocument();
    expect(screen.getByText('Log table without symptoms')).toBeInTheDocument();
    // The texts no longer promise symptoms or side effects.
    expect(
      screen.getByText('Analyze doses and adherence trends.')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Download a coherent report including medication details, logs, schedules, and weight data for your doctor.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/side effects/)).not.toBeInTheDocument();
  });

  it('offers the symptom charts in Customize Charts only while symptoms is on', () => {
    const { unmount } = renderReport();
    fireEvent.click(screen.getByRole('button', { name: /Customize Charts/ }));
    for (const name of symptomSwitches) {
      expect(screen.getByRole('switch', { name })).toBeInTheDocument();
    }
    unmount();

    renderReport(false);
    fireEvent.click(screen.getByRole('button', { name: /Customize Charts/ }));
    for (const name of symptomSwitches) {
      expect(screen.queryByRole('switch', { name })).not.toBeInTheDocument();
    }
    expect(
      screen.getByRole('switch', { name: 'Weight vs. Goal Chart' })
    ).toBeInTheDocument();
  });

  it('writes the symptom severity columns to the prescriber CSV by default', () => {
    renderReport();

    expect(downloadedColumns()).toEqual(
      expect.arrayContaining(severityColumns)
    );
  });

  it('leaves the symptom severity columns out of the prescriber CSV', () => {
    renderReport(false);

    const columns = downloadedColumns();
    for (const column of severityColumns) {
      expect(columns).not.toContain(column);
    }
    expect(columns).toEqual(
      expect.arrayContaining(['Date', 'Adherence Rate (%)', 'Weight (lbs)'])
    );
  });
});
