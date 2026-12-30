import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ReportsTables from '@/pages/Reports/ReportsTables';
import { exportFoodDiary } from '@/utils/reportUtil';
import type { DailyFoodEntry } from '@/types/reports';

jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

let mockVisible = ['caffeine_mg'];
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    loggingLevel: 'ERROR',
    dateFormat: 'MMM dd, yyyy',
    formatDateInUserTimezone: () => 'May 15, 2026',
    nutrientDisplayPreferences: [
      {
        view_group: 'report_tabular',
        platform: 'desktop',
        visible_nutrients: mockVisible,
      },
    ],
    weightUnit: 'kg',
    measurementUnit: 'cm',
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    getEnergyUnitString: () => 'kcal',
    showNetCarbs: false,
  }),
}));

const row = (
  food_name: string,
  caffeine_mg: number,
  is_standalone_caffeine?: boolean
): DailyFoodEntry => ({
  entry_date: '2026-05-15',
  meal_type: 'breakfast',
  quantity: 1,
  unit: 'g',
  food_name,
  caffeine_mg,
  is_standalone_caffeine,
});

const synced = [
  row('Apple Health food', 166, true),
  row('Apple Health food', 166, true),
];

const renderTable = (tabularData: DailyFoodEntry[]) =>
  render(
    <ReportsTables
      tabularData={tabularData}
      exerciseEntries={[]}
      measurementData={[]}
      customCategories={[]}
      customMeasurementsData={[]}
      prData={undefined}
      selectedTable="food"
      onSelectedTableChange={() => {}}
      onExportFoodDiary={() => {}}
      onExportBodyMeasurements={() => {}}
      onExportCustomMeasurements={() => {}}
      onExportExerciseEntries={() => {}}
      customNutrients={[]}
    />
  );

/** The exported CSV as rows of cells, header first. */
const exportCsv = async (tabularData: DailyFoodEntry[]) => {
  let csv: Promise<string> | undefined;
  global.URL.createObjectURL = jest.fn((blob: Blob) => {
    csv = new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(blob);
    });
    return 'blob:test-url';
  });
  global.URL.revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await exportFoodDiary({
    loggingLevel: 'ERROR',
    tabularData,
    energyUnit: 'kcal',
    customNutrients: [],
    startDate: '2026-05-15',
    endDate: '2026-05-15',
    formatDateInUserTimezone: (date) => String(date),
    convertEnergy: (value) => value,
  });
  const lines = (await csv!).split('\n').filter(Boolean);
  return lines.map((line) => line.slice(1, -1).split('","'));
};

/** Caffeine of each exported body row, keyed by its meal and food cells. */
const caffeineRows = async (tabularData: DailyFoodEntry[]) => {
  const [header, ...body] = await exportCsv(tabularData);
  const column = header!.indexOf('Caffeine (mg)');
  return body.map((cells) => [cells[1], cells[2], cells[column]]);
};

beforeEach(() => {
  mockVisible = ['caffeine_mg'];
});

describe('standalone caffeine in the Reports food table', () => {
  it('hides the synced rows and counts them in the total', () => {
    renderTable(synced);

    expect(screen.queryByText('Apple Health food')).not.toBeInTheDocument();
    expect(screen.queryByText('breakfast')).not.toBeInTheDocument();
    expect(screen.getByText('Total')).toBeInTheDocument();
    expect(screen.getByText(/^332/)).toBeInTheDocument();
  });

  it('adds food caffeine to the hidden synced caffeine', () => {
    renderTable([...synced, row('Latte', 80, false)]);

    expect(screen.getByText('Latte')).toBeInTheDocument();
    expect(screen.queryByText('Apple Health food')).not.toBeInTheDocument();
    expect(screen.getByText(/^412/)).toBeInTheDocument();
  });

  it('drops a caffeine-only day when the caffeine column is hidden', () => {
    mockVisible = ['calories'];
    renderTable(synced);

    expect(screen.queryByText('Total')).not.toBeInTheDocument();
  });

  it('lists rows without the flag as before', () => {
    renderTable([row('Apple Health food', 166)]);

    expect(screen.getByText('Apple Health food')).toBeInTheDocument();
  });
});

describe('standalone caffeine in the food diary CSV', () => {
  it('exports only the total for a caffeine-only day', async () => {
    expect(await caffeineRows(synced)).toEqual([['Total', '', '332.00']]);
  });

  it('keeps the food line and totals everything', async () => {
    expect(await caffeineRows([...synced, row('Latte', 80)])).toEqual([
      ['breakfast', 'Latte', '80.00'],
      ['Total', '', '412.00'],
    ]);
  });

  it('exports rows without the flag as before', async () => {
    expect(await caffeineRows([row('Apple Health food', 166)])).toEqual([
      ['breakfast', 'Apple Health food', '166.00'],
      ['Total', '', '166.00'],
    ]);
  });
});
