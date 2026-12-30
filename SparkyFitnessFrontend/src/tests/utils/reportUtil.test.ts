import Papa from 'papaparse';
import {
  exportBodyMeasurements,
  exportCustomMeasurement,
  exportExerciseEntries,
  exportFoodDiary,
  formatCustomChartData,
  resolveCustomCategoryDisplayUnit,
} from '@/utils/reportUtil';
import { toCsvLine } from '@/utils/csvLine';
import { DailyExerciseEntry, DailyFoodEntry } from '@/types/reports';
import { UserCustomNutrient } from '@/types/customNutrient';
import type {
  CheckInMeasurementsResponse,
  CustomCategoriesResponse,
  CustomMeasurementsResponse,
} from '@workspace/shared';

// Mock dependencies
jest.mock('@/i18n', () => ({
  __esModule: true,
  default: {
    t: (
      _key: string,
      defaultValue?: string,
      options?: Record<string, string>
    ) =>
      (defaultValue || _key).replace(
        /{{(\w+)}}/g,
        (match, name) => options?.[name] ?? match
      ),
    use: jest.fn().mockReturnThis(),
    init: jest.fn(),
  },
}));

const mockToast = jest.fn();
jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
  toast: (...args: unknown[]) => mockToast(...args),
}));

describe('exportFoodDiary', () => {
  let createdBlobs: Blob[] = [];

  beforeAll(() => {
    if (!Blob.prototype.text) {
      Blob.prototype.text = function () {
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsText(this);
        });
      };
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    createdBlobs = [];
    jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    global.URL.createObjectURL = jest.fn((blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:test-url';
    });
    global.URL.revokeObjectURL = jest.fn();
  });

  it('exports CSV with correct non-double-scaled nutrient values and asserts CSV content', async () => {
    const appendChildSpy = jest
      .spyOn(document.body, 'appendChild')
      .mockImplementation((node) => node);
    const removeChildSpy = jest
      .spyOn(document.body, 'removeChild')
      .mockImplementation((node) => node);

    // Entry where quantity (120) != serving_size (50)
    // Pre-calculated values in tabularData: calories = 184, protein = 15.6, carbs = 1.4, fat = 12.8
    const sampleEntry: DailyFoodEntry = {
      entry_date: '2026-08-03',
      meal_type: 'breakfast',
      food_name: 'Eggs',
      brand_name: 'Farm Fresh',
      quantity: 120,
      unit: 'g',
      calories: 184,
      protein: 15.6,
      carbs: 1.4,
      fat: 12.8,
      dietary_fiber: 0,
    };

    const mockFormatDate = (date: string | Date) =>
      typeof date === 'string' ? date : '2026-08-03';
    const mockConvertEnergy = (val: number) => val;

    await exportFoodDiary({
      loggingLevel: 'INFO',
      tabularData: [sampleEntry],
      energyUnit: 'kcal',
      customNutrients: [],
      startDate: '2026-08-01',
      endDate: '2026-08-03',
      formatDateInUserTimezone: mockFormatDate,
      convertEnergy: mockConvertEnergy,
      showNetCarbs: false,
    });

    expect(appendChildSpy).toHaveBeenCalled();
    const calls = appendChildSpy.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    const linkElement = calls[0]![0] as HTMLAnchorElement;
    expect(linkElement.download).toContain(
      'food - diary - 2026-08-01 -to - 2026-08-03.csv'
    );

    // Assert CSV content from Blob
    expect(createdBlobs.length).toBe(1);
    const csvContent = await createdBlobs[0]!.text();
    const lines = csvContent.split('\n');

    // Check individual entry row: "2026-08-03","breakfast","Eggs","Farm Fresh","120","g","184","15.6","1.4","12.8",...
    const eggsRow = lines.find((line) => line.includes('"Eggs"'));
    expect(eggsRow).toBeDefined();
    expect(eggsRow).toContain('"184"');
    expect(eggsRow).toContain('"15.6"');
    expect(eggsRow).toContain('"1.4"');
    expect(eggsRow).toContain('"12.8"');

    // Check total row: "2026-08-03","Total","","","","","184","15.6","1.4","12.8",...
    const totalRow = lines.find((line) => line.includes('"Total"'));
    expect(totalRow).toBeDefined();
    expect(totalRow).toContain('"184"');
    expect(totalRow).toContain('"15.6"');

    appendChildSpy.mockRestore();
    removeChildSpy.mockRestore();
  });

  it('writes unknown added sugars as a blank cell and totals the known part', async () => {
    jest.spyOn(document.body, 'appendChild').mockImplementation((node) => node);
    jest.spyOn(document.body, 'removeChild').mockImplementation((node) => node);
    const base = { entry_date: '2026-08-03', meal_type: 'lunch', unit: 'g' };
    await exportFoodDiary({
      loggingLevel: 'INFO',
      tabularData: [
        { ...base, food_name: 'Bread', quantity: 1, added_sugars: null },
        { ...base, food_name: 'Jam', quantity: 1, added_sugars: 0 },
        // A meal with one known (1 g) and one unknown component.
        {
          ...base,
          food_name: 'Stew',
          quantity: 1,
          added_sugars: null,
          known_added_sugars: 1,
        },
      ],
      energyUnit: 'kcal',
      customNutrients: [],
      startDate: '2026-08-03',
      endDate: '2026-08-03',
      formatDateInUserTimezone: (date: string | Date) => String(date),
      convertEnergy: (val: number) => val,
      showNetCarbs: false,
    });

    const lines = (await createdBlobs[0]!.text()).split('\n');
    const cells = (line: string | undefined) =>
      (line ?? '').slice(1, -1).split('","');
    const column = cells(lines[0]).indexOf('Added Sugars (g)');
    const cell = (name: string) =>
      cells(lines.find((line) => line.includes(`"${name}"`)))[column];
    expect(column).toBeGreaterThan(-1);
    expect(cell('Bread')).toBe('');
    expect(cell('Jam')).toBe('0.0');
    expect(cell('Total')).toBe('1.0');
  });

  it('correctly accumulates custom nutrient totals across multiple entries', async () => {
    const appendChildSpy = jest
      .spyOn(document.body, 'appendChild')
      .mockImplementation((node) => node);
    const removeChildSpy = jest
      .spyOn(document.body, 'removeChild')
      .mockImplementation((node) => node);

    const customNutrients: UserCustomNutrient[] = [
      {
        id: '1',
        user_id: 'user1',
        name: 'Caffeine',
        unit: 'mg',
        aliases: [],
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
    ];

    const entry1: DailyFoodEntry = {
      entry_date: '2026-08-03',
      meal_type: 'breakfast',
      food_name: 'Coffee',
      quantity: 1,
      unit: 'cup',
      calories: 5,
      protein: 0.1,
      carbs: 0.8,
      fat: 0,
      Caffeine: 2.0,
    };

    const entry2: DailyFoodEntry = {
      entry_date: '2026-08-03',
      meal_type: 'lunch',
      food_name: 'Energy Drink',
      quantity: 1,
      unit: 'can',
      calories: 10,
      protein: 0,
      carbs: 2.0,
      fat: 0,
      Caffeine: 3.0,
    };

    await exportFoodDiary({
      loggingLevel: 'INFO',
      tabularData: [entry1, entry2],
      energyUnit: 'kcal',
      customNutrients,
      startDate: '2026-08-01',
      endDate: '2026-08-03',
      formatDateInUserTimezone: (d) => String(d),
      convertEnergy: (v) => v,
      showNetCarbs: false,
    });

    expect(createdBlobs.length).toBe(1);
    const csvContent = await createdBlobs[0]!.text();
    const lines = csvContent.split('\n');

    // Total row should have Caffeine accumulated: 2.0 + 3.0 = 5.0
    const totalRow = lines.find((line) => line.includes('"Total"'));
    expect(totalRow).toBeDefined();
    expect(totalRow).toContain('"5.0"');

    appendChildSpy.mockRestore();
    removeChildSpy.mockRestore();
  });

  it('shows error toast if tabularData is empty', async () => {
    await exportFoodDiary({
      loggingLevel: 'INFO',
      tabularData: [],
      energyUnit: 'kcal',
      customNutrients: [],
      startDate: '2026-08-01',
      endDate: '2026-08-03',
      formatDateInUserTimezone: (d) => String(d),
      convertEnergy: (v) => v,
    });

    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: 'destructive',
      })
    );
  });
});

