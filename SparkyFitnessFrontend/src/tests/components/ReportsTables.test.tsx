import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import ReportsTables, {
  type TableFilterValue,
} from '@/pages/Reports/ReportsTables';
import type { DailyExerciseEntry } from '@/types/reports';
import type {
  CustomCategoriesResponse,
  CustomMeasurementsResponse,
} from '@workspace/shared';

let mockShowNetCarbs = false;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      defaultValue?:
        | string
        | {
            count?: number;
            defaultValue_one?: string;
            defaultValue_other?: string;
          }
    ): string => {
      if (typeof defaultValue === 'string') return defaultValue;
      if (!defaultValue) return key;
      const { count, defaultValue_one, defaultValue_other } = defaultValue;
      const text = (count === 1 ? defaultValue_one : defaultValue_other) ?? key;
      return text.replace('{{count}}', String(count));
    },
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    loggingLevel: 'ERROR',
    dateFormat: 'MMM dd, yyyy',
    formatDateInUserTimezone: () => 'May 15, 2026',
    nutrientDisplayPreferences: [
      {
        view_group: 'report_tabular',
        platform: 'desktop',
        visible_nutrients: ['carbs'],
      },
    ],
    weightUnit: 'lbs',
    measurementUnit: 'in',
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    getEnergyUnitString: () => 'kcal',
    showNetCarbs: mockShowNetCarbs,
  }),
}));

jest.mock('@/hooks/use-mobile', () => ({
  useIsMobile: () => false,
}));

const baseEntry = {
  entry_date: '2026-05-15',
  meal_type: 'breakfast',
  quantity: 1,
  unit: 'g',
  food_name: 'Test Food',
  carbs: 30,
  dietary_fiber: 8,
  calories: 0,
  protein: 0,
  fat: 0,
};

const durationOnlyExerciseEntry = {
  id: 'entry-1',
  entry_date: '2026-05-15',
  duration_minutes: 3,
  calories_burned: 20,
  exercises: { id: 'exercise-1', name: 'Plank' },
  sets: [
    {
      id: 'set-1',
      set_number: 1,
      set_type: 'Working Set',
      reps: null,
      weight: null,
      duration: 45,
    },
  ],
} as unknown as DailyExerciseEntry;

const renderTable = (
  exerciseEntries: DailyExerciseEntry[] = [],
  initialTable: TableFilterValue = 'all'
) => {
  const Wrapper = () => {
    const [selectedTable, setSelectedTable] =
      useState<TableFilterValue>(initialTable);
    return (
      <ReportsTables
        tabularData={[baseEntry]}
        exerciseEntries={exerciseEntries}
        measurementData={[]}
        customCategories={[]}
        customMeasurementsData={[]}
        prData={undefined}
        selectedTable={selectedTable}
        onSelectedTableChange={setSelectedTable}
        onExportFoodDiary={() => {}}
        onExportBodyMeasurements={() => {}}
        onExportCustomMeasurements={() => {}}
        onExportExerciseEntries={() => {}}
        customNutrients={[]}
      />
    );
  };
  return render(<Wrapper />);
};

describe('ReportsTables net carbs', () => {
  beforeEach(() => {
    mockShowNetCarbs = false;
  });

  it('renders the Carbohydrates column with total carbs by default', () => {
    renderTable();
    expect(screen.getByText('Carbohydrates (g)')).toBeInTheDocument();
    const cells = screen.getAllByRole('cell');
    const carbsCell = cells.find((c) => within(c).queryByText('30.0') !== null);
    expect(carbsCell).toBeDefined();
  });

  it('renders the Net Carbs column and subtracts fiber when enabled', () => {
    mockShowNetCarbs = true;
    renderTable();
    expect(screen.getByText('Net Carbs (g)')).toBeInTheDocument();
    expect(screen.queryByText('Carbohydrates (g)')).not.toBeInTheDocument();
    const cells = screen.getAllByRole('cell');
    const netCell = cells.find((c) => within(c).queryByText('22.0') !== null);
    expect(netCell).toBeDefined();
  });
});

