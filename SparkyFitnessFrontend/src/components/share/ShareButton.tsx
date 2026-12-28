import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { cn } from '@/lib/utils';

interface ShareButtonProps {
  className?: string;
  iconClassName?: string;
  /** Show the word next to the icon. */
  withLabel?: boolean;
  /** The card's share dialog, mounted (and its data read) only while open. */
  children: (close: () => void) => ReactNode;
}

/** The one Share button. Own data only, so absent for a delegate. */
export function ShareButton({
  className,
  iconClassName = 'h-4 w-4',
  withLabel,
  children,
}: ShareButtonProps) {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const [open, setOpen] = useState(false);
  if (isActingOnBehalf) return null;
  const title = t('share.title', 'Share');
  return (
    <>
      <Button
        type="button"
        size={withLabel ? 'sm' : 'icon'}
        variant={withLabel ? 'outline' : 'ghost'}
        className={cn(!withLabel && 'h-9 w-9 text-muted-foreground', className)}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
        title={title}
        aria-label={title}
      >
        <Share2 className={cn(iconClassName, withLabel && 'mr-1.5')} />
        {withLabel ? title : null}
      </Button>
      {open ? children(() => setOpen(false)) : null}
    </>
  );
}