describe('exportBodyMeasurements', () => {
  it('writes values in the units named by the headers', async () => {
    let csv = '';
    jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    jest.spyOn(global, 'Blob').mockImplementation((parts) => {
      csv = String(parts?.[0]);
      return {} as Blob;
    });
    global.URL.createObjectURL = jest.fn(() => 'blob:test-url');
    global.URL.revokeObjectURL = jest.fn();

    await exportBodyMeasurements({
      loggingLevel: 'ERROR',
      startDate: '2026-11-01',
      endDate: '2026-11-09',
      measurementData: [
        { entry_date: '2026-11-09', weight: 80, neck: 40 },
      ] as unknown as CheckInMeasurementsResponse[],
      defaultWeightUnit: 'lbs',
      defaultMeasurementUnit: 'inches',
      formatDateInUserTimezone: (date) => String(date),
      convertWeight: (value) => value * 2,
      convertMeasurement: (value) => value / 2,
    });

    expect(csv).toContain('"Weight (lbs)","Neck (inches)"');
    expect(csv).toContain('"160.0","20.0"');
  });

  it('writes stones and pounds, and feet and inches, as the table shows them', async () => {
    let csv = '';
    jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    jest.spyOn(global, 'Blob').mockImplementation((parts) => {
      csv = String(parts?.[0]);
      return {} as Blob;
    });
    global.URL.createObjectURL = jest.fn(() => 'blob:test-url');
    global.URL.revokeObjectURL = jest.fn();

    await exportBodyMeasurements({
      loggingLevel: 'ERROR',
      startDate: '2026-11-01',
      endDate: '2026-11-09',
      measurementData: [
        { entry_date: '2026-11-09', weight: 80, neck: 40, height: 178 },
      ] as unknown as CheckInMeasurementsResponse[],
      defaultWeightUnit: 'st_lbs',
      defaultMeasurementUnit: 'ft_in',
      formatDateInUserTimezone: (date) => String(date),
      convertWeight: (value) => value,
      convertMeasurement: (value, _from, to) => (to === 'cm' ? value : NaN),
    });

    expect(csv).toContain('Neck (cm)');
    expect(csv).toContain('"12st 8.4lbs","40.0"');
    expect(csv).toContain(`"5'10.1"""`);
  });
});

