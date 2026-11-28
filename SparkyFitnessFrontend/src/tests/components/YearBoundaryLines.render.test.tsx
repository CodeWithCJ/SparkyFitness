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
