import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CyclingTestResult } from '@workspace/shared';
import { Button } from '@/components/ui/button';

interface Props {
  /** What this ride's best 20 minutes suggests, when it holds that long. */
  result: CyclingTestResult | null;
  setWatts: number | null;
  isSaving: boolean;
  save: (value: number) => void;
}

/** The 20-minute test: how to ride it, and what this ride says. */
export const CyclingFtpTest = ({ result, setWatts, isSaving, save }: Props) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-4 border-t pt-3" data-testid="cycling-ftp-test">
      <div className="text-sm font-semibold">
        {t('reports.activityReport.ridePower.test.title')}
      </div>
      {result && (
        <div className="mt-1" data-testid="cycling-ftp-test-result">
          <p className="text-sm">
            {t('reports.activityReport.ridePower.test.result', {
              best: result.bestWatts,
              watts: result.ftpWatts,
            })}
          </p>
          {result.ftpWatts === setWatts ? (
            <p className="text-xs text-muted-foreground">
              {t('reports.activityReport.ridePower.test.current')}
            </p>
          ) : (
            <Button
              size="sm"
              className="mt-2"
              disabled={isSaving}
              data-testid="cycling-ftp-test-use"
              onClick={() => save(result.ftpWatts)}
            >
              {t('reports.activityReport.ridePower.test.use', {
                watts: result.ftpWatts,
              })}
            </Button>
          )}
        </div>
      )}
      <Button
        size="sm"
        variant="link"
        className="px-0"
        aria-expanded={open}
        data-testid="cycling-ftp-test-how"
        onClick={() => setOpen((value) => !value)}
      >
        {t('reports.activityReport.ridePower.test.how')}
      </Button>
      {open && (
        <div
          className="text-xs text-muted-foreground"
          data-testid="cycling-ftp-test-steps"
        >
          <p className="mb-2">
            {t('reports.activityReport.ridePower.test.needs')}
          </p>
          <ol className="list-decimal pl-4 space-y-1">
            <li>{t('reports.activityReport.ridePower.test.warmUp')}</li>
            <li>{t('reports.activityReport.ridePower.test.effort')}</li>
            <li>{t('reports.activityReport.ridePower.test.coolDown')}</li>
          </ol>
        </div>
      )}
    </div>
  );
};