describe('exportExerciseEntries', () => {
  it('writes set weights in the user unit and escapes quotes in notes', async () => {
    let csv = '';
    jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    jest.spyOn(global, 'Blob').mockImplementation((parts) => {
      csv = String(parts?.[0]);
      return {} as Blob;
    });
    global.URL.createObjectURL = jest.fn(() => 'blob:test-url');
    global.URL.revokeObjectURL = jest.fn();

    await exportExerciseEntries({
      loggingLevel: 'ERROR',
      energyUnit: 'kcal',
      exerciseEntries: [
        {
          entry_date: '2026-11-02',
          duration_minutes: 45,
          calories_burned: 300,
          notes: 'felt "strong", PR',
          exercises: { name: 'Bench Press', category: 'strength' },
          sets: [{ set_number: 1, reps: 5, weight: 100 }],
        },
      ] as unknown as DailyExerciseEntry[],
      startDate: '2026-11-01',
      endDate: '2026-11-09',
      formatDateInUserTimezone: (date) => String(date),
      convertEnergy: (value) => value,
      defaultWeightUnit: 'lbs',
      convertWeight: (value) => value * 2,
    });

    expect(csv).toContain('"Weight (lbs)"');
    expect(csv).toContain('"200","felt ""strong"", PR"');
  });
});