describe('ReportsTables duration-only exercise sets', () => {
  it('renders a dash for the rep range instead of a bogus 0 - 0', () => {
    renderTable([durationOnlyExerciseEntry]);

    const cells = screen.getAllByRole('cell');
    expect(cells.some((c) => c.textContent === '-')).toBe(true);
    expect(cells.some((c) => c.textContent?.includes('0 - 0'))).toBe(false);
    expect(cells.some((c) => c.textContent?.includes('NaN'))).toBe(false);
  });

  it('renders dashes for avg weight and tonnage instead of a bogus 0 lbs', () => {
    renderTable([durationOnlyExerciseEntry]);

    const cells = screen.getAllByRole('cell');
    expect(cells.some((c) => c.textContent?.includes('lbs'))).toBe(false);
    // Rep range, avg weight, and tonnage all fall back to the dash.
    expect(
      cells.filter((c) => c.textContent === '-').length
    ).toBeGreaterThanOrEqual(3);
  });
});

describe('ReportsTables volume counting (#3157)', () => {
  const dumbbellEntry = (loadConvention?: string) =>
    ({
      id: 'entry-db',
      entry_date: '2026-05-15',
      duration_minutes: 20,
      calories_burned: 100,
      exercises: {
        id: 'exercise-db',
        name: 'Dumbbell Press',
        modality: 'weight_reps',
        load_convention: loadConvention,
      },
      sets: [1, 2, 3].map((n) => ({
        id: `set-${n}`,
        set_number: n,
        set_type: 'Working Set',
        reps: 10,
        weight: 20,
      })),
    }) as unknown as DailyExerciseEntry;

  const tonnage = (entry: DailyExerciseEntry) => {
    const { unmount } = renderTable([entry]);
    const weights = screen
      .getAllByRole('cell')
      .map((c) => c.textContent ?? '')
      .filter((text) => text.includes('lbs'))
      .map((text) => parseFloat(text.replace(/,/g, '')));
    unmount();
    return Math.max(...weights);
  };

  it('counts both dumbbells for a per-hand exercise, and one load otherwise', () => {
    const total = tonnage(dumbbellEntry());
    expect(tonnage(dumbbellEntry('total'))).toBeCloseTo(total, 0);
    expect(tonnage(dumbbellEntry('per_hand'))).toBeCloseTo(total * 2, 0);
  });

  it('counts both sides of a per-side set logged once, but not a set marked left', () => {
    const total = tonnage(dumbbellEntry());
    expect(tonnage(dumbbellEntry('per_side'))).toBeCloseTo(total * 2, 0);
    const marked = dumbbellEntry('per_side');
    marked.sets = marked.sets.map((set) => ({ ...set, side: 'left' }));
    expect(tonnage(marked)).toBeCloseTo(total, 0);
  });
});

