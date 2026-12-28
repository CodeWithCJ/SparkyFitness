import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export function DailyScoreMetricList({
  compact,
  className,
  children,
}: {
  compact: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <dl
      className={cn(
        'grid',
        compact
          ? 'grid-cols-3 gap-x-1 gap-y-2'
          : 'grid-cols-1 gap-2 @min-[29rem]/vitals:grid-cols-2',
        className
      )}
    >
      {children}
    </dl>
  );
}

export function DailyScoreMetric({
  icon: Icon,
  label,
  shortLabel,
  compact,
  value,
  shortValue,
  missing,
  indicator,
  children,
}: {
  icon: LucideIcon;
  label: string;
  shortLabel?: string;
  compact: boolean;
  value: string;
  shortValue?: string;
  missing?: boolean;
  indicator?: ReactNode;
  children?: ReactNode;
}) {
  const shortened = compact && shortLabel && shortLabel !== label;
  return (
    <div
      className={cn(
        'min-w-0 gap-1',
        compact
          ? 'row-span-2 grid grid-rows-subgrid px-1 text-center'
          : 'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border/70 py-2'
      )}
    >
      <dt
        className={cn(
          'flex items-start gap-1.5 text-xs leading-snug text-muted-foreground',
          compact ? 'justify-center' : 'text-sm'
        )}
      >
        <Icon
          aria-hidden="true"
          className={
            compact
              ? 'hidden size-3.5 shrink-0 @min-[58rem]/scores:block'
              : 'size-4 shrink-0'
          }
        />
        {shortened ? (
          <>
            <span aria-hidden="true" className="wrap-anywhere">
              {shortLabel}
            </span>
            <span className="sr-only">{label}</span>
          </>
        ) : (
          <span className="wrap-anywhere">{label}</span>
        )}
        {indicator}
      </dt>
      <dd>
        <p
          className={cn(
            'wrap-anywhere tabular-nums',
            missing
              ? 'text-xs text-muted-foreground'
              : compact
                ? 'text-xs font-semibold'
                : 'text-base font-semibold'
          )}
        >
          {compact && shortValue ? (
            <>
              <span aria-hidden="true">{shortValue}</span>
              <span className="sr-only">{value}</span>
            </>
          ) : (
            value
          )}
        </p>
        {children}
      </dd>
    </div>
  );
}