describe('toCsvLine', () => {
  it('quotes every cell and doubles the quotes inside one', () => {
    expect(toCsvLine(['12" sub', 'plain', 3, 0])).toBe(
      '"12"" sub","plain","3","0"'
    );
  });

  it('writes an empty cell for null and undefined', () => {
    expect(toCsvLine([null, undefined, ''])).toBe('"","",""');
  });

  // CWE-1236: a spreadsheet runs a cell starting with =, +, -, @, a tab or a
  // carriage return as a formula, even inside quotes.
  it('puts an apostrophe before a cell a spreadsheet would run as a formula', () => {
    expect(
      toCsvLine([
        '=HYPERLINK("http://x","y")',
        '+1+1',
        '-2+3',
        '@SUM(A1)',
        '\t=1',
        '\r=1',
        '\n=1',
        '\uFF1D1+1',
        '\uFF20SUM(A1)',
      ])
    ).toBe(
      `"'=HYPERLINK(""http://x"",""y"")","'+1+1","'-2+3","'@SUM(A1)","'\t=1","'\r=1","'\n=1","'\uFF1D1+1","'\uFF20SUM(A1)"`
    );
  });

  it('leaves plain numbers, negative ones included, as numbers', () => {
    expect(toCsvLine([-5, '-0.5', '+3', '1e3', -1.25, '.5'])).toBe(
      '"-5","-0.5","+3","1e3","-1.25",".5"'
    );
  });

  // The same rule as the Papa.unparse exports (escapeSpreadsheetFormula in
  // @workspace/shared), so a number with a decimal comma stays a number too.
  it('follows the shared spreadsheet formula rule', () => {
    expect(toCsvLine(['-250,5', '-1h 30m', '-'])).toBe(
      `"-250,5","'-1h 30m","'-"`
    );
  });
});

// Runs the custom measurement export and returns the CSV it would download.
const exportCustomCsv = async (
  categoryName: string,
  value: string
): Promise<string> => {
  let csv = '';
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  jest.spyOn(global, 'Blob').mockImplementation((parts) => {
    csv = String(parts?.[0]);
    return {} as Blob;
  });
  global.URL.createObjectURL = jest.fn(() => 'blob:test-url');
  global.URL.revokeObjectURL = jest.fn();

  await exportCustomMeasurement({
    loggingLevel: 'ERROR',
    startDate: '2026-05-15',
    endDate: '2026-05-15',
    category: {
      id: 'cat-1',
      name: categoryName,
      measurement_type: 'JSON',
    } as unknown as CustomCategoriesResponse,
    customMeasurementsData: [
      {
        category_id: 'cat-1',
        entry_date: '2026-05-15',
        entry_timestamp: undefined,
        value,
      } as unknown as CustomMeasurementsResponse,
    ],
    formatDateInUserTimezone: () => 'May 15, 2026',
  });
  return csv;
};

describe('exportCustomMeasurement', () => {
  // #3848: Garmin's "Raw Stress Data" is full of quotes, which used to end the
  // value cell early and break the file.
  it('keeps a stored data series as one cell, whole', async () => {
    const series =
      '{"{\\"time\\":\\"2026-05-15T00:00:00+00:00\\",\\"stress_level\\":30}",' +
      '"{\\"time\\":\\"2026-05-15T00:03:00+00:00\\",\\"stress_level\\":32}"}';

    const csv = await exportCustomCsv('Raw Stress Data', series);

    const parsed = Papa.parse<string[]>(csv, { skipEmptyLines: true });
    expect(parsed.errors).toEqual([]);
    expect(parsed.data).toHaveLength(2);
    expect(parsed.data[1]).toEqual(['May 15, 2026', '', series]);
  });

  // CWE-1236: a value someone else could have written (a shared category's
  // entry) must not open as a live formula in the spreadsheet.
  it('writes a formula-like value as text', async () => {
    const csv = await exportCustomCsv('Notes', '=HYPERLINK("http://x","y")');

    const parsed = Papa.parse<string[]>(csv, { skipEmptyLines: true });
    expect(parsed.errors).toEqual([]);
    expect(parsed.data[1]).toEqual([
      'May 15, 2026',
      '',
      `'=HYPERLINK("http://x","y")`,
    ]);
  });
});

