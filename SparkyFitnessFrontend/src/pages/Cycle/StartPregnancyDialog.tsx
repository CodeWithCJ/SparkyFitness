import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pregnancyPrefillFromTest } from '@workspace/shared';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  useCycleHistory,
  useFertilityQuery,
  useUpsertCycleSettingsMutation,
} from '@/hooks/useCycle';
import PregnancySetup from './pregnancy/PregnancySetup';
import TestDisclaimer from './TestDisclaimer';

/**
 * The pregnancy setup form, prefilled from the cycle a positive test was taken
 * in. Nothing changes until the form is saved.
 */
export default function StartPregnancyDialog({
  testDay,
  onClose,
}: {
  testDay: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const fertility = useFertilityQuery(testDay);
  const history = useCycleHistory();
  const upsertSettings = useUpsertCycleSettingsMutation();
  // The pregnancy is saved; only the mode switch is left, and can be retried.
  const [created, setCreated] = useState(false);
  const switchMode = () =>
    upsertSettings.mutate({ mode: 'pregnant' }, { onSuccess: onClose });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="sr-only">
            {t('pregnancy.setup.title', 'Start pregnancy tracking')}
          </DialogTitle>
        </DialogHeader>
        {created ? (
          <Button
            type="button"
            disabled={upsertSettings.isPending}
            onClick={switchMode}
          >
            {t('cycle.tests.switchMode', 'Switch to pregnancy mode')}
          </Button>
        ) : fertility.isLoading || history.isLoading ? (
          <div className="h-64 animate-pulse rounded-2xl bg-muted/40" />
        ) : (
          <PregnancySetup
            initial={pregnancyPrefillFromTest({
              testDay,
              ovulationDay: fertility.data?.ovulationEstimate?.date,
              cycleStarts: (history.data ?? []).map((c) => c.start_date),
            })}
            onStarted={() => {
              setCreated(true);
              switchMode();
            }}
          />
        )}
        <TestDisclaimer />
      </DialogContent>
    </Dialog>
  );
}
