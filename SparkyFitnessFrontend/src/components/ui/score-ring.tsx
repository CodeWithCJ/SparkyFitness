import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface ScoreRingProps {
  /** 0 to 100, or null to draw an empty ring. */
  value: number | null;
  /** Stroke colour of the filled part; the track is the same colour, faded. */
  color: string;
  highlight?: string;
  size?: number;
  strokeWidth?: number;
  /** Small tick marks around the outside, as on a dial. */
  ticks?: boolean;
  /** Shown in the middle instead of the rounded value (an en dash when empty by default). */
  center?: ReactNode;
  /** A small line under the value, such as "out of 100". */
  caption?: string;
  className?: string;
  ariaLabel?: string;
}

const TICK_COUNT = 60;

/**
 * A full 0 to 100 ring with its value in the middle. Used by the daily scores
 * cards (Recovery, Strain, Sleep); the 270 degree gauges stay with their own
 * components.
 */
export const ScoreRing = ({
  value,
  color,
  highlight,
  size = 96,
  strokeWidth = 9,
  ticks = false,
  center,
  caption,
  className,
  ariaLabel,
}: ScoreRingProps) => {
  const gradientId = useId();
  const tickSpace = ticks ? Math.round(size * 0.07) : 0;
  const radius = (size - strokeWidth) / 2 - tickSpace;
  const circumference = 2 * Math.PI * radius;
  const ratio = value === null ? 0 : Math.min(1, Math.max(0, value / 100));
  const middle = size / 2;
  const tickInner = radius + strokeWidth / 2 + 5;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={cn('shrink-0', className)}
    >
      {highlight && (
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={color} />
            <stop offset="100%" stopColor={highlight} />
          </linearGradient>
        </defs>
      )}
      {ticks &&
        Array.from({ length: TICK_COUNT }, (_, i) => {
          const angle = (i / TICK_COUNT) * 2 * Math.PI;
          const long = i % 5 === 0;
          const outer = tickInner + (long ? 6 : 3.5);
          return (
            <line
              key={i}
              x1={middle + tickInner * Math.sin(angle)}
              y1={middle - tickInner * Math.cos(angle)}
              x2={middle + outer * Math.sin(angle)}
              y2={middle - outer * Math.cos(angle)}
              stroke="currentColor"
              strokeWidth={1}
              className="text-muted-foreground/40"
            />
          );
        })}
      <circle
        cx={middle}
        cy={middle}
        r={radius}
        fill="none"
        stroke={color}
        strokeOpacity={0.18}
        strokeWidth={strokeWidth}
      />
      {ratio > 0 && (
        <circle
          data-testid="score-ring-arc"
          cx={middle}
          cy={middle}
          r={radius}
          fill="none"
          stroke={highlight ? `url(#${gradientId})` : color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={`${ratio * circumference} ${circumference}`}
          transform={`rotate(-90 ${middle} ${middle})`}
          className="transition-all duration-700 ease-out motion-reduce:transition-none"
        />
      )}
      <text
        x={middle}
        y={caption ? middle - size * 0.03 : middle}
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-foreground font-bold"
        style={{ fontSize: size * 0.3 }}
      >
        {center ?? (value === null ? '–' : Math.round(value))}
      </text>
      {caption && (
        <text
          x={middle}
          y={middle + size * 0.15}
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-muted-foreground uppercase"
          style={{
            fontSize: Math.max(8, size * 0.055),
            letterSpacing: '0.06em',
          }}
        >
          {caption}
        </text>
      )}
    </svg>
  );
};
