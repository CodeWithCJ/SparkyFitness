import { usePlotArea, useXAxisScale } from 'recharts';
import {
  dateAxisPosition,
  datedAxisPoints,
  type DateAxisPoint,
} from '@/utils/yearBoundaryLines';
import {
  layoutMarkLabels,
  marksNameSeveralMedications,
  medicationMarkLabel,
  type MedicationMark,
} from '@/utils/medicationMarks';

/**
 * A dashed line on the days a medication's dose started or changed, with the
 * dose above it where there is room. Drawn inside a Recharts chart like
 * `YearBoundaryLines`, under the year labels, and never takes the pointer.
 */
export function MedicationMarkLines({
  points,
  marks,
  mode,
}: {
  points: readonly DateAxisPoint[];
  marks: readonly MedicationMark[];
  mode: 'time' | 'point';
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
  const withNames = marksNameSeveralMedications(placed.map((p) => p.mark));
  const laidOut = layoutMarkLabels(
    placed.map(({ mark, x }) => ({
      date: mark.date,
      x,
      label: medicationMarkLabel(mark, withNames),
    })),
    area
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
            stroke="hsl(var(--muted-foreground))"
            strokeWidth={1}
            strokeDasharray="4 3"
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