describe('ReportsTables table type filter', () => {
  it('renders all tables by default', () => {
    renderTable();
    expect(screen.getByText('Food Diary Table')).toBeInTheDocument();
    expect(screen.getByText('Exercise Entries Table')).toBeInTheDocument();
    expect(screen.getByText('Body Measurements Table')).toBeInTheDocument();
  });

  it('shows only the selected table when a filter is chosen', async () => {
    renderTable();

    fireEvent.click(screen.getByRole('combobox'));
    const option = await screen.findByRole('option', {
      name: /body measurements/i,
    });
    fireEvent.click(option);

    expect(
      screen.getAllByText('Body Measurements Table').length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('Food Diary Table')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Exercise Entries Table')
    ).not.toBeInTheDocument();
  });

  it('shows only the selected custom category when filtered', async () => {
    const customCategory = {
      id: 'cat-hr',
      name: 'Heart Rate',
      display_name: 'Heart Rate',
      measurement_type: 'bpm',
    } as unknown as CustomCategoriesResponse;
    const customMeasurement = {
      category_id: 'cat-hr',
      entry_date: '2026-05-15',
      entry_timestamp: null,
      value: '72',
      notes: null,
    } as unknown as CustomMeasurementsResponse;

    const Wrapper = () => {
      const [selectedTable, setSelectedTable] =
        useState<TableFilterValue>('all');
      return (
        <ReportsTables
          tabularData={[baseEntry]}
          exerciseEntries={[]}
          measurementData={[]}
          customCategories={[customCategory]}
          customMeasurementsData={[customMeasurement]}
          prData={undefined}
          selectedTable={selectedTable}
          onSelectedTableChange={setSelectedTable}
          onExportFoodDiary={() => {}}
          onExportBodyMeasurements={() => {}}
          onExportCustomMeasurements={() => {}}
          onExportExerciseEntries={() => {}}
          customNutrients={[]}
        />
      );
    };
    render(<Wrapper />);

    expect(screen.getByText('Food Diary Table')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox'));
    const option = await screen.findByRole('option', {
      name: /heart rate/i,
    });
    fireEvent.click(option);

    expect(screen.queryByText('Food Diary Table')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Exercise Entries Table')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Body Measurements Table')
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByText('Heart Rate (bpm)').length
    ).toBeGreaterThanOrEqual(1);
  });
});

