import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router-dom';
import Reports from '@/pages/Reports/Reports';
import type { SymptomEntry } from '@/types/reports';
import {
  setWebFeatureChoices,
  setWebFeatureOn,
} from '@/tests/mocks/webFeatures';

const defaultNutritionAverages = () => ({
  included: new Set<string>(),
  excluded: [] as string[],
  minimum: 0,
  total: 0,
  pending: false,
  unavailable: false,
  setMinimum: jest.fn(),
});
const mockUseNutritionAverages = jest.fn(defaultNutritionAverages);
jest.mock('@/hooks/Reports/useNutritionAverages', () => ({
  useNutritionAverages: () => mockUseNutritionAverages(),
}));
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock(
  '@/hooks/Settings/useFeatureChoices',
  () => jest.requireActual('@/tests/mocks/webFeatures').featureChoicesModule
);
jest.mock(
  '@/hooks/useCycle',
  () => jest.requireActual('@/tests/mocks/webFeatures').cycleModule
);
let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'user-1',
    isActingOnBehalf: mockActingOnBehalf,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDateInUserTimezone: () => '2026-11-01',
    loggingLevel: 'ERROR',
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    convertWeight: (value: number) => value,
    convertMeasurement: (value: number) => value,
    weightUnit: 'kg',
    measurementUnit: 'cm',
    showNetCarbs: false,
    nutrientDisplayPreferences: [],
  }),
}));

// Data hooks: everything loaded and empty, but for the report data a test sets.
const mockLoaded = () => ({ data: [], isLoading: false });
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: undefined }),
}));
jest.mock('@/hooks/Foods/useCustomNutrients', () => ({
  useCustomNutrients: () => mockLoaded(),
}));
jest.mock('@/hooks/CheckIn/useMood', () => ({
  useMoodEntries: () => mockLoaded(),
}));
const mockUseCalorieBalanceRange = jest.fn(() => ({
  data: undefined,
  isLoading: false,
  isError: false,
}));
jest.mock('@/hooks/Reports/useReports', () => ({
  useCalorieBalanceRange: () => mockUseCalorieBalanceRange(),
  useExerciseDashboardData: () => ({ data: undefined, isLoading: false }),
  useRawStressData: () => mockLoaded(),
  useReportsData: () => ({ data: mockReportsData, isLoading: false }),
}));
let mockReportsData: Record<string, unknown> = {};
// The Measurements medication marks read every logged dose.
const mockUseMedicationEntries = jest.fn(
  (_opts?: unknown, _options?: { enabled?: boolean }) => ({
    data: [
      {
        medication_id: 'med-1',
        status: 'taken',
        // The range shown here is the one day the mocked date formatter gives.
        taken_at: '2026-11-01T08:00:00Z',
        entry_date: '2026-11-01',
        med_name_snapshot: null,
        dose_amount_snapshot: 5,
        dose_unit_snapshot: 'mg',
      },
    ],
  })
);
jest.mock('@/hooks/useMedications', () => ({
  useMedicationEntries: (opts?: unknown, options?: { enabled?: boolean }) =>
    mockUseMedicationEntries(opts, options),
}));
// The fasting report reads its own data, only on its own tab.
const mockUseFastingDataRange = jest.fn(
  (): { data: unknown[] | undefined; isLoading: boolean } => mockLoaded()
);
jest.mock('@/hooks/Fasting/useFasting', () => ({
  useFastingDataRange: () => mockUseFastingDataRange(),
}));
jest.mock('@/hooks/CheckIn/useCheckIn', () => ({
  useFirstMeasurementDay: () => ({ data: null }),
  useLatestCheckInMeasurements: () => ({ data: undefined }),
}));
const mockUseDailyGoalsRange = jest.fn<
  {
    data?: Record<string, { calories?: number }>;
    isLoading?: boolean;
    isPlaceholderData?: boolean;
    isError?: boolean;
  },
  []
