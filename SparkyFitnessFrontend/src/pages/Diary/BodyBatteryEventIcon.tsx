import type { BodyBatteryEventKind } from '@workspace/shared';
import { Activity, Bed, Moon, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const EVENT_STYLES: Record<
  BodyBatteryEventKind,
  { icon: LucideIcon; color: string }
> = {
  sleep: { icon: Moon, color: 'bg-blue-600' },
  nap: { icon: Bed, color: 'bg-indigo-400' },
  workout: { icon: Activity, color: 'bg-emerald-500' },
};

/** The marker of a sleep, nap or workout: on the timeline and beside its row. */
export const BodyBatteryEventIcon = ({
  kind,
  className,
}: {
  kind: BodyBatteryEventKind;
  className?: string;
}) => {
  const { icon: Icon, color } = EVENT_STYLES[kind];
  return (
    <span
      className={cn(
        'flex h-6 min-w-6 items-center justify-center rounded-full text-white ring-2 ring-card',
        color,
        className
      )}
    >
      <Icon className="h-3.5 w-3.5" />
    </span>
  );
};
