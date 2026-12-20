import { cloneElement, type ReactElement, type ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import CustomMeasurementChart from '@/pages/Reports/CustomCategoryReport';
import { MAX_SOURCE_MARKER_READINGS } from '@/utils/readingSourceMarkers';
import type {
  CustomCategoriesResponse,
  CustomMeasurementsResponse,
} from '@workspace/shared';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (_k: string, d?: string, vars?: Record<string, unknown>) =>
      (d || _k).replace(/{{(\w+)}}/g, (m, name) =>
        vars && name in vars ? String(vars[name]) : m
      ),
  }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    measurementUnit: 'cm',
    convertMeasurement: (val: number) => val,
    loggingLevel: 'ERROR',
    chartScaleMode: 'point',
    formatDateInUserTimezone: (d: unknown) => String(d),
  }),
}));

jest.mock('@/components/ZoomableChart', () => ({
  __esModule: true,
  default: ({
    children,
  }: {
    children: (isMax: boolean, zoom: number) => ReactNode;
  }) => children(false, 1),
}));

type TooltipContent = (props: {
  active: boolean;
  payload: { payload: Record<string, unknown> }[];
  label: unknown;
}) => ReactNode;
let tooltipContent: TooltipContent | undefined;

// Give the chart a real size so recharts lays out its dots, and keep the
// tooltip renderer so a hovered reading can be rendered directly.
jest.mock('recharts', () => {
  const actual = jest.requireActual('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children as ReactElement<Record<string, unknown>>, {
        width: 800,
        height: 300,
      }),
    Tooltip: ({ content }: { content: TooltipContent }) => {
      tooltipContent = content;
      return null;
    },
  };
});

const category = {
  id: 'cat-1',
  name: 'Sample Metric',
  display_name: null,
  measurement_type: 'units',
  frequency: 'Daily',
} as unknown as CustomCategoriesResponse;

const day = (i: number) => {
  const date = new Date(Date.UTC(2031, 0, 1 + i));
  return date.toISOString().slice(0, 10);
};

const readings = (count: number, sources: string[]) =>
  Array.from(
    { length: count },
    (_, i) =>
      ({
        category_id: 'cat-1',
        entry_date: day(i),
        entry_hour: null,
        entry_timestamp: `${day(i)}T08:00:00Z`,
        value: 40 + (i % 5),
        notes: null,
        source: sources[i % sources.length],
      }) as unknown as CustomMeasurementsResponse
  );

const markers = (container: HTMLElement) =>
  container.querySelectorAll('path[data-source-shape]');

beforeEach(() => {
  tooltipContent = undefined;
});

it('marks each reading by source shape and lists the sources', async () => {
  const { container } = render(
    <CustomMeasurementChart
      category={category}
      data={readings(12, ['manual', 'withings', 'Health Connect'])}
    />
  );

  await waitFor(() => expect(markers(container)).toHaveLength(12));
  const shapes = [...markers(container)].map((m) =>
    m.getAttribute('data-source-shape')
  );
  // Alphabetical: Health Connect, Sparky (manual), Withings.
  expect(shapes.slice(0, 3)).toEqual(['triangle', 'square', 'circle']);
  expect(markers(container)[0]).toHaveAttribute('aria-hidden', 'true');
  expect(markers(container)[0]).toHaveAttribute('pointer-events', 'none');

  const legend = screen.getByTestId('reading-source-legend');
  expect(legend).toHaveTextContent('Sources:Health ConnectSparkyWithings');
  expect(legend.querySelectorAll('svg[data-source-shape]')).toHaveLength(3);
});

it('names the source of a hovered reading', () => {
  render(
    <CustomMeasurementChart
      category={category}
      data={readings(2, ['withings'])}
    />
  );
  expect(tooltipContent).toBeDefined();
  render(
    <>
      {tooltipContent!({
        active: true,
        payload: [{ payload: { value: 41, source: 'withings' } }],
        label: '2031-01-02',
      })}
      {tooltipContent!({
        active: true,
        payload: [{ payload: { value: 42, source: '' } }],
        label: '2031-01-03',
      })}
    </>
  );
  expect(screen.getAllByText(/^Source:/)).toHaveLength(1);
  expect(screen.getByText('Source: Withings')).toBeInTheDocument();
});

it('keeps a single-source chart without markers or legend', async () => {
  const { container } = render(
    <CustomMeasurementChart
      category={category}
      data={readings(12, ['manual'])}
    />
  );
  await waitFor(() =>
    expect(container.querySelector('.recharts-line-curve')).not.toBeNull()
  );
  expect(markers(container)).toHaveLength(0);
  expect(screen.queryByTestId('reading-source-legend')).toBeNull();
});

it('lists the sources without markers above the cap', async () => {
  const { container } = render(
    <CustomMeasurementChart
      category={category}
      data={readings(MAX_SOURCE_MARKER_READINGS + 1, ['manual', 'withings'])}
    />
  );
  await waitFor(() =>
    expect(container.querySelector('.recharts-line-curve')).not.toBeNull()
  );
  expect(markers(container)).toHaveLength(0);
  const legend = screen.getByTestId('reading-source-legend');
  expect(legend).toHaveTextContent('Sources:Sparky, Withings');
  expect(legend.querySelector('svg')).toBeNull();
});