>(() => ({
  data: undefined,
  isLoading: false,
  isPlaceholderData: false,
  isError: false,
}));
jest.mock('@/hooks/Goals/useGoals', () => ({
  useDailyGoalsRange: () => mockUseDailyGoalsRange(),
}));
const mockUseMeasurementChartWidgets = jest.fn(
  (_args: { medicationMarks?: unknown[] }) => []
);
jest.mock('@/hooks/Onboarding/useMaintenanceRange', () => ({
  useMaintenanceRange: () => ({ data: undefined }),
}));
jest.mock('@/pages/Goals/MaintenanceRangeCard', () => ({
  MaintenanceRangeCard: () => null,
}));
jest.mock('@/pages/Reports/MeasurementChartsGrid', () => ({
  generateReportsMeasurementsDefaultLayouts: () => ({}),
  useMeasurementChartWidgets: (args: { medicationMarks?: unknown[] }) =>
    mockUseMeasurementChartWidgets(args),
}));
jest.mock('@/pages/Reports/NutritionChartsGrid', () => ({
  generateReportsNutrientsDefaultLayouts: () => ({}),
  isNutrientWidgetKey: () => false,
  nutrientKeyFromWidgetKey: (key: string) => key,
  useNutritionChartWidgets: () => [],
}));

// Only the Medications report matters here; the other reports are stand-ins.
// It prints whether it shows symptom data and how many symptom logs it got.
jest.mock('@/pages/Reports/MedicationReports', () => ({
  __esModule: true,
  default: ({
    showSymptoms,
    symptomEntries,
  }: {
    showSymptoms?: boolean;
    symptomEntries: readonly unknown[];
  }) => (
    <>
      <p>Medication report</p>
      <p data-testid="medication-report-symptoms">
        {`symptoms: ${showSymptoms !== false}, ${symptomEntries.length}`}
      </p>
    </>
  ),
}));
jest.mock('@/components/ui/DateRangeWithPresets', () => ({
  DateRangePickerWithPresets: () => null,
}));
jest.mock('@/pages/Reports/FastingReport', () => ({
  FastingReport: () => <p>Fasting report</p>,
}));
jest.mock('@/pages/Symptoms/SymptomsReport', () => ({
  __esModule: true,
  default: () => <p>Symptoms report</p>,
}));
jest.mock('@/components/ZoomableChart', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/widgets/WidgetGrid', () => ({
  __esModule: true,
  default: () => <div data-testid="widget-grid" />,
}));
jest.mock('@/pages/Reports/ReportsTables', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/ExerciseReportsDashboard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/SleepReport', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/BodyBatteryCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/RespirationCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/GlucoseCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/HeartRateAnalyticsCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/StressChart', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/MoodChart', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/OralCareReport', () => ({
  __esModule: true,
  default: () => <p>Oral care report</p>,
}));
jest.mock('@/pages/Reports/CustomCategoryReport', () => ({
  CustomCategoryReport: () => null,
}));
jest.mock('@/pages/Reports/Compare/CompareReport', () => ({
  CompareReport: () => null,
}));
jest.mock('@/hooks/Reports/useCustomReports', () => ({
  useCustomReportList: () => ({ data: [], isLoading: false }),
}));
jest.mock('@/utils/reportUtil', () => ({}));

function CurrentSearch() {
  return <p data-testid="search">{useLocation().search}</p>;
}

function renderReports(tab = 'medications-reports') {
  return render(
    <MemoryRouter initialEntries={[`/reports?tab=${tab}`]}>
      <Reports />
      <CurrentSearch />
    </MemoryRouter>
  );
}

describe('Reports > Medications by address', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
  });

  it('shows the report while medications is on or its choice is loading, not while it is off', () => {
    const { unmount } = renderReports();
    expect(screen.getByText('Medication report')).toBeInTheDocument();
    unmount();

    setWebFeatureChoices(undefined);
    const loading = renderReports();
    expect(screen.getByText('Medication report')).toBeInTheDocument();
    loading.unmount();

    setWebFeatureChoices({ medications: false });
    renderReports();
    expect(screen.queryByText('Medication report')).not.toBeInTheDocument();
  });

  it('says medications is off instead of the report, and keeps the tab', () => {
    setWebFeatureChoices({ medications: false });
    renderReports();
    expect(screen.queryByText('Medication report')).not.toBeInTheDocument();
    expect(screen.getByText('Medications is turned off')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Features' })).toHaveAttribute(
      'href',
      '/settings?section=features'
    );
    expect(screen.getByTestId('search')).toHaveTextContent(
      'tab=medications-reports'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(setWebFeatureOn).toHaveBeenCalledWith('medications', true);
  });

  it("shows the report to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ medications: false });
    const owner = renderReports();
    expect(screen.queryByText('Medication report')).not.toBeInTheDocument();
    owner.unmount();

    mockActingOnBehalf = true;
    renderReports();
    expect(screen.getByText('Medication report')).toBeInTheDocument();
  });
});

