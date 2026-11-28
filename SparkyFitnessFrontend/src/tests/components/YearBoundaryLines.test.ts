import { yearBoundaryCoordinates } from '@/utils/yearBoundaryLines';
import { parseDateToTimestamp } from '@/utils/chartUtils';

const point = (date: string) => ({
  date,
  timestamp: parseDateToTimestamp(date),
});

it('marks January 1 on a time scale even without a sample on that day', () => {
  const boundary = parseDateToTimestamp('2026-01-01');
  expect(
    yearBoundaryCoordinates(
      [point('2025-12-30'), point('2026-01-03')],
      (value) => (typeof value === 'number' ? value : undefined),
      'time'
    )
  ).toEqual([boundary]);
});

it('interpolates within a categorical gap without moving the data points', () => {
  const positions: Record<string, number> = {
    '2025-12-30': 10,
    '2026-01-03': 50,
  };
  expect(
    yearBoundaryCoordinates(
      [point('2025-12-30'), point('2026-01-03')],
      (value) => positions[String(value)],
      'point'
    )[0]
  ).toBeCloseTo(30);
});

it('does not draw a line when the data has no year transition', () => {
  expect(
    yearBoundaryCoordinates(
      [point('2026-01-01'), point('2026-05-01')],
      () => 10,
      'point'
    )
  ).toEqual([]);
});

it('marks midnight in the selected timezone rather than the browser timezone', () => {
  const points = [point('2025-12-31T23:00:00Z'), point('2026-01-01T10:00:00Z')];
  expect(
    yearBoundaryCoordinates(
      points,
      (value) => (typeof value === 'number' ? value : undefined),
      'time',
      'America/Los_Angeles'
    )
  ).toEqual([Date.parse('2026-01-01T08:00:00Z')]);
});

it('interpolates on a numeric category axis', () => {
  expect(
    yearBoundaryCoordinates(
      [
        { ...point('2025-12-30'), axisValue: 3 },
        { ...point('2026-01-03'), axisValue: 4 },
      ],
      (value) => (typeof value === 'number' ? (value - 3) * 40 : undefined),
      'point'
    )
  ).toEqual([20]);
});
