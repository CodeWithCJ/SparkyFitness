import type { FC } from 'react';
import { useMessageTimestamp } from '@/hooks/AI/useMessageTimestamp';
import { cn } from '@/lib/utils';

export const MessageTimestamp: FC<{ className?: string }> = ({ className }) => {
  const timestamp = useMessageTimestamp();
  if (!timestamp) return null;
  return (
    <time
      dateTime={timestamp.iso}
      title={timestamp.fullTitle}
      data-slot="aui_message-timestamp"
      className={cn('text-xs text-muted-foreground', className)}
    >
      {timestamp.label}
    </time>
  );
};
