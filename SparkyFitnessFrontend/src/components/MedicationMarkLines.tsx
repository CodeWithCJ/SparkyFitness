import { usePlotArea, useXAxisScale } from 'recharts';
import { layoutMarkLabels } from '@workspace/shared';
import {
  dateAxisPosition,
  datedAxisPoints,
  type DateAxisPoint,
} from '@/utils/yearBoundaryLines';
import {
  labelsCarryNames,
  labelWidth,
  marksNameSeveralMedications,
  medicationMarkLabel,
  type MedicationMark,
} from '@/utils/medicationMarks';

/**
 * A long-dashed line on the days a medication's dose started or changed, with
 * the dose above it where there is room. Heavier and longer-dashed than the
 * grid, and in the foreground colour, so it reads apart from both the grid and
 * the solid red year lines in either theme. Drawn inside a Recharts chart like
 * `YearBoundaryLines`, under the year labels, and never takes the pointer.
 */
export function MedicationMarkLines({
  points,
  marks,
  mode,
  labelOf = medicationMarkLabel,
}: {
  points: readonly DateAxisPoint[];
  marks: readonly MedicationMark[];
  mode: 'time' | 'point';
  /** The words above a mark; the dose alone unless the chart says otherwise. */
  labelOf?: (mark: MedicationMark, withNames: boolean) => string;
}) {
  const scale = useXAxisScale();
  const area = usePlotArea();
  if (!scale || !area || marks.length === 0) {
    return null;
  }

  const dated = datedAxisPoints(points);
  const placed = marks.flatMap((mark) => {
    const x = dateAxisPosition(
      dated,
      mark.timestamp,
      (value) => scale(value, { position: 'middle' }),
      mode
    );
    return x !== undefined && x >= area.x && x <= area.x + area.width
      ? [{ mark, x }]
      : [];
  });
  if (placed.length === 0) {
    return null;
  }
  // Decided from every mark in the report range, not those this chart shows,
  // so the same mark is worded alike on every chart of the page.
  const withNames = labelsCarryNames(
    marksNameSeveralMedications(marks),
    area.width
  );
  const laidOut = layoutMarkLabels(
    placed.map(({ mark, x }) => ({
      date: mark.date,
      x,
      label: labelOf(mark, withNames),
    })),
    area,
    labelWidth
  );

  return (
    <g
      aria-hidden="true"
      pointerEvents="none"
      data-testid="medication-mark-lines"
    >
      {laidOut.map(({ date, x, label, labelX, showLabel }) => (
        <g key={date}>
          <line
            x1={x}
            x2={x}
            y1={area.y}
            y2={area.y + area.height}
            stroke="hsl(var(--foreground))"
            strokeOpacity={0.55}
            strokeWidth={1.5}
            strokeDasharray="8 4"
          />
          {showLabel && (
            <text
              x={labelX}
              y={area.y + 23}
              fontSize={10}
              fill="hsl(var(--foreground))"
              stroke="hsl(var(--background))"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {label}
            </text>
          )}
        </g>
      ))}
    </g>
  );
}