// #3848: Garmin's "Raw Stress Data" holds a whole day of readings in one text
// value. The table says how many readings a day has instead of printing them.
describe('ReportsTables raw data series', () => {
  const stressCategory = {
    id: 'cat-stress',
    name: 'Raw Stress Data',
    display_name: null,
    measurement_type: 'JSON',
    data_type: 'text',
  } as unknown as CustomCategoriesResponse;
  // The PostgreSQL array literal Garmin syncs store today.
  const storedSeries =
    '{"{\\"time\\":\\"2026-05-15T00:00:00+00:00\\",\\"stress_level\\":30}",' +
    '"{\\"time\\":\\"2026-05-15T00:03:00+00:00\\",\\"stress_level\\":32}",' +
    '"{\\"time\\":\\"2026-05-15T00:06:00+00:00\\",\\"stress_level\\":25}"}';

  const renderStressTable = (values: string[]) =>
    render(
      <ReportsTables
        tabularData={[]}
        exerciseEntries={[]}
        measurementData={[]}
        customCategories={[stressCategory]}
        customMeasurementsData={values.map(
          (value, index) =>
            ({
              id: `m-${index}`,
              category_id: 'cat-stress',
              entry_date: '2026-05-15',
              entry_timestamp: null,
              value,
              notes: 'Source: Garmin',
            }) as unknown as CustomMeasurementsResponse
        )}
        prData={undefined}
        selectedTable="category:cat-stress"
        onSelectedTableChange={() => {}}
        onExportFoodDiary={() => {}}
        onExportBodyMeasurements={() => {}}
        onExportCustomMeasurements={() => {}}
        onExportExerciseEntries={() => {}}
        customNutrients={[]}
      />
    );

  it('shows the number of readings instead of the stored series', () => {
    renderStressTable([storedSeries]);

    expect(screen.getByText('Data series, 3 readings')).toBeInTheDocument();
    expect(screen.queryByText(/stress_level/)).not.toBeInTheDocument();
    expect(screen.getByText('Source: Garmin')).toBeInTheDocument();
  });

  it('names the table and its value column without the JSON unit', () => {
    renderStressTable([storedSeries]);

    expect(screen.queryByText(/\(JSON\)/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('columnheader', { name: 'Value' })
    ).toBeInTheDocument();
  });

  it('prints a long bracketed note of an ordinary text category as it is', () => {
    const journal = {
      id: 'cat-journal',
      name: 'Journal',
      display_name: null,
      measurement_type: 'N/A',
      data_type: 'text',
    } as unknown as CustomCategoriesResponse;
    const note = `[Morning] ${'slept badly and woke up twice. '.repeat(10)}`;
    render(
      <ReportsTables
        tabularData={[]}
        exerciseEntries={[]}
        measurementData={[]}
        customCategories={[journal]}
        customMeasurementsData={[
          {
            id: 'j1',
            category_id: 'cat-journal',
            entry_date: '2026-05-15',
            entry_timestamp: null,
            value: note,
            notes: null,
          } as unknown as CustomMeasurementsResponse,
        ]}
        prData={undefined}
        selectedTable="category:cat-journal"
        onSelectedTableChange={() => {}}
        onExportFoodDiary={() => {}}
        onExportBodyMeasurements={() => {}}
        onExportCustomMeasurements={() => {}}
        onExportExerciseEntries={() => {}}
        customNutrients={[]}
      />
    );

    expect(note.length).toBeGreaterThan(200);
    expect(screen.getByText(note.trim())).toBeInTheDocument();
    expect(screen.queryByText(/Data series/)).not.toBeInTheDocument();
  });

  it('says data series when no readings can be read', () => {
    renderStressTable(['not a series']);

    expect(screen.getByText('Data series')).toBeInTheDocument();
    expect(screen.queryByText('not a series')).not.toBeInTheDocument();
  });
});

describe('ReportsTables measured rest (#2840)', () => {
  const benchSets = [
    {
      id: 'bench-1',
      set_number: 1,
      set_type: 'normal',
      reps: 5,
      weight: 60,
      rest_time: 90,
      completed_at: '2026-05-15T10:00:00.000Z',
      started_at: null,
    },
    {
      id: 'bench-2',
      set_number: 2,
      set_type: 'normal',
      reps: 5,
      weight: 60,
      rest_time: 90,
      completed_at: '2026-05-15T10:03:00.000Z',
      started_at: '2026-05-15T10:02:10.000Z',
    },
  ];
  // The session also carries the squat that followed the last bench set.
  const session = {
    sets: [
      { completed_at: '2026-05-15T12:00:00+02:00', started_at: null },
      {
        completed_at: '2026-05-15T12:03:00+02:00',
        started_at: '2026-05-15T12:02:10+02:00',
      },
      {
        completed_at: '2026-05-15T12:06:00+02:00',
        started_at: '2026-05-15T12:05:00+02:00',
      },
    ],
  };
  const entry = (overrides: object = {}) =>
    ({
      id: 'entry-bench',
      entry_date: '2026-05-15',
      duration_minutes: 10,
      calories_burned: 50,
      exercises: { id: 'exercise-bench', name: 'Bench Press' },
      sets: benchSets,
      session,
      ...overrides,
    }) as unknown as DailyExerciseEntry;

  const renderRests = (exerciseEntry: DailyExerciseEntry) => {
    renderTable([exerciseEntry], 'exercise');
    const headers = screen.getAllByRole('columnheader');
    const column = (name: string) =>
      headers.findIndex((header) => header.textContent === name);
    const planned = column('Rest (s)');
    const actual = column('Actual rest (s)');
    const entryRow = screen.getByText('Bench Press').closest('tr')!;
    fireEvent.click(within(entryRow).getByRole('button'));
    const rows = screen.getAllByRole('row').slice(1);
    return rows.map((row) => {
      const cells = within(row).getAllByRole('cell');
      return [cells[planned]?.textContent, cells[actual]?.textContent];
    });
  };

  it('shows the measured rest next to the planned one, across exercises', () => {
    expect(renderRests(entry())).toEqual([
      ['180', '250'],
      ['90', '130'],
      ['90', '120'],
    ]);
  });

  it('measures within the entry when it belongs to no workout', () => {
    expect(renderRests(entry({ session: null }))).toEqual([
      ['180', '130'],
      ['90', '130'],
      ['90', '-'],
    ]);
  });

  it('shows a dash and keeps the planned rest when no start was recorded', () => {
    const sets = benchSets.map(({ started_at: _start, ...set }) => set);
    expect(renderRests(entry({ sets, session: { sets } }))).toEqual([
      ['180', '-'],
      ['90', '-'],
      ['90', '-'],
    ]);
  });
});
