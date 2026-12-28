import { render, waitFor } from '@testing-library/react';
import { Line, LineChart, XAxis, YAxis } from 'recharts';
import { MedicationMarkLines } from '@/components/MedicationMarkLines';
import { dateAxisPoints } from '@/utils/yearBoundaryLines';
import { medicationDoseMarks } from '@/utils/medicationMarks';

const data = [
  { date: '2026-01-10', value: 1 },
  { date: '2026-01-14', value: 2 },
  { date: '2026-01-18', value: 3 },
];
const points = dateAxisPoints(data.map((row) => row.date));

const taken = (entry_date: string, amount: number) => ({
  medication_id: 'med-a',
  schedule_id: null,
  status: 'taken' as const,
  taken_at: `${entry_date}T08:00:00Z`,
  entry_date,
  med_name_snapshot: 'Medication A',
  dose_amount_snapshot: amount,
  dose_unit_snapshot: 'mg',
});

const marks = medicationDoseMarks(
  [taken('2026-01-10', 5), taken('2026-01-12', 5), taken('2026-01-16', 10)],
  []
);

const markGroup = (container: HTMLElement) =>
  container.querySelector('[data-testid="medication-mark-lines"]');

it('draws a dashed line on each dose change, placed between sparse readings', async () => {
  const { container } = render(
    <LineChart width={400} height={200} data={data}>
      <XAxis dataKey="date" />
      <YAxis />
      <MedicationMarkLines points={points} marks={marks} mode="point" />
      <Line dataKey="value" />
    </LineChart>
  );
  await waitFor(() => {
    const group = markGroup(container);
    expect(group).not.toBeNull();
    expect(group?.getAttribute('pointer-events')).toBe('none');
    expect(group?.getAttribute('aria-hidden')).toBe('true');
    const lines = group!.querySelectorAll('line');
    expect(lines).toHaveLength(2);
    expect(lines[0]?.getAttribute('stroke-dasharray')).toBe('8 4');
    expect(lines[0]?.getAttribute('stroke')).toBe('hsl(var(--foreground))');
    expect(
      [...group!.querySelectorAll('text')].map((t) => t.textContent)
    ).toEqual(['5 mg', '10 mg']);

    const ticks = container.querySelectorAll(
      '.recharts-xAxis .recharts-cartesian-axis-tick line'
    );
    const tickX = [...ticks].map((tick) => Number(tick.getAttribute('x1')));
    // On the first reading's day, and midway between the second and third.
    expect(Number(lines[0]?.getAttribute('x1'))).toBeCloseTo(tickX[0]!);
    expect(Number(lines[1]?.getAttribute('x1'))).toBeCloseTo(
      (tickX[1]! + tickX[2]!) / 2
    );
  });
});

it('draws nothing for a change outside the chart or without marks', async () => {
  const later = medicationDoseMarks([taken('2026-02-01', 5)], []);
  const { container } = render(
    <LineChart width={400} height={200} data={data}>
      <XAxis dataKey="date" />
      <YAxis />
      <MedicationMarkLines points={points} marks={later} mode="point" />
      <MedicationMarkLines points={points} marks={[]} mode="point" />
      <Line dataKey="value" />
    </LineChart>
  );
  await waitFor(() => {
    expect(container.querySelector('.recharts-xAxis')).not.toBeNull();
  });
  expect(markGroup(container)).toBeNull();
});

describe.each(['point', 'time'] as const)(
  'a chart with one reading (%s axis)',
  (mode) => {
    const one = dateAxisPoints(['2026-01-14']).map((point) => ({
      ...point,
      value: 1,
    }));
    const renderOne = (markDays: string[]) =>
      render(
        <LineChart width={400} height={200} data={one}>
          {mode === 'time' ? (
            <XAxis
              dataKey="timestamp"
              type="number"
              scale="time"
              domain={['dataMin', 'dataMax']}
            />
          ) : (
            <XAxis dataKey="date" />
          )}
          <YAxis />
          <MedicationMarkLines
            points={one}
            marks={medicationDoseMarks(
              markDays.map((day, i) => taken(day, i + 1)),
              []
            )}
            mode={mode}
          />
          <Line dataKey="value" />
        </LineChart>
      );

    it('does not put a change from another day on its reading', async () => {
      const { container } = renderOne(['2026-01-10', '2026-02-20']);
      await waitFor(() => {
        expect(container.querySelector('.recharts-xAxis')).not.toBeNull();
      });
      expect(markGroup(container)).toBeNull();
    });

    it("draws a change on the reading's own day", async () => {
      const { container } = renderOne(['2026-01-14']);
      await waitFor(() => {
        expect(markGroup(container)?.querySelectorAll('line')).toHaveLength(1);
      });
    });
  }
);

it('words a mark the same on every chart, from all the marks in the range', async () => {
  const both = medicationDoseMarks(
    [
      taken('2026-01-12', 5),
      {
        ...taken('2025-06-01', 1),
        medication_id: 'med-b',
        med_name_snapshot: 'Medication B',
      },
    ],
    []
  );
  const labels = async (width: number) => {
    const { container, unmount } = render(
      <LineChart width={width} height={200} data={data}>
        <XAxis dataKey="date" />
        <YAxis />
        <MedicationMarkLines points={points} marks={both} mode="point" />
        <Line dataKey="value" />
      </LineChart>
    );
    let text: string[] = [];
    await waitFor(() => {
      text = [...markGroup(container)!.querySelectorAll('text')].map(
        (t) => t.textContent ?? ''
      );
      expect(text).toHaveLength(1);
    });
    unmount();
    return text;
  };
  // Only the first medication's mark falls on this chart, but the range holds
  // two medications, so a wide chart names it; a narrow card writes the dose.
  expect(await labels(800)).toEqual(['Medication A 5 mg']);
  expect(await labels(200)).toEqual(['5 mg']);
});

it('places a change by its day on a time axis', async () => {
  const timeData = points.map((point, index) => ({ ...point, value: index }));
  const { container } = render(
    <LineChart width={400} height={200} data={timeData}>
      <XAxis
        dataKey="timestamp"
        type="number"
        scale="time"
        domain={['dataMin', 'dataMax']}
      />
      <YAxis />
      <MedicationMarkLines points={timeData} marks={marks} mode="time" />
      <Line dataKey="value" />
    </LineChart>
  );
  await waitFor(() => {
    expect(markGroup(container)?.querySelectorAll('line')).toHaveLength(2);
  });
});
