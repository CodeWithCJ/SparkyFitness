import { render, waitFor } from '@testing-library/react';
import { Bar, BarChart, Line, LineChart, XAxis, YAxis } from 'recharts';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import { dateAxisPoints } from '@/utils/yearBoundaryLines';

const data = [
  { date: '2025-12-30', value: 1 },
  { date: '2026-01-03', value: 2 },
];
const points = dateAxisPoints(data.map((row) => row.date));

it.each(['line', 'bar'])(
  'renders a boundary midway between sparse %s-chart points',
  async (kind) => {
    const children = (
      <>
        <XAxis dataKey="date" />
        <YAxis />
        <YearBoundaryLines points={points} mode="point" />
        {kind === 'line' ? <Line dataKey="value" /> : <Bar dataKey="value" />}
      </>
    );

    const { container } = render(
      kind === 'line' ? (
        <LineChart width={400} height={200} data={data}>
          {children}
        </LineChart>
      ) : (
        <BarChart width={400} height={200} data={data}>
          {children}
        </BarChart>
      )
    );
    await waitFor(() => {
      const marker = container.querySelector('g[aria-hidden="true"] line');
      const ticks = container.querySelectorAll(
        '.recharts-xAxis .recharts-cartesian-axis-tick'
      );
      expect(marker).not.toBeNull();
      expect(marker?.getAttribute('stroke')).toBe('#ef4444');
      expect(marker?.getAttribute('stroke-width')).toBe('1');
      expect(marker?.getAttribute('stroke-dasharray')).toBeNull();
      expect(
        container.querySelector('g[aria-hidden="true"] text')?.textContent
      ).toBe('2026');
      expect(ticks).toHaveLength(2);
      const first = Number(ticks[0]?.querySelector('line')?.getAttribute('x1'));
      const second = Number(
        ticks[1]?.querySelector('line')?.getAttribute('x1')
      );
      expect(Number(marker?.getAttribute('x1'))).toBeCloseTo(
        (first + second) / 2
      );
    });
  }
);

it('does not draw a boundary outside the visible time domain', async () => {
  const numericData = points.map((point, index) => ({
    ...point,
    value: index,
  }));
  const first = numericData[0]?.timestamp ?? 0;
  const { container } = render(
    <LineChart width={400} height={200} data={numericData}>
      <XAxis
        dataKey="timestamp"
        type="number"
        domain={[first, first + 86_400_000]}
        allowDataOverflow
      />
      <YAxis />
      <YearBoundaryLines points={numericData} mode="time" />
      <Line dataKey="value" />
    </LineChart>
  );
  await waitFor(() => {
    expect(container.querySelector('.recharts-xAxis')).not.toBeNull();
    expect(container.querySelector('g[aria-hidden="true"] line')).toBeNull();
  });
});

it('keeps dense year markers while omitting overlapping labels', async () => {
  const rows = Array.from({ length: 16 }, (_, index) => ({
    date: `${2010 + index}-06-01`,
    value: index,
  }));
  const { container } = render(
    <LineChart width={160} height={200} data={rows}>
      <XAxis dataKey="date" />
      <YAxis />
      <YearBoundaryLines
        points={dateAxisPoints(rows.map((row) => row.date))}
        mode="point"
      />
      <Line dataKey="value" />
    </LineChart>
  );
  await waitFor(() => {
    const markers = container.querySelectorAll('g[aria-hidden="true"] line');
    const labels = container.querySelectorAll('g[aria-hidden="true"] text');
    expect(markers).toHaveLength(15);
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.length).toBeLessThan(markers.length);
  });
});
