import type { LucideIcon } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

/** A field name with its icon. */
export const FieldLabel = ({
  icon: Icon,
  children,
  ...props
}: React.ComponentProps<typeof Label> & { icon: LucideIcon }) => (
  <Label {...props} className="flex items-center gap-1.5">
    <Icon aria-hidden className="h-4 w-4 text-muted-foreground" />
    {children}
  </Label>
);

const DOT_SIZES = ['h-1.5 w-1.5', 'h-2.5 w-2.5', 'h-3.5 w-3.5'];

/** A dot that grows with the amount: 0 small, 2 large. */
export const AmountDot = ({ step }: { step: number }) => (
  <span aria-hidden className="inline-flex w-3.5 justify-center">
    <span className={cn('rounded-full bg-current', DOT_SIZES[step])} />
  </span>
);

const BAR_HEIGHTS = ['h-1.5', 'h-2.5', 'h-3.5'];

/** Bars filled up to the level; `max` is the strongest level. */
export const LevelBars = ({ level, max }: { level: number; max: number }) => (
  <span aria-hidden className="inline-flex items-end gap-0.5">
    {BAR_HEIGHTS.slice(0, max).map((height, index) => (
      <span
        key={height}
        className={cn(
          'w-1 rounded-sm bg-current',
          height,
          index >= level && 'opacity-25'
        )}
      />
    ))}
  </span>
);
