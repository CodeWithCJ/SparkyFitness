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
  if (!scale || !area) return null;

  return (
    <g aria-hidden="true" pointerEvents="none">
      {yearBoundaryCoordinates(
        points,
        (value) => scale(value, { position: 'middle' }),
        mode,
        timezone
      )
        .filter((x) => x >= area.x && x <= area.x + area.width)
        .map((x, index) => (
          <line
            key={index}
            x1={x}
            x2={x}
            y1={area.y}
            y2={area.y + area.height}
            stroke="#ef4444"
            strokeWidth={1}
          />
        ))}
    </g>
  );
}
