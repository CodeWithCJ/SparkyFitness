import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

/** Shown wherever a test result is logged or acted on. Not dismissible. */
export default function TestDisclaimer({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <p className={cn('text-xs text-muted-foreground', className)}>
      {t(
        'cycle.tests.disclaimer',
        'For tracking only. Results and estimates may not be accurate. This is not a diagnosis or a method of birth control. Talk with your healthcare provider.'
      )}
    </p>
  );
}
