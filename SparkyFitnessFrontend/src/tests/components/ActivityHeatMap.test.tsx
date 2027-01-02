import { act, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { encodeMapLine, type ActivityMapItem } from '@workspace/shared';
import { ActivityHeatMap } from '@/components/ExerciseCharts/ActivityHeatMap';
import { useActivityMap } from '@/hooks/Exercises/useActivityMap';

const mockPolyline = jest.fn();
let mockClick: ((event: unknown) => void) | undefined;

jest.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="map">{children}</div>
  ),
  TileLayer: () => null,
  Pane: ({ name, children }: { name: string; children?: React.ReactNode }) => (
    <div data-testid={name}>{children}</div>
  ),
  Polyline: (props: unknown) => {
    mockPolyline(props);
    return <div data-testid="line" />;
  },
  useMap: () => ({ fitBounds: jest.fn() }),
  useMapEvents: (handlers: { click: (event: unknown) => void }) => {
    mockClick = handlers.click;
    return { containerPointToLatLng: () => ({}) };
  },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (
      _key: string,
      defaultValue: string,
      options?: Record<string, unknown>
    ) =>
      Object.entries(options ?? {}).reduce(
        (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
        defaultValue
      ),
  }),
}));
jest.mock('@/hooks/Exercises/useActivityMap');
jest.mock('@/pages/Reports/ActivityReportVisualizer', () => ({
  __esModule: true,
  default: ({ exerciseEntryId }: { exerciseEntryId: string }) => (
    <div>details of {exerciseEntryId}</div>
  ),
}));

const activity = (
  id: string,
  entry_date: string,
  lat: number,
  distance_km = 10
): ActivityMapItem => ({
  exercise_entry_id: id,
  entry_date,
  name: `Run ${id}`,
  sport: 'running',
  source: 'garmin',
  distance_km,
  // A straight street, about 1.7 km long.
  lines: [
    encodeMapLine([
      { lat, lon: -74 },
      { lat, lon: -73.98 },
    ]),
  ],
});

const show = (activities: ActivityMapItem[], pendingCount = 0) => {
  jest.mocked(useActivityMap).mockReturnValue({
    data: { activities, pendingCount },
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useActivityMap>);
  return render(
    <ActivityHeatMap
      today="2026-12-30"
      distanceUnit="miles"
      convertDistance={(km) => km * 0.621371}
      formatDay={(day) => day}
    />
  );
};
/** Clicks the map at a place, with a tolerance of 30 m. */
const clickMap = (lat: number, lon: number) =>
  act(() =>
    mockClick!({
      latlng: { lat, lng: lon, distanceTo: () => 30 },
      containerPoint: { x: 0, y: 0 },
    })
  );

beforeEach(() => mockPolyline.mockClear());

describe('ActivityHeatMap', () => {
  it('says how to add activities when there are none', () => {
    show([]);
    expect(screen.getByText(/No GPS activities yet/)).toBeInTheDocument();
    expect(screen.queryByTestId('map')).not.toBeInTheDocument();
  });

  it('counts the activities and their distance', () => {
    show([activity('a', '2026-12-01', 40), activity('b', '2025-01-01', 40)], 7);
    expect(screen.getByText('2 activities, 12 mi')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('activity-lines')).getAllByTestId('line')
    ).toHaveLength(2);
    expect(screen.getByRole('status')).toHaveTextContent('7');
  });

  it('lists the activities at a clicked line, and opens one', () => {
    show([
      activity('a', '2026-12-01', 40),
      activity('b', '2025-01-01', 40),
      activity('c', '2025-01-02', 40.1),
    ]);
    clickMap(40, -73.99);
    const names = within(screen.getByRole('list'))
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(names).toEqual([
      expect.stringContaining('Run a'),
      expect.stringContaining('Run b'),
    ]);
    fireEvent.click(screen.getByRole('button', { name: /Run b/ }));
    expect(screen.getByText('details of b')).toBeInTheDocument();
  });

  it('draws the last 90 days in a second colour when asked', () => {
    show([activity('a', '2026-10-02', 40), activity('b', '2026-10-01', 40)]);
    const lines = (pane: string) =>
      within(screen.getByTestId(pane)).queryAllByTestId('line').length;
    expect(lines('activity-lines-recent')).toBe(0);
    fireEvent.click(screen.getByLabelText('Highlight the last 90 days'));
    // 2 October is the 90th day back from 30 December, 1 October the 91st.
    expect(lines('activity-lines-recent')).toBe(1);
    expect(lines('activity-lines')).toBe(1);
  });

  it('leaves the ends of each activity out when home is hidden', () => {
    show([activity('a', '2026-12-01', 40)]);
    clickMap(40, -74);
    expect(screen.getByRole('list')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Hide my home'));
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    const [start] = mockPolyline.mock.lastCall[0].positions[0];
    expect(start[1]).toBeGreaterThan(-73.998);
    clickMap(40, -73.99);
    expect(screen.getByRole('list')).toBeInTheDocument();
  });
});
