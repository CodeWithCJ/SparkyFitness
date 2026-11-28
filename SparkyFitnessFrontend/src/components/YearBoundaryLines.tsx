import { usePlotArea, useXAxisScale } from 'recharts';
import {
  yearBoundaryCoordinates,
  type DateAxisPoint,
} from '@/utils/yearBoundaryLines';

export function YearBoundaryLines({
  points,
  mode,
  timezone,
}: {
  points: readonly DateAxisPoint[];
  mode: 'time' | 'point';
  timezone?: string;
}) {
  const scale = useXAxisScale();
  const area = usePlotArea();
  if (!scale || !area) {
    return null;
  }

  const boundaries = yearBoundaryCoordinates(
    points,
    (value) => scale(value, { position: 'middle' }),
    mode,
    timezone
  ).filter(({ x }) => x >= area.x && x <= area.x + area.width);
  // Keep every marker, but skip labels that would overlap on dense histories.
  let lastLabelEnd = area.x;
  const labeledBoundaries = [];
  for (const boundary of boundaries) {
    const labelX = Math.min(boundary.x + 3, area.x + area.width - 26);
    const showLabel = labelX >= lastLabelEnd;
    if (showLabel) {
      lastLabelEnd = labelX + 28;
    }
    labeledBoundaries.push({ ...boundary, labelX, showLabel });
  }

  return (
    <g aria-hidden="true" pointerEvents="none">
      {labeledBoundaries.map(({ x, year, labelX, showLabel }) => (
        <g key={year}>
          <line
            x1={x}
            x2={x}
            y1={area.y}
            y2={area.y + area.height}
            stroke="#ef4444"
            strokeWidth={1}
          />
          {showLabel && (
            <text
              x={labelX}
              y={area.y + 11}
              fontSize={10}
              fill="hsl(var(--foreground))"
              stroke="hsl(var(--background))"
              strokeWidth={3}
              paintOrder="stroke"
            >
              {year}
            </text>
          )}
        </g>
      ))}
    </g>
  );
}
