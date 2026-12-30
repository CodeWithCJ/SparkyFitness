import { cloneElement, type ReactElement } from 'react';
import { render } from '@testing-library/react';
import LabMarkerChart from '@/pages/Labs/LabMarkerChart';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
// jsdom has no layout, so the chart gets a fixed size.
jest.mock('recharts', () => ({
  ...jest.requireActual('recharts'),
  ResponsiveContainer: ({
    children,
  }: {
    children: ReactElement<{ width: number; height: number }>;
  }) => cloneElement(children, { width: 600, height: 300 }),
}));

const points = [
  { day: '2026-02-10', value: 214, fasting: true },
  { day: '2026-11-17', value: 192, fasting: false },
];

/** Vertical pixels: the shaded band, and the dots for 214 (first) and 192. */
const layout = (low: number | null, high: number | null) => {
  const { container } = render(
    <LabMarkerChart points={points} unit="mg/dL" low={low} high={high} />
  );
  const path = container
    .querySelector('.recharts-reference-area path')
    ?.getAttribute('d');
  const [, top, height] =
    /^M\s*[\d.]+,([\d.]+)\s*h\s*[\d.]+\s*v\s*([\d.]+)/.exec(path ?? '') ?? [];
  const dots = [...container.querySelectorAll('circle[data-fasting]')].map(
    (dot) => Number(dot.getAttribute('cy'))
  );
  const inBand = (y: number | undefined) =>
    y !== undefined && y >= Number(top) && y <= Number(top) + Number(height);
  return { path, high: inBand(dots[0]), low: inBand(dots[1]) };
};

describe('LabMarkerChart reference range', () => {
  it('shades below an upper limit', () => {
    expect(layout(null, 200)).toMatchObject({ high: false, low: true });
  });

  it('shades above a lower limit', () => {
    expect(layout(200, null)).toMatchObject({ high: true, low: false });
  });

  it('shades between two limits', () => {
    expect(layout(180, 200)).toMatchObject({ high: false, low: true });
    expect(layout(200, 220)).toMatchObject({ high: true, low: false });
  });

  it('shades nothing without a range', () => {
    expect(layout(null, null).path).toBeUndefined();
  });
});
