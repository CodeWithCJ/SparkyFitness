import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

export const LoadFailed = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useTranslation();
  return (
    <p
      role="alert"
      className="flex flex-wrap items-center gap-3 text-sm text-destructive"
    >
      {t('achievements.loadFailed', 'Could not load this.')}
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t('common.retry', 'Retry')}
      </Button>
    </p>
  );
};