describe('Reports > Medications symptom data', () => {
  const nausea: SymptomEntry = {
    id: 'symptom-1',
    user_id: 'user-1',
    symptom_name_snapshot: 'Nausea',
    severity: 4,
    entry_date: '2026-11-01',
    created_at: '2026-11-01T08:00:00Z',
    updated_at: '2026-11-01T08:00:00Z',
  };
  const symptomData = () => screen.getByTestId('medication-report-symptoms');

  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
    mockReportsData = { symptomEntries: [nausea] };
  });

  afterAll(() => {
    mockReportsData = {};
  });

  it('gives the report the symptom logs while symptoms is on or its choice is loading', () => {
    const { unmount } = renderReports();
    expect(symptomData()).toHaveTextContent('symptoms: true, 1');
    unmount();

    setWebFeatureChoices(undefined);
    renderReports();
    expect(symptomData()).toHaveTextContent('symptoms: true, 1');
  });

  it('leaves the symptom logs out of the report while symptoms is off', () => {
    setWebFeatureChoices({ symptoms: false });
    renderReports();
    expect(screen.getByText('Medication report')).toBeInTheDocument();
    expect(symptomData()).toHaveTextContent('symptoms: false, 0');
  });

  it("gives the symptom logs to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ symptoms: false });
    mockActingOnBehalf = true;
    renderReports();
    expect(symptomData()).toHaveTextContent('symptoms: true, 1');
  });
});

describe('Reports > Symptoms by address', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
  });

  it('shows the report while symptoms is on or its choice is loading, not while it is off', () => {
    const { unmount } = renderReports('symptoms-reports');
    expect(screen.getByText('Symptoms report')).toBeInTheDocument();
    unmount();

    setWebFeatureChoices(undefined);
    const loading = renderReports('symptoms-reports');
    expect(screen.getByText('Symptoms report')).toBeInTheDocument();
    loading.unmount();

    setWebFeatureChoices({ symptoms: false });
    renderReports('symptoms-reports');
    expect(screen.queryByText('Symptoms report')).not.toBeInTheDocument();
  });

  it('says symptoms is off instead of the report, and keeps the tab', () => {
    setWebFeatureChoices({ symptoms: false });
    renderReports('symptoms-reports');
    expect(screen.getByText('Symptoms is turned off')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Features' })).toHaveAttribute(
      'href',
      '/settings?section=features'
    );
    expect(screen.getByTestId('search')).toHaveTextContent(
      'tab=symptoms-reports'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(setWebFeatureOn).toHaveBeenCalledWith('symptoms', true);
  });

  it("shows the report to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ symptoms: false });
    mockActingOnBehalf = true;
    renderReports('symptoms-reports');
    expect(screen.getByText('Symptoms report')).toBeInTheDocument();
  });
});

it('includes hidden measurement categories only with readings in the report range', () => {
  const active = { id: 'active', name: 'Waist' };
  const recorded = { id: 'recorded', name: 'Pulse', is_archived: true };
  mockReportsData = {
    customCategories: [
      active,
      recorded,
      { id: 'empty', name: 'Steps', is_archived: true },
    ],
    customMeasurementsData: [{ category_id: 'recorded', value: '70' }],
  };
  renderReports('measurements');
  expect(mockUseMeasurementChartWidgets).toHaveBeenLastCalledWith(
    expect.objectContaining({ customCategories: [active, recorded] })
  );
  mockReportsData = {};
});