describe('formatCustomChartData', () => {
  const reading = (
    entry_date: string,
    entry_timestamp: string,
    value: number,
    source: string,
    entry_hour: number | null = null
  ) =>
    ({
      category_id: 'cat-1',
      entry_date,
      entry_hour,
      entry_timestamp,
      value,
      notes: null,
      source,
    }) as unknown as CustomMeasurementsResponse;

  const format = (frequency: string, rows: CustomMeasurementsResponse[]) =>
    formatCustomChartData(
      {
        id: 'cat-1',
        name: 'Sample Metric',
        measurement_type: 'units',
        frequency,
      } as unknown as CustomCategoriesResponse,
      rows,
      'ERROR',
      (value) => value,
      'cm'
    );

  it('keeps each reading source for hourly and all-readings categories', () => {
    const points = format('All', [
      reading('2026-03-01', '2026-03-01T08:00:00Z', 10, 'manual', 8),
      reading('2026-03-01', '2026-03-01T09:00:00Z', 11, 'withings', 9),
    ]);
    expect(points.map((p) => p.source)).toEqual(['manual', 'withings']);
  });

  it('keeps the source of the latest reading kept for a daily category', () => {
    const points = format('Daily', [
      reading('2026-03-01', '2026-03-01T08:00:00Z', 10, 'manual'),
      reading('2026-03-01', '2026-03-01T20:00:00Z', 12, 'withings'),
      reading('2026-03-02', '2026-03-02T08:00:00Z', 13, 'manual'),
    ]);
    expect(points).toEqual([
      { date: '2026-03-01', value: 12, notes: null, source: 'withings' },
      { date: '2026-03-02', value: 13, notes: null, source: 'manual' },
    ]);
  });

  it('converts kg categories using weight conversion instead of length conversion', () => {
    const convertMeasurement = jest.fn((v: number) => v / 2.54);
    const convertWeight = jest.fn((v: number) => v * 2.20462);
    const points = formatCustomChartData(
      {
        id: 'cat-mass',
        name: 'Fat Free Mass',
        measurement_type: 'kg',
        frequency: 'Daily',
      } as unknown as CustomCategoriesResponse,
      [reading('2026-03-01', '2026-03-01T08:00:00Z', 60, 'Withings')],
      'ERROR',
      convertMeasurement,
      'inches',
      convertWeight,
      'lbs'
    );
    expect(convertMeasurement).not.toHaveBeenCalled();
    expect(convertWeight).toHaveBeenCalledWith(60, 'kg', 'lbs');
    expect(points[0]?.value).toBeCloseTo(132.277, 2);
  });

  it('converts cm categories to inches when preference is ft_in', () => {
    const convertMeasurement = jest.fn((v: number) => v / 2.54);
    const points = formatCustomChartData(
      {
        id: 'cat-len',
        name: 'Stride',
        measurement_type: 'cm',
        frequency: 'Daily',
      } as unknown as CustomCategoriesResponse,
      [reading('2026-03-01', '2026-03-01T08:00:00Z', 100, 'manual')],
      'ERROR',
      convertMeasurement,
      'ft_in'
    );
    expect(convertMeasurement).toHaveBeenCalledWith(100, 'cm', 'inches');
    expect(points[0]?.value).toBeCloseTo(39.37, 2);
  });

  it('converts metric-stored legacy web aliases (lbs, st_lbs, inches, ft_in) consistently with Check-In', () => {
    const convertMeasurement = jest.fn(
      (v: number, _from: string, to: string) => (to === 'inches' ? v / 2.54 : v)
    );
    const convertWeight = jest.fn((v: number, _from: string, to: string) =>
      to === 'lbs' ? v * 2.20462 : v
    );

    // Bicep category labeled `inches`: Check-In stores 15 in as 38.1 cm.
    const bicepIn = formatCustomChartData(
      {
        id: 'cat-bicep',
        name: 'Bicep',
        measurement_type: 'inches',
        frequency: 'Daily',
      } as unknown as CustomCategoriesResponse,
      [reading('2026-03-01', '2026-03-01T08:00:00Z', 38.1, 'manual')],
      'ERROR',
      convertMeasurement,
      'inches',
      convertWeight,
      'lbs'
    );
    expect(convertMeasurement).toHaveBeenCalledWith(38.1, 'cm', 'inches');
    expect(bicepIn[0]?.value).toBeCloseTo(15, 2);

    const ftInPoints = formatCustomChartData(
      {
        id: 'cat-ft',
        name: 'Reach',
        measurement_type: 'ft_in',
        frequency: 'Daily',
      } as unknown as CustomCategoriesResponse,
      [reading('2026-03-01', '2026-03-01T08:00:00Z', 100, 'manual')],
      'ERROR',
      convertMeasurement,
      'cm',
      convertWeight,
      'kg'
    );
    expect(convertMeasurement).toHaveBeenCalledWith(100, 'cm', 'cm');
    expect(ftInPoints[0]?.value).toBe(100);

    for (const weightAlias of ['lbs', 'st_lbs']) {
      const points = formatCustomChartData(
        {
          id: `cat-${weightAlias}`,
          name: `Mass ${weightAlias}`,
          measurement_type: weightAlias,
          frequency: 'Daily',
        } as unknown as CustomCategoriesResponse,
        [reading('2026-03-01', '2026-03-01T08:00:00Z', 60, 'Withings')],
        'ERROR',
        convertMeasurement,
        'inches',
        convertWeight,
        'lbs'
      );
      expect(convertWeight).toHaveBeenCalledWith(60, 'kg', 'lbs');
      expect(points[0]?.value).toBeCloseTo(132.277, 2);
    }
  });

  it('does not assume length, distance, or literal lb/in categories are stored in metric', () => {
    const convertMeasurement = jest.fn((v: number) => v / 2.54);
    const convertWeight = jest.fn((v: number) => v * 2.20462);
    for (const measurementType of ['length', 'distance', 'lb', 'in']) {
      const points = formatCustomChartData(
        {
          id: `cat-${measurementType}`,
          name: `Test ${measurementType}`,
          measurement_type: measurementType,
          frequency: 'Daily',
        } as unknown as CustomCategoriesResponse,
        [reading('2026-03-01', '2026-03-01T08:00:00Z', 132.28, 'manual')],
        'ERROR',
        convertMeasurement,
        'inches',
        convertWeight,
        'lbs'
      );
      expect(points[0]?.value).toBeCloseTo(132.28, 2);
    }
    expect(convertMeasurement).not.toHaveBeenCalled();
    expect(convertWeight).not.toHaveBeenCalled();
  });

  it('resolves display units consistently for charts and parent widget titles', () => {
    expect(resolveCustomCategoryDisplayUnit('kg', 'cm', 'lbs')).toBe('lbs');
    expect(resolveCustomCategoryDisplayUnit('kg', 'cm', 'st_lbs')).toBe('lbs');
    expect(resolveCustomCategoryDisplayUnit('lbs', 'cm', 'kg')).toBe('kg');
    expect(resolveCustomCategoryDisplayUnit('lbs', 'cm')).toBe('kg');
    expect(resolveCustomCategoryDisplayUnit(' LBS ', 'cm', 'kg')).toBe('kg');
    expect(resolveCustomCategoryDisplayUnit('st_lbs', 'cm', 'lbs')).toBe('lbs');
    expect(resolveCustomCategoryDisplayUnit('cm', 'ft_in', 'kg')).toBe(
      'inches'
    );
    expect(resolveCustomCategoryDisplayUnit('inches', 'cm', 'kg')).toBe('cm');
    expect(resolveCustomCategoryDisplayUnit(' Inches ', 'cm', 'kg')).toBe('cm');
    expect(resolveCustomCategoryDisplayUnit('ft_in', 'inches', 'kg')).toBe(
      'inches'
    );
    expect(resolveCustomCategoryDisplayUnit('length', 'inches', 'lbs')).toBe(
      'length'
    );
    expect(resolveCustomCategoryDisplayUnit('lb', 'cm', 'kg')).toBe('lb');
    expect(resolveCustomCategoryDisplayUnit('in', 'cm', 'kg')).toBe('in');
  });
});