describe('Reports > Measurements medication marks', () => {
  const lastMarks = () =>
    mockUseMeasurementChartWidgets.mock.calls.at(-1)?.[0].medicationMarks;
  const lastEnabled = () =>
    mockUseMedicationEntries.mock.calls.at(-1)?.[1]?.enabled;
  const toggle = () =>
    screen.queryByRole('checkbox', { name: 'Mark medication dose changes' });

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
    mockReportsData = {
      medications: [{ id: 'med-1', name: 'Medication A', display_name: null }],
    };
  });

  afterAll(() => {
    mockReportsData = {};
  });

  it('marks dose changes by default and offers one switch', () => {
    renderReports('measurements');
    expect(toggle()).toBeChecked();
    expect(lastEnabled()).toBe(true);
    expect(lastMarks()).toEqual([
      expect.objectContaining({
        date: '2026-11-01',
        changes: [
          {
            medicationId: 'med-1',
            name: 'Medication A',
            kind: 'start',
            dose: '5 mg',
          },
        ],
      }),
    ]);
  });

  it('draws nothing, reads no doses and shows no switch while medications is off', () => {
    setWebFeatureChoices({ medications: false });
    renderReports('measurements');
    expect(toggle()).not.toBeInTheDocument();
    expect(lastEnabled()).toBe(false);
    expect(lastMarks()).toEqual([]);
  });

  it('shows no switch to someone with no medications', () => {
    mockReportsData = {};
    renderReports('measurements');
    expect(toggle()).not.toBeInTheDocument();
    expect(lastMarks()).toEqual([]);
  });

  it('reads doses only on the Measurements tab', () => {
    renderReports('charts');
    expect(lastEnabled()).toBe(false);
  });

  it('remembers the switch turned off for the person', () => {
    const first = renderReports('measurements');
    fireEvent.click(toggle()!);
    expect(toggle()).not.toBeChecked();
    expect(lastEnabled()).toBe(false);
    expect(lastMarks()).toEqual([]);
    first.unmount();

    renderReports('measurements');
    expect(toggle()).not.toBeChecked();
    expect(lastMarks()).toEqual([]);
  });
});

describe('Reports > Oral care by address', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
  });

  it('shows the report while oral care is on or its choice is loading, not while it is off', () => {
    const { unmount } = renderReports('oral-care');
    expect(screen.getByText('Oral care report')).toBeInTheDocument();
    unmount();

    setWebFeatureChoices(undefined);
    const loading = renderReports('oral-care');
    expect(screen.getByText('Oral care report')).toBeInTheDocument();
    loading.unmount();

    setWebFeatureChoices({ oralCare: false });
    renderReports('oral-care');
    expect(screen.queryByText('Oral care report')).not.toBeInTheDocument();
  });

  it('says oral care is off instead of the report, and keeps the tab', () => {
    setWebFeatureChoices({ oralCare: false });
    renderReports('oral-care');
    expect(screen.getByText('Oral care is turned off')).toBeInTheDocument();
    expect(screen.getByTestId('search')).toHaveTextContent('tab=oral-care');
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(setWebFeatureOn).toHaveBeenCalledWith('oralCare', true);
  });

  it("shows the report to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ oralCare: false });
    mockActingOnBehalf = true;
    renderReports('oral-care');
    expect(screen.getByText('Oral care report')).toBeInTheDocument();
  });
});

describe('Reports > Charts goals gate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
    mockUseDailyGoalsRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPlaceholderData: false,
      isError: false,
    });
    mockUseCalorieBalanceRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    });
  });

  afterEach(() => {
    mockUseDailyGoalsRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPlaceholderData: false,
      isError: false,
    });
    mockUseCalorieBalanceRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    });
  });

  it('waits for daily goals before rendering the averaged charts', () => {
    mockUseDailyGoalsRange.mockReturnValue({
      data: undefined,
      isLoading: true,
      isPlaceholderData: false,
    });
    const loading = renderReports('charts');
    expect(screen.getByText('Loading reports...')).toBeInTheDocument();
    expect(
      screen.queryByText(
        'Exclude days logged below this share of their calorie goal'
      )
    ).not.toBeInTheDocument();
    loading.unmount();

    mockUseDailyGoalsRange.mockReturnValue({
      data: { '2026-11-01': { calories: 2000 } },
      isLoading: false,
      isPlaceholderData: false,
    });
    renderReports('charts');
    expect(screen.queryByText('Loading reports...')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Exclude days logged below this share of their calorie goal'
      )
    ).toBeInTheDocument();
  });

  it('does not average with placeholder goals from a previous range', () => {
    mockUseDailyGoalsRange.mockReturnValue({
      data: { '2026-10-01': { calories: 2000 } },
      isLoading: false,
      isPlaceholderData: true,
    });
    renderReports('charts');
    expect(screen.getByText('Loading reports...')).toBeInTheDocument();
    expect(
      screen.queryByText(
        'Exclude days logged below this share of their calorie goal'
      )
    ).not.toBeInTheDocument();
  });

  it('does not hold another report tab on pending goals', () => {
    mockUseDailyGoalsRange.mockReturnValue({
      data: undefined,
      isLoading: true,
      isPlaceholderData: false,
    });
    renderReports('medications-reports');
    expect(screen.getByText('Medication report')).toBeInTheDocument();
  });

  it('lets the user turn the threshold off when goals and balances fail', () => {
    let minimum = 50;
    const setMinimum = jest.fn((value: number) => {
      minimum = value;
    });
    mockUseNutritionAverages
      .mockImplementationOnce(() => ({
        ...defaultNutritionAverages(),
        minimum,
        setMinimum,
      }))
      .mockImplementationOnce(() => ({
        ...defaultNutritionAverages(),
        minimum,
        setMinimum,
      }));
    mockUseDailyGoalsRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPlaceholderData: false,
      isError: true,
    });
    mockUseCalorieBalanceRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
    const first = renderReports('charts');
    expect(
      screen.getByText(
        'Goal data unavailable. Turn the filter off to see charts using recorded calories.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Exclude days logged below this share of their calorie goal'
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId('widget-grid')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: '0' },
    });
    expect(setMinimum).toHaveBeenCalledWith(0);
    first.unmount();

    renderReports('charts');
    expect(
      screen.queryByText(
        'Goal data unavailable. Turn the filter off to see charts using recorded calories.'
      )
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('widget-grid')).toBeInTheDocument();
  });

  it('also offers the filter when only one of goals or balances fails with a threshold', () => {
    mockUseNutritionAverages.mockImplementationOnce(() => ({
      ...defaultNutritionAverages(),
      minimum: 50,
    }));
    mockUseDailyGoalsRange.mockReturnValue({
      data: { '2026-11-01': { calories: 2000 } },
      isLoading: false,
      isPlaceholderData: false,
      isError: false,
    });
    mockUseCalorieBalanceRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
    renderReports('charts');
    expect(
      screen.getByText(
        'Goal data unavailable. Turn the filter off to see charts using recorded calories.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Exclude days logged below this share of their calorie goal'
      )
    ).toBeInTheDocument();
  });

  it('keeps the charts available without a threshold when goals and balances fail', () => {
    mockUseDailyGoalsRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isPlaceholderData: false,
      isError: true,
    });
    mockUseCalorieBalanceRange.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
    renderReports('charts');
    expect(screen.queryByText('Loading reports...')).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        'Daily status unavailable. Using recorded calories only.'
      )
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Exclude days logged below this share of their calorie goal'
      )
    ).toBeInTheDocument();
  });
});

describe('Reports > Fasting by address', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
    mockUseFastingDataRange.mockImplementation(() => mockLoaded());
  });

  it('shows the report while fasting is on or its choice is loading, not while it is off', () => {
    const { unmount } = renderReports('fasting');
    expect(screen.getByText('Fasting report')).toBeInTheDocument();
    unmount();

    setWebFeatureChoices(undefined);
    const loading = renderReports('fasting');
    expect(screen.getByText('Fasting report')).toBeInTheDocument();
    loading.unmount();

    setWebFeatureChoices({ fasting: false });
    renderReports('fasting');
    expect(screen.queryByText('Fasting report')).not.toBeInTheDocument();
  });

  it('says fasting is off instead of the report, keeps the tab and reads no fasting data', () => {
    setWebFeatureChoices({ fasting: false });
    renderReports('fasting');
    expect(screen.getByText('Fasting is turned off')).toBeInTheDocument();
    expect(screen.getByTestId('search')).toHaveTextContent('tab=fasting');
    expect(mockUseFastingDataRange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(setWebFeatureOn).toHaveBeenCalledWith('fasting', true);
  });

  it("shows the report to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ fasting: false });
    mockActingOnBehalf = true;
    renderReports('fasting');
    expect(screen.getByText('Fasting report')).toBeInTheDocument();
  });

  it('waits for the fasting data only on its own tab', () => {
    mockUseFastingDataRange.mockImplementation(() => ({
      data: undefined,
      isLoading: true,
    }));
    const other = renderReports();
    expect(screen.getByText('Medication report')).toBeInTheDocument();
    expect(mockUseFastingDataRange).not.toHaveBeenCalled();
    other.unmount();

    renderReports('fasting');
    expect(screen.queryByText('Fasting report')).not.toBeInTheDocument();
    expect(screen.getByText('Loading reports...')).toBeInTheDocument();
  });
});
